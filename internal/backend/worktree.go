package backend

import (
	"errors"
	"fmt"
	"strings"

	"github.com/4regab/Hover/internal/agents"
	"github.com/4regab/Hover/internal/core"
)

// A task's own branch ("Own branch"): `new` with ownBranch starts it in a worktree of its
// own (agents/worktree.go), `worktree` reads, merges and removes that worktree, and `delete`
// with removeWorktree removes it with the chat. Git runs off the host's read loop; what
// depends on the sessions is read on the loop first.

const refMax = 200 // a base ref, bytes (agents.ValidRef takes fewer)

var errNoTree = errors.New("This chat has no branch of its own.")

// startOwn is `new` with ownBranch: the worktree is made off the loop, then the session
// starts in it. A read-only or Kiro Web task, or a folder that can't have one, starts in
// the folder itself and a toast says why. Nothing starts when the worktree can't be made.
func (b *Backend) startOwn(m core.JSON, tool core.AgentTool, folder, prompt string, images []string, access *string, cloud []string, ext core.SessionExt, inCloud bool) error {
	base := ""
	if v, has := m.Get("base"); has && !v.IsNull() {
		s, ok := v.AsStr()
		if !ok || len(s) > refMax {
			return errors.New("base is a branch or ref name.")
		}
		base = s
	}
	readOnly := *access == "read"
	if readOnly || inCloud {
		p, _ := agents.PrepareWorktree(folder, base, prompt, agents.WorktreesRoot(), readOnly, inCloud, agents.NewCancel())
		if _, started := b.sessions.StartBound(tool, folder, prompt, images, access, cloud, ext); !started {
			return errors.New("All available desks are busy, or the prompt is empty.")
		}
		b.link.out.Toast(p.Note)
		return nil
	}
	link := b.link
	b.spawn(func() {
		p, err := agents.PrepareWorktree(folder, base, firstLineOf(prompt), agents.WorktreesRoot(), false, false, agents.NewCancel())
		if err != nil {
			link.out.Toast(err.Error())
			return
		}
		link.with(func(b *Backend) {
			x := ext
			x.Workspace = p.Binding
			started := false
			var s agents.KiroSession
			if b.canStart() {
				s, started = b.sessions.StartBound(tool, p.Folder, prompt, images, access, cloud, x)
			}
			if !started {
				if p.Plan != nil {
					plan := *p.Plan
					b.spawn(plan.Rollback)
				}
				b.link.out.Toast("All available desks are busy, or the prompt is empty.")
				return
			}
			b.link.push()
			if p.Plan == nil {
				b.link.out.Toast(p.Note)
				return
			}
			name := agents.BotName(s.Bot)
			if name == "" {
				name = tool.Name()
			}
			b.link.out.Toast(fmt.Sprintf("%s works on branch %s, from %s.", name, p.Plan.Branch, p.Plan.Base) + p.Plan.LeftOut())
		})
	})
	return nil
}

func firstLineOf(s string) string {
	for _, l := range strings.Split(s, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			return l
		}
	}
	return ""
}

// termIn: a chat's shell runs a command with its working folder in folder. A shell that
// waits is not counted: the Mac's terminal has no way to close it, and removing the folder
// loses nothing of it.
func (b *Backend) termIn(folder string) bool {
	b.terms.mu.Lock()
	var all []*termOf
	for _, t := range b.terms.list {
		all = append(all, t)
	}
	b.terms.mu.Unlock()
	for _, t := range all {
		in := false
		t.t.View(func(_ []agents.TermEntry, cwd string, running bool) {
			in = running && cwd != "" && agents.Overlaps(cwd, folder)
		})
		if in {
			return true
		}
	}
	return false
}

// busyIn: a session other than id runs a turn in folder (or a folder that overlaps it).
func (b *Backend) busyIn(folder string, id int32) bool {
	for _, x := range b.sessions.All() {
		if x.ID != id && x.Busy() && x.Cloud == nil && agents.Overlaps(x.Folder, folder) {
			return true
		}
	}
	return false
}

// busyProjects are the projects of the sessions running a turn here (a worktree's is its
// source), read on the loop for `inspectFolder`'s others.
func (b *Backend) busyProjects() []string {
	var out []string
	for _, x := range b.sessions.All() {
		if x.Busy() && x.Cloud == nil {
			out = append(out, agents.SessionProject(&x))
		}
	}
	return out
}

// othersIn counts the projects in or around root: a worktree Hover made counts as the
// checkout it came from.
func othersIn(projects []string, root string) int {
	n := 0
	for _, p := range projects {
		if agents.Overlaps(agents.ProjectFolder(p), root) {
			n++
		}
	}
	return n
}

