package agents

// A task's own branch and folder (a Git worktree): planned, made all or nothing, listed,
// checked before it is removed, removed, and its work merged back into the checkout it came
// from (hover-agents::workspace in Hover 3.9). What is promised is at the top of
// workspace.go.
//
// Everything here blocks (git runs); call it off the UI goroutine and the host's read loop.

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/4regab/Hover/internal/core"
)

// slowSecs is for git that writes a checkout (worktree add, merge): a big project takes a
// while.
const slowSecs = 180

// WorktreesRoot is the folder Hover makes the tasks' worktrees in.
func WorktreesRoot() string { return filepath.Join(core.Support(), "worktrees") }

// RepoInfo is what Inspect reads and what planning a worktree needs besides.
type RepoInfo struct {
	// Root is the checkout's top folder.
	Root string
	// Branch is the branch checked out; nil when detached. Head is HEAD's commit; nil
	// before the first commit.
	Branch, Head *string
	// Changes are the changed and untracked paths now.
	Changes    int
	Submodules bool
	// Linked: the folder is a linked worktree, not the main checkout.
	Linked bool
}

// InspectRepo is Inspect with the checkout's top folder, its commit and its changes.
func InspectRepo(folder string) (RepoInfo, error) {
	gi, err := Inspect(folder)
	if err != nil {
		return RepoInfo{}, err
	}
	top := wsGit(folder, []string{"rev-parse", "--show-toplevel"}, quickSecs)
	if !top.OK() {
		return RepoInfo{}, errors.New(ranLastLine(top))
	}
	root := plainTrim(top.Out)
	var head *string
	if h := wsGit(folder, []string{"rev-parse", "--verify", "-q", "HEAD"}, quickSecs); h.OK() && strings.TrimSpace(h.Out) != "" {
		head = sp(strings.TrimSpace(h.Out))
	}
	st := wsGit(folder, []string{"status", "--porcelain=v1", "--untracked-files=normal"}, quickSecs)
	_, subErr := os.Stat(filepath.Join(root, ".gitmodules"))
	return RepoInfo{Root: root, Branch: gi.Branch, Head: head, Changes: countLines(st.Out), Submodules: subErr == nil, Linked: gi.Linked}, nil
}

func countLines(s string) int {
	n := 0
	for _, l := range rustLines(s) {
		if strings.TrimSpace(l) != "" {
			n++
		}
	}
	return n
}

func countOf(n int, w string) string {
	if n == 1 {
		return fmt.Sprintf("%d %s", n, w)
	}
	return fmt.Sprintf("%d %ss", n, w)
}

func short(sha string) string { return sha[:min(8, len(sha))] }

func hexN(n int) string { return core.GUIDN()[:n] }

// MARK: Planning

// WorktreePlan is what a task's workspace will be.
type WorktreePlan struct {
	Source       string
	SourceBranch *string
	// Base is the ref the task starts from, and BaseCommit the commit it is now.
	Base, BaseCommit string
	Branch, Folder   string
	// Uncommitted are changed files in the original checkout that the task does not get.
	Uncommitted int
	Submodules  bool
}

// Summary is the plan in a line for the user.
func (p WorktreePlan) Summary() string {
	return fmt.Sprintf("From %s (%s) on branch %s, in %s.", p.Base, short(p.BaseCommit), p.Branch, p.Folder) + p.LeftOut()
}

// LeftOut is what the task does not get, in sentences each led by a space; empty for
// nothing.
func (p WorktreePlan) LeftOut() string {
	s := ""
	if n := p.Uncommitted; n == 1 {
		s += " 1 uncommitted change in your checkout is not included and is left as it is."
	} else if n > 1 {
		s += fmt.Sprintf(" %d uncommitted changes in your checkout are not included and are left as they are.", n)
	}
	if p.Submodules {
		s += " Submodules are not checked out."
	}
	return s
}