// worktree is `worktree` {id, op}: op status, merge (commit) or remove (deleteBranch).
// Answered as `worktree` {id, op, ok, ...} (docs/development/architecture.md).
func (b *Backend) worktree(m core.JSON, s *agents.KiroSession) {
	id := idProp(m)
	op, _ := strOf(m, "op")
	opp := core.P("op", core.JNull)
	if op == "status" || op == "merge" || op == "remove" {
		opp = core.P("op", jst(op))
	}
	fail := func(err error, more ...core.Prop) {
		b.failed("worktree", err, append([]core.Prop{id, opp}, more...)...)
	}
	switch {
	case op != "status" && op != "merge" && op != "remove":
		fail(errors.New("op is status, merge or remove."))
		return
	case s == nil:
		fail(errChat)
		return
	case s.Ext.Workspace == nil || s.Ext.Workspace.Kind != "worktree" || s.Cloud != nil:
		fail(errNoTree)
		return
	}
	commit, deleteBranch := false, false
	for key, to := range map[string]*bool{"commit": &commit, "deleteBranch": &deleteBranch} {
		if v, has := m.Get(key); has && !v.IsNull() {
			on, ok := boolOf(m, key)
			if !ok {
				fail(fmt.Errorf("%s is true or false.", key))
				return
			}
			*to = on
		}
	}
	tree, folder, title := *s.Ext.Workspace, s.Folder, s.Title()
	busy := s.Busy()
	sourceBusy := b.busyIn(tree.Source, s.ID)
	held, isHeld := agents.Held(folder)
	if !isHeld {
		held, isHeld = agents.Held(tree.Source)
	}
	out := b.link.out
	send := func(props ...core.Prop) {
		out.Send(core.JObj(append([]core.Prop{core.P("type", jst("worktree")), id, opp, core.P("ok", jbool(true))}, props...)...))
	}
	failOff := func(err error, more ...core.Prop) {
		out.Send(core.JObj(append([]core.Prop{core.P("type", jst("worktree")), id, opp, core.P("ok", jbool(false)), core.P("error", jst(err.Error()))}, more...)...))
	}
	switch op {
	case "status":
		go func() {
			guardedRun(func() {
				st, err := agents.WorktreeStatus(tree, folder)
				if err != nil {
					failOff(err)
					return
				}
				why := mergeBlock(tree, st, busy, sourceBusy, held, isHeld)
				srcBranch := core.JNull
				if st.SourceBranch != nil {
					srcBranch = jst(*st.SourceBranch)
				}
				whyv := core.JNull
				if why != "" {
					whyv = jst(why)
				}
				send(core.P("branch", jopt(tree.Branch)), core.P("base", jopt(tree.Base)), core.P("source", jst(tree.Source)),
					core.P("sourceBranch", srcBranch), core.P("ahead", jint(int64(st.Ahead))), core.P("behind", jint(int64(st.Behind))),
					core.P("changed", jint(int64(st.Changed))), core.P("untracked", jint(int64(st.Untracked))),
					core.P("canMerge", jbool(why == "")), core.P("why", whyv))
			}, failOff)
		}()
	case "merge":
		go func() {
			guardedRun(func() {
				st, err := agents.WorktreeStatus(tree, folder)
				if err != nil {
					failOff(err)
					return
				}
				if why := mergeBlock(tree, st, busy, sourceBusy, held, isHeld); why != "" {
					failOff(errors.New(why))
					return
				}
				hs, err := holdBoth("A merge", folder, tree.Source)
				if err != nil {
					failOff(err)
					return
				}
				defer releaseAll(hs)
				if n := st.Changed + st.Untracked; n > 0 {
					if !commit {
						failOff(fmt.Errorf("%s in the task’s folder %s not committed yet. Choose to commit %s with the merge.", nOf(n, "change"), isAre(n), itThem(n)))
						return
					}
					if err := agents.CommitAll(folder, "Hover: "+title); err != nil {
						failOff(err)
						return
					}
				}
				r, err := agents.BringBack(*tree.Branch, tree.Source)
				if err != nil {
					failOff(err)
					return
				}
				conflicts := make([]core.JSON, len(r.Conflicts))
				for i, c := range r.Conflicts {
					conflicts[i] = jst(c)
				}
				send(core.P("merged", jbool(r.Merged)), core.P("conflicts", core.JArr(conflicts...)), core.P("message", jst(r.Message)))
			}, failOff)
		}()
	case "remove":
		if isHeld {
			fail(errors.New(held + " is in progress there."))
			return
		}
		busy = busy || b.busyIn(folder, s.ID)
		terminals := b.termIn(folder)
		link, sid := b.link, s.ID
		go func() {
			guardedRun(func() {
				done, blockers, err := removeTree(tree, folder, busy, terminals, deleteBranch)
				if err != nil {
					failOff(err, core.P("blockers", jstrs(blockers)))
					return
				}
				send(core.P("done", jstrs(done)), core.P("blockers", jstrs(nil)))
				// The chat's shell was in the folder that is gone.
				link.with(func(b *Backend) { b.closeTerm(sid); b.link.push() })
			}, failOff)
		}()
	}
}