// PlanWorktree plans a worktree for a task in folder, under root (Hover's worktrees
// folder). base is the ref to start from; empty means the branch the checkout is on. The
// error says why it can't be done, in a sentence for the user.
func PlanWorktree(folder, base, title, root string) (WorktreePlan, error) {
	info, err := InspectRepo(folder)
	switch {
	case errors.Is(err, ErrGitMissing):
		return WorktreePlan{}, errors.New("Git isn’t installed.")
	case errors.Is(err, ErrNotRepo):
		return WorktreePlan{}, errors.New("This folder isn’t a Git project.")
	case err != nil:
		return WorktreePlan{}, err
	}
	if info.Head == nil {
		return WorktreePlan{}, errors.New("This repository has no commit yet, so there is nothing to start a branch from.")
	}
	base = strings.TrimSpace(base)
	if base == "" {
		base = "HEAD"
		if info.Branch != nil {
			base = *info.Branch
		}
	}
	if base != "HEAD" && !ValidRef(base) {
		return WorktreePlan{}, fmt.Errorf("“%s” isn’t a branch or ref name Git takes.", base)
	}
	resolved := wsGit(info.Root, []string{"rev-parse", "--verify", "--quiet", base + "^{commit}"}, quickSecs)
	commit := strings.TrimSpace(resolved.Out)
	if !resolved.OK() || commit == "" {
		return WorktreePlan{}, fmt.Errorf("There is no branch or ref called “%s” in this project.", base)
	}
	var repo strings.Builder
	for i, c := range []rune(filepath.Base(info.Root)) {
		if i == 40 {
			break
		}
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_' {
			repo.WriteRune(c)
		} else {
			repo.WriteByte('-')
		}
	}
	if repo.Len() == 0 {
		repo.WriteString("project")
	}
	slug := Slug(title)
	slug = strings.TrimRight(slug[:min(30, len(slug))], "-")
	branch := ""
	for range 20 {
		b := "hover/" + slug + "-" + hexN(4)
		if !wsGit(info.Root, []string{"show-ref", "--verify", "--quiet", "refs/heads/" + b}, quickSecs).OK() {
			branch = b
			break
		}
	}
	if branch == "" {
		return WorktreePlan{}, errors.New("Couldn’t find a free branch name.")
	}
	dest := ""
	for range 20 {
		d := filepath.Join(root, repo.String()+"-"+hexN(8))
		if _, err := os.Lstat(d); errors.Is(err, os.ErrNotExist) {
			dest = d
			break
		}
	}
	if dest == "" {
		return WorktreePlan{}, errors.New("Couldn’t find a free folder.")
	}
	return WorktreePlan{Source: info.Root, SourceBranch: info.Branch, Base: base, BaseCommit: commit, Branch: branch, Folder: dest,
		Uncommitted: info.Changes, Submodules: info.Submodules}, nil
}

// MARK: Making and removing

// CreateWorktree makes the plan's worktree. All or nothing: a failure, or a cancel while it
// ran, leaves no folder and no branch behind, so no task starts in something that only
// looks usable.
func CreateWorktree(p WorktreePlan, c *Cancel) (core.WorkspaceBinding, error) {
	return createWith(p, c, func() {})
}

// createWith is CreateWorktree, with made called once git has made the folder (a test
// cancels there).
func createWith(p WorktreePlan, c *Cancel, made func()) (core.WorkspaceBinding, error) {
	if c.IsCancelled() {
		return core.WorkspaceBinding{}, errors.New("Cancelled.")
	}
	parent := filepath.Dir(p.Folder)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return core.WorkspaceBinding{}, fmt.Errorf("Couldn’t make %s: %v", parent, err)
	}
	fail := func(why string) (core.WorkspaceBinding, error) {
		p.Rollback()
		return core.WorkspaceBinding{}, errors.New(why)
	}
	r := wsGit(p.Source, []string{"worktree", "add", "-b", p.Branch, p.Folder, p.BaseCommit}, slowSecs)
	if !r.OK() {
		return fail("Couldn’t make the task’s own folder: " + ranLastLine(r))
	}
	made()
	if c.IsCancelled() {
		return fail("Cancelled.")
	}
	if checked := wsGit(p.Folder, []string{"rev-parse", "--is-inside-work-tree"}, quickSecs); !checked.OK() || strings.TrimSpace(checked.Out) != "true" {
		return fail("The new folder isn’t a working checkout.")
	}
	core.Logf("workspace: %s on %s from %s (%s)", p.Folder, p.Branch, p.Base, short(p.BaseCommit))
	return core.WorkspaceBinding{Kind: "worktree", Source: p.Source, Branch: sp(p.Branch), Base: sp(p.Base), BaseCommit: sp(p.BaseCommit)}, nil
}

// Rollback takes back what CreateWorktree made of the plan: the folder, Git's record of it,
// and the branch while it is still at the base commit (made just now, with nobody's work
// on it).
func (p WorktreePlan) Rollback() {
	_ = wsGit(p.Source, []string{"worktree", "remove", "--force", p.Folder}, quickSecs)
	_ = os.RemoveAll(p.Folder)
	_ = wsGit(p.Source, []string{"worktree", "prune"}, quickSecs)
	if strings.TrimSpace(wsGit(p.Source, []string{"rev-parse", "--verify", "--quiet", "refs/heads/" + p.Branch}, quickSecs).Out) == p.BaseCommit {
		_ = wsGit(p.Source, []string{"branch", "-D", p.Branch}, quickSecs)
	}
}

// Listed is one of a project's worktrees: path, branch, commit.
type Listed struct {
	Path   string
	Branch *string
	Head   string
}

// ListWorktrees are the worktrees of the project at folder, the main checkout first.
func ListWorktrees(folder string) []Listed {
	r := wsGit(folder, []string{"worktree", "list", "--porcelain"}, quickSecs)
	var out []Listed
	var cur *Listed
	for _, l := range rustLines(r.Out) {
		if p, ok := strings.CutPrefix(l, "worktree "); ok {
			if cur != nil {
				out = append(out, *cur)
			}
			cur = &Listed{Path: strings.TrimSpace(p)}
		} else if h, ok := strings.CutPrefix(l, "HEAD "); ok && cur != nil {
			cur.Head = strings.TrimSpace(h)
		} else if b, ok := strings.CutPrefix(l, "branch "); ok && cur != nil {
			cur.Branch = sp(strings.TrimPrefix(strings.TrimSpace(b), "refs/heads/"))
		}
	}
	if cur != nil {
		out = append(out, *cur)
	}
	return out
}

// Removal is what stands in the way of removing a task's worktree, and what would be lost.
type Removal struct {
	// Blockers make it unsafe: a run, a terminal, changes that exist nowhere else.
	Blockers []string
	// Unmerged are commits on the task branch that no other branch has.
	Unmerged                    int
	Changed, Untracked, Ignored int
}

func (r Removal) Safe() bool { return len(r.Blockers) == 0 }

// RemovalOf looks before removing folder, the worktree of b. busy is a task still running
// there, terminals one open there.
func RemovalOf(b core.WorkspaceBinding, folder string, busy, terminals bool) Removal {
	var r Removal
	if b.Kind != "worktree" {
		r.Blockers = append(r.Blockers, "Hover didn’t make this folder, so it won’t remove it.")
		return r
	}
	if busy {
		r.Blockers = append(r.Blockers, "A task is still running in it.")
	}
	if terminals {
		r.Blockers = append(r.Blockers, "A terminal is open in it.")
	}
	if fi, err := os.Stat(folder); err != nil || !fi.IsDir() {
		return r
	}
	st := wsGit(folder, []string{"status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching"}, slowSecs)
	for _, l := range rustLines(st.Out) {
		switch {
		case strings.HasPrefix(l, "??"):
			r.Untracked++
		case strings.HasPrefix(l, "!!"):
			r.Ignored++
		case strings.TrimSpace(l) != "":
			r.Changed++
		}
	}
	if b.Branch != nil && ValidRef(*b.Branch) {
		br := *b.Branch
		n := wsGit(b.Source, []string{"rev-list", "--count", br, "--not", "--exclude=" + br, "--branches", "--remotes"}, quickSecs)
		r.Unmerged, _ = strconv.Atoi(strings.TrimSpace(n.Out))
	}
	if r.Changed > 0 {
		r.Blockers = append(r.Blockers, countOf(r.Changed, "changed file")+" not committed.")
	}
	if r.Untracked > 0 {
		r.Blockers = append(r.Blockers, countOf(r.Untracked, "new file")+" that Git doesn’t track.")
	}
	if r.Ignored > 0 {
		r.Blockers = append(r.Blockers, countOf(r.Ignored, "file or folder")+" ignored by Git (build output, caches, local settings) that would be deleted.")
	}
	return r
}

type RemoveOpts struct {
	// Force removes although there are uncommitted, untracked or ignored files. A running
	// task or an open terminal is never overridden.
	Force bool
	// DeleteBranch also deletes the task branch: only when its commits are merged
	// elsewhere, unless DiscardUnmerged.
	DeleteBranch, DiscardUnmerged bool
}