// mergeBlock is why the task's branch can't be merged now; empty when it can.
func mergeBlock(tree core.WorkspaceBinding, st agents.TreeStatus, busy, sourceBusy bool, held string, isHeld bool) string {
	switch {
	case busy:
		return "The task is still running. Merge once it has finished."
	case isHeld:
		return held + " is in progress there."
	case sourceBusy:
		return fmt.Sprintf("An agent is working in %s now.", tree.Source)
	case st.SourceBranch != nil && tree.Branch != nil && *st.SourceBranch == *tree.Branch:
		return "Your checkout is on the task’s branch."
	case st.SourceChanges > 0:
		return fmt.Sprintf("%s %s not committed in %s. Commit or set %s aside first.", nOf(st.SourceChanges, "change"), isAre(st.SourceChanges), tree.Source, itThem(st.SourceChanges))
	// Changes not committed in the task's folder can be merged: `commit: true` commits them first.
	case st.Ahead == 0 && st.Changed+st.Untracked == 0:
		return "The task’s branch has nothing new to merge."
	}
	return ""
}

// removeTree removes the worktree when nothing would be lost (never forced). The error and
// blockers say why it was kept.
func removeTree(tree core.WorkspaceBinding, folder string, busy, terminals, deleteBranch bool) ([]string, []string, error) {
	if r := agents.RemovalOf(tree, folder, busy, terminals); !r.Safe() {
		return nil, r.Blockers, errors.New(strings.Join(r.Blockers, " "))
	}
	h, err := agents.HoldFolder(folder, "Removing the task’s folder")
	if err != nil {
		return nil, []string{err.Error()}, err
	}
	defer h.Release()
	done, err := agents.RemoveWorktree(tree, folder, busy, terminals, agents.RemoveOpts{DeleteBranch: deleteBranch})
	if err != nil {
		return nil, []string{err.Error()}, err
	}
	return done, []string{}, nil
}

// deletedTree is the worktree of the chat `delete` deletes, when removeWorktree asks for it
// to go too: read before the chat is gone.
type deletedTree struct {
	tree   core.WorkspaceBinding
	folder string
}

func (b *Backend) treeOf(m core.JSON, s *agents.KiroSession, key string) *deletedTree {
	if on, _ := boolOf(m, "removeWorktree"); !on {
		return nil
	}
	if s != nil {
		if w := s.Ext.Workspace; w != nil && w.Kind == "worktree" && s.Cloud == nil {
			return &deletedTree{*w, s.Folder}
		}
		return nil
	}
	if saved, ok := b.sessions.Saved(key); ok {
		if w := saved.Ext.Workspace; w != nil && w.Kind == "worktree" && saved.Cloud == nil {
			return &deletedTree{*w, saved.Folder}
		}
	}
	return nil
}

// removeDeleted removes a deleted chat's worktree when that is safe, keeping its branch,
// and toasts what was done or why it was kept.
func (b *Backend) removeDeleted(d *deletedTree) {
	if d == nil {
		return
	}
	if why, held := agents.Held(d.folder); held {
		b.link.out.Toast(fmt.Sprintf("The task’s folder %s was kept: %s is in progress there.", d.folder, why))
		return
	}
	busy, terminals, out := b.busyIn(d.folder, -1), b.termIn(d.folder), b.link.out
	b.spawn(func() {
		guardedRun(func() {
			done, _, err := removeTree(d.tree, d.folder, busy, terminals, false)
			if err != nil {
				out.Toast(fmt.Sprintf("The task’s folder %s was kept: %s", d.folder, err.Error()))
				return
			}
			out.Toast(strings.Join(done, " "))
		}, func(err error, _ ...core.Prop) { out.Toast(err.Error()) })
	})
}

func holdBoth(why string, folders ...string) ([]*agents.Hold, error) {
	var hs []*agents.Hold
	for _, f := range folders {
		h, err := agents.HoldFolder(f, why)
		if err != nil {
			releaseAll(hs)
			return nil, err
		}
		hs = append(hs, h)
	}
	return hs, nil
}

func releaseAll(hs []*agents.Hold) {
	for _, h := range hs {
		h.Release()
	}
}

// guardedRun runs f; a panic in it is answered with failed rather than taking the backend
// down (what blocks here runs on its own goroutine, outside dispatch's recover).
func guardedRun(f func(), failed func(error, ...core.Prop)) {
	defer func() {
		if p := recover(); p != nil {
			core.Logf("worktree: %v", p)
			failed(errors.New("That didn’t work."))
		}
	}()
	f()
}

func nOf(n int, w string) string {
	if n == 1 {
		return fmt.Sprintf("1 %s", w)
	}
	return fmt.Sprintf("%d %ss", n, w)
}

func itThem(n int) string {
	if n == 1 {
		return "it"
	}
	return "them"
}

func isAre(n int) string {
	if n == 1 {
		return "is"
	}
	return "are"
}