// RemoveWorktree removes the worktree of b at folder. The branch and the session's history
// stay unless DeleteBranch. Returns what was done, in sentences; the error says why nothing
// was.
func RemoveWorktree(b core.WorkspaceBinding, folder string, busy, terminals bool, o RemoveOpts) ([]string, error) {
	before := RemovalOf(b, folder, busy, terminals)
	hard := busy || terminals || b.Kind != "worktree"
	if (hard || !o.Force) && !before.Safe() {
		return nil, errors.New(strings.Join(before.Blockers, " "))
	}
	if o.DeleteBranch && before.Unmerged > 0 && !o.DiscardUnmerged {
		return nil, fmt.Errorf("The branch has %s no other branch has. Keep the branch, or choose to discard them.", countOf(before.Unmerged, "commit"))
	}
	var done []string
	if _, err := os.Lstat(folder); err == nil {
		args := []string{"worktree", "remove"}
		if o.Force {
			args = append(args, "--force")
		}
		r := wsGit(b.Source, append(args, folder), slowSecs)
		if !r.OK() {
			return nil, errors.New("Git wouldn’t remove it: " + ranLastLine(r))
		}
		done = append(done, "The task’s folder was removed.")
	}
	_ = wsGit(b.Source, []string{"worktree", "prune"}, quickSecs)
	if b.Branch != nil {
		br := *b.Branch
		if o.DeleteBranch && ValidRef(br) {
			flag := "-d"
			if o.DiscardUnmerged {
				flag = "-D"
			}
			if r := wsGit(b.Source, []string{"branch", flag, br}, quickSecs); r.OK() {
				done = append(done, fmt.Sprintf("Branch %s was deleted.", br))
			} else {
				done = append(done, fmt.Sprintf("Branch %s was kept: %s", br, ranLastLine(r)))
			}
		} else {
			done = append(done, fmt.Sprintf("Branch %s was kept.", br))
		}
	}
	return done, nil
}

// MARK: Bringing the work back

type BroughtBack struct {
	Merged    bool
	Conflicts []string
	Message   string
}

// hoverIdent is Hover's name for git, only where the repository has none of its own.
func hoverIdent(dir string) []string {
	if strings.TrimSpace(wsGit(dir, []string{"config", "user.email"}, quickSecs).Out) == "" {
		return []string{"-c", "user.name=Hover", "-c", "user.email=hover@localhost"}
	}
	return nil
}

// BringBack merges branch into the checkout at into (an explicit action, never automatic).
// A conflict ends it: nothing is left half merged, and the files in conflict are listed.
// The receiving folder must have no uncommitted changes.
func BringBack(branch, into string) (BroughtBack, error) {
	if !ValidRef(branch) {
		return BroughtBack{}, errors.New("That branch name isn’t valid.")
	}
	info, err := InspectRepo(into)
	if err != nil {
		return BroughtBack{}, errors.New("The folder to bring the changes into isn’t a Git working folder.")
	}
	if info.Changes == 1 {
		return BroughtBack{}, fmt.Errorf("1 change is not committed in %s. Commit or set it aside first.", into)
	} else if info.Changes > 1 {
		return BroughtBack{}, fmt.Errorf("%d changes are not committed in %s. Commit or set them aside first.", info.Changes, into)
	}
	if info.Branch != nil && *info.Branch == branch {
		return BroughtBack{}, errors.New("That is the branch this folder is on.")
	}
	args := append(hoverIdent(into), "merge", "--no-ff", "-m", "Bring back the work on "+branch, branch)
	r := wsGit(into, args, slowSecs)
	if r.OK() {
		return BroughtBack{Merged: true, Conflicts: []string{}, Message: fmt.Sprintf("Merged %s.", branch)}, nil
	}
	conflicts := []string{}
	for _, l := range rustLines(wsGit(into, []string{"diff", "--name-only", "--diff-filter=U"}, quickSecs).Out) {
		if l != "" {
			conflicts = append(conflicts, l)
		}
	}
	_ = wsGit(into, []string{"merge", "--abort"}, quickSecs)
	if len(conflicts) == 0 {
		return BroughtBack{}, errors.New("The merge failed: " + ranLastLine(r))
	}
	msg := fmt.Sprintf("%d files are in conflict. Nothing was changed.", len(conflicts))
	if len(conflicts) == 1 {
		msg = "1 file is in conflict. Nothing was changed."
	}
	return BroughtBack{Conflicts: conflicts, Message: msg}, nil
}

// CommitAll commits every change in folder (tracked, new and deleted files) with message,
// under Hover's name only where the repository has none.
func CommitAll(folder, message string) error {
	if r := wsGit(folder, []string{"add", "-A"}, slowSecs); !r.OK() {
		return errors.New("Couldn’t commit the task’s changes: " + ranLastLine(r))
	}
	if r := wsGit(folder, append(hoverIdent(folder), "commit", "-q", "-m", message), slowSecs); !r.OK() {
		return errors.New("Couldn’t commit the task’s changes: " + ranLastLine(r))
	}
	return nil
}

// TreeStatus is how a task's branch stands against the checkout it came from.
type TreeStatus struct {
	SourceBranch *string
	// Ahead: commits on the task branch not on the source checkout's branch; Behind the
	// other way.
	Ahead, Behind int
	// Changed and Untracked are in the task's folder; SourceChanges in the source checkout.
	Changed, Untracked, SourceChanges int
}

// WorktreeStatus reads b's branch against its source checkout, and both folders' changes.
func WorktreeStatus(b core.WorkspaceBinding, folder string) (TreeStatus, error) {
	if b.Branch == nil || !ValidRef(*b.Branch) {
		return TreeStatus{}, errors.New("The task’s branch wasn’t saved.")
	}
	src, err := InspectRepo(b.Source)
	if err != nil {
		return TreeStatus{}, fmt.Errorf("The project it came from isn’t there any more: %s", b.Source)
	}
	var t TreeStatus
	t.SourceBranch, t.SourceChanges = src.Branch, src.Changes
	if src.Head != nil {
		into := "HEAD"
		if src.Branch != nil {
			into = *src.Branch
		}
		r := wsGit(b.Source, []string{"rev-list", "--left-right", "--count", into + "..." + *b.Branch}, quickSecs)
		if f := strings.Fields(r.Out); r.OK() && len(f) == 2 {
			t.Behind, _ = strconv.Atoi(f[0])
			t.Ahead, _ = strconv.Atoi(f[1])
		}
	}
	if fi, err := os.Stat(folder); err == nil && fi.IsDir() {
		st := wsGit(folder, []string{"status", "--porcelain=v1", "--untracked-files=normal"}, quickSecs)
		for _, l := range rustLines(st.Out) {
			if strings.HasPrefix(l, "??") {
				t.Untracked++
			} else if strings.TrimSpace(l) != "" {
				t.Changed++
			}
		}
	}
	return t, nil
}

// MARK: Choosing

// Prepared is where a new task works: its folder, and the worktree's binding and plan when
// it has one of its own. Note says what was done, or why the folder itself is used.
type Prepared struct {
	Folder  string
	Binding *core.WorkspaceBinding
	Plan    *WorktreePlan
	Note    string
}

// PrepareWorktree decides where a task asked to have its own branch works. readOnly tasks
// and Kiro Web (cloud) tasks edit nothing here, so they get no worktree; a folder that
// can't have one gets the folder itself, and the note says why. The error is only for a
// choice that can't be met (a missing base ref, a worktree that failed to form, a cancel).
func PrepareWorktree(folder, base, title, root string, readOnly, cloud bool, c *Cancel) (Prepared, error) {
	same := func(note string) (Prepared, error) { return Prepared{Folder: folder, Note: note}, nil }
	if cloud {
		return same("A Kiro Web task runs in Kiro’s cloud, so it has no folder here.")
	}
	if readOnly {
		return same("A read-only task changes nothing, so it looks at the folder itself.")
	}
	info, err := InspectRepo(folder)
	switch {
	case errors.Is(err, ErrGitMissing):
		return same("Git isn’t installed, so the task works in this folder itself.")
	case errors.Is(err, ErrNotRepo):
		return same("This isn’t a Git project, so the task works in this folder itself. Hover doesn’t turn it into one.")
	case err != nil:
		return Prepared{}, err
	case info.Head == nil:
		return same("This repository has no commit yet, so the task works in the folder itself.")
	}
	p, err := PlanWorktree(folder, base, title, root)
	if err != nil {
		return Prepared{}, err
	}
	b, err := CreateWorktree(p, c)
	if err != nil {
		return Prepared{}, err
	}
	return Prepared{Folder: p.Folder, Binding: &b, Plan: &p, Note: p.Summary()}, nil
}

// MARK: Projects

// worktreeSources are the source checkouts of worktrees under WorktreesRoot found so far.
var worktreeSources sync.Map

// ProjectFolder is the project a folder belongs to: for a worktree Hover made, the main
// checkout it was made from (read from its .git file, no git run, and kept), else the
// folder itself. A task in its own worktree then shares its project's desktop and counts
// among its company.
func ProjectFolder(folder string) string {
	root := WorktreesRoot() + string(filepath.Separator)
	if !strings.HasPrefix(filepath.Clean(folder)+string(filepath.Separator), root) || filepath.Clean(folder)+string(filepath.Separator) == root {
		return folder
	}
	if s, ok := worktreeSources.Load(folder); ok {
		return s.(string)
	}
	dirs := GitDirs(folder)
	if len(dirs) != 2 || filepath.Base(dirs[1]) != ".git" {
		return folder
	}
	src := filepath.Dir(dirs[1])
	worktreeSources.Store(folder, src)
	return src
}

// SessionProject is the project a session works in: the source of its worktree, else its
// folder.
func SessionProject(s *KiroSession) string {
	if w := s.Ext.Workspace; w != nil && w.Kind == "worktree" && w.Source != "" {
		return w.Source
	}
	return s.Folder
}
