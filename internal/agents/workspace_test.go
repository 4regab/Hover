package agents

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/4regab/Hover/internal/core"
)

// The promises of workspace.go, as Hover 3.9's tests (hover-agents::workspace) stated them.

func wsTemp(t *testing.T) string {
	t.Helper()
	d, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func wsSh(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-c", "user.name=T", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"}, args...)...)
	cmd.Dir = dir
	var stderr strings.Builder
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("git %v: %v %s", args, err, stderr.String())
	}
	return strings.TrimSpace(string(out))
}

// wsRepo is a repository with one commit on main, the way a project folder would be.
func wsRepo(t *testing.T) string {
	t.Helper()
	if FindGit() == "" {
		t.Skip("git isn’t installed")
	}
	d := wsTemp(t)
	wsSh(t, d, "init", "-q")
	// Git for Windows turns \n into \r\n on checkout by default; the tests compare files byte for byte.
	wsSh(t, d, "config", "core.autocrlf", "false")
	wsWrite(t, filepath.Join(d, "a.txt"), "one\n")
	wsSh(t, d, "add", ".")
	wsSh(t, d, "commit", "-qm", "first")
	return d
}

func wsWrite(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func wsRead(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func wsExists(path string) bool { _, err := os.Lstat(path); return err == nil }

func wsOwn(t *testing.T, src, title, root string) Prepared {
	t.Helper()
	p, err := PrepareWorktree(src, "", title, root, false, false, NewCancel())
	if err != nil {
		t.Fatal(err)
	}
	if p.Binding == nil {
		t.Fatalf("no worktree: %s", p.Note)
	}
	return p
}

func TestWorkspaceTwoTasksGetTheirOwnBranchAndFolderAndTheCheckoutIsUntouched(t *testing.T) {
	src := wsRepo(t)
	wsWrite(t, filepath.Join(src, "a.txt"), "one\nedited but not committed\n")
	wsWrite(t, filepath.Join(src, "new.txt"), "untracked\n")
	root := wsTemp(t)
	a := wsOwn(t, src, "Fix the login", root)
	b := wsOwn(t, src, "Fix the login", root)
	if a.Folder == b.Folder || *a.Binding.Branch == *b.Binding.Branch {
		t.Fatalf("shared: %v %v", a, b)
	}
	ba := *a.Binding
	if ba.Kind != "worktree" || ba.Base == nil || *ba.Base != "main" || ba.BaseCommit == nil || len(*ba.BaseCommit) != 40 || ba.Source != src {
		t.Fatalf("binding %+v", ba)
	}
	if !strings.HasPrefix(*ba.Branch, "hover/fix-the-login-") {
		t.Fatalf("branch %s", *ba.Branch)
	}
	// Each starts from the committed state: the uncommitted edit is not there.
	if got := wsRead(t, filepath.Join(a.Folder, "a.txt")); got != "one\n" {
		t.Fatalf("a.txt %q", got)
	}
	if wsExists(filepath.Join(a.Folder, "new.txt")) {
		t.Fatal("untracked file came along")
	}
	// A write in one does not show in the other, nor in the checkout.
	wsWrite(t, filepath.Join(a.Folder, "a.txt"), "task A\n")
	if wsRead(t, filepath.Join(b.Folder, "a.txt")) != "one\n" || wsRead(t, filepath.Join(src, "a.txt")) != "one\nedited but not committed\n" ||
		wsRead(t, filepath.Join(src, "new.txt")) != "untracked\n" {
		t.Fatal("a write showed elsewhere")
	}
	if br := wsSh(t, src, "branch", "--show-current"); br != "main" {
		t.Fatalf("checkout moved to %s", br)
	}
	// The summary says what is left out.
	if !strings.Contains(a.Note, "2 uncommitted changes") {
		t.Fatal(a.Note)
	}
	// Each worktree's folder says where its commits go, for the sandbox.
	if d := GitDirs(a.Folder); len(d) != 2 || !strings.HasSuffix(d[1], ".git") {
		t.Fatalf("git dirs %v", d)
	}
	if len(GitDirs(src)) != 0 {
		t.Fatal("the main checkout has git dirs")
	}
	if info, err := Inspect(a.Folder); err != nil || !info.Linked {
		t.Fatalf("not linked: %v %v", info, err)
	}
}

func TestWorkspaceABaseRefIsChosenCheckedAndCannotBeAnOption(t *testing.T) {
	src := wsRepo(t)
	wsSh(t, src, "branch", "topic")
	root := wsTemp(t)
	p, err := PlanWorktree(src, "topic", "x", root)
	if err != nil || p.Base != "topic" {
		t.Fatalf("%v %v", p, err)
	}
	if _, err := PlanWorktree(src, "nope", "x", root); err == nil || !strings.Contains(err.Error(), "no branch or ref called “nope”") {
		t.Fatal(err)
	}
	if _, err := PlanWorktree(src, "--upload-pack=touch /tmp/x", "x", root); err == nil || !strings.Contains(err.Error(), "isn’t a branch") {
		t.Fatal(err)
	}
	if _, err := PlanWorktree(src, "a..b", "x", root); err == nil {
		t.Fatal("a..b was taken")
	}
}

func TestWorkspaceFoldersThatCannotHaveAWorktreeGetTheFolderAndAReason(t *testing.T) {
	src := wsRepo(t)
	root := wsTemp(t)
	plain := wsTemp(t)
	p, err := PrepareWorktree(plain, "", "t", root, false, false, NewCancel())
	if err != nil || p.Folder != plain || p.Binding != nil || !strings.Contains(p.Note, "isn’t a Git project") {
		t.Fatalf("%+v %v", p, err)
	}
	if wsExists(filepath.Join(plain, ".git")) {
		t.Fatal("git init ran")
	}
	unborn := wsTemp(t)
	wsSh(t, unborn, "init", "-q")
	if p, err := PrepareWorktree(unborn, "", "t", root, false, false, NewCancel()); err != nil || !strings.Contains(p.Note, "no commit yet") {
		t.Fatalf("%+v %v", p, err)
	}
	if p, err := PrepareWorktree(src, "", "t", root, true, false, NewCancel()); err != nil || p.Folder != src || p.Binding != nil {
		t.Fatalf("read only: %+v %v", p, err)
	}
	if p, err := PrepareWorktree(src, "", "t", root, false, true, NewCancel()); err != nil || p.Binding != nil || !strings.Contains(p.Note, "cloud") {
		t.Fatalf("cloud: %+v %v", p, err)
	}
	if _, err := PrepareWorktree(src, "missing", "t", root, false, false, NewCancel()); err == nil {
		t.Fatal("a missing base was taken")
	}
	if p, err := PlanWorktree(src, "", "t", root); err != nil || p.Uncommitted != 0 || p.SourceBranch == nil || *p.SourceBranch != "main" {
		t.Fatalf("%+v %v", p, err)
	}
}

func TestWorkspaceACancelOrAFailureLeavesNoFolderAndNoBranch(t *testing.T) {
	src := wsRepo(t)
	root := wsTemp(t)
	p, err := PlanWorktree(src, "", "x", root)
	if err != nil {
		t.Fatal(err)
	}
	c := NewCancel()
	c.Cancel()
	if _, err := CreateWorktree(p, c); err == nil || err.Error() != "Cancelled." {
		t.Fatal(err)
	}
	if wsExists(p.Folder) {
		t.Fatal("a folder was left")
	}
	// Cancelled only after git had finished: rolled back.
	p2, _ := PlanWorktree(src, "", "y", root)
	c2 := NewCancel()
	if _, err := createWith(p2, c2, c2.Cancel); err == nil || err.Error() != "Cancelled." {
		t.Fatal(err)
	}
	if wsExists(p2.Folder) {
		t.Fatal("a folder was left")
	}
	if b := wsSh(t, src, "branch", "--list", "hover/*"); b != "" {
		t.Fatalf("stray branch %s", b)
	}
	if n := len(strings.Split(wsSh(t, src, "worktree", "list"), "\n")); n != 1 {
		t.Fatalf("%d worktree records", n)
	}
	// A folder that is in the way makes git fail; nothing is left either.
	p3, _ := PlanWorktree(src, "", "z", root)
	wsWrite(t, filepath.Join(p3.Folder, "in-the-way"), "x")
	if _, err := CreateWorktree(p3, NewCancel()); err == nil {
		t.Fatal("made over a folder in the way")
	}
	if b := wsSh(t, src, "branch", "--list", "hover/*"); b != "" {
		t.Fatalf("stray branch %s", b)
	}
	// Rolling back a worktree made (a start that was refused) leaves nothing.
	p4, _ := PlanWorktree(src, "", "w", root)
	if _, err := CreateWorktree(p4, NewCancel()); err != nil {
		t.Fatal(err)
	}
	p4.Rollback()
	if wsExists(p4.Folder) || wsSh(t, src, "branch", "--list", "hover/*") != "" {
		t.Fatal("rollback left something")
	}
}

func TestWorkspaceRemovalIsRefusedWhileAnythingWouldBeLostAndKeepsTheBranch(t *testing.T) {
	src := wsRepo(t)
	root := wsTemp(t)
	w := wsOwn(t, src, "Work", root)
	b, dir := *w.Binding, w.Folder
	if r := RemovalOf(b, dir, true, false); !strings.Contains(r.Blockers[0], "still running") {
		t.Fatal(r.Blockers)
	}
	if r := RemovalOf(b, dir, false, true); !strings.Contains(r.Blockers[0], "terminal") {
		t.Fatal(r.Blockers)
	}
	if _, err := RemoveWorktree(b, dir, true, false, RemoveOpts{Force: true}); err == nil {
		t.Fatal("a run was overridden")
	}
	// Work that exists nowhere else.
	wsWrite(t, filepath.Join(dir, "a.txt"), "changed\n")
	wsWrite(t, filepath.Join(dir, "fresh.txt"), "fresh\n")
	wsWrite(t, filepath.Join(dir, ".gitignore"), "cache/\n")
	wsWrite(t, filepath.Join(dir, "cache", "x"), "x")
	r := RemovalOf(b, dir, false, false)
	if r.Safe() || r.Changed != 1 || r.Untracked != 2 || r.Ignored != 1 {
		t.Fatalf("%+v", r)
	}
	if _, err := RemoveWorktree(b, dir, false, false, RemoveOpts{}); err == nil || !wsExists(dir) {
		t.Fatal("removed with work in it")
	}
	// Commit it: the branch now has a commit no other branch has.
	wsSh(t, dir, "add", "-A")
	wsSh(t, dir, "commit", "-qm", "work")
	if err := os.RemoveAll(filepath.Join(dir, "cache")); err != nil {
		t.Fatal(err)
	}
	r = RemovalOf(b, dir, false, false)
	if !r.Safe() || r.Unmerged != 1 {
		t.Fatalf("%+v", r)
	}
	if _, err := RemoveWorktree(b, dir, false, false, RemoveOpts{DeleteBranch: true}); err == nil || !strings.Contains(err.Error(), "1 commit") || !wsExists(dir) {
		t.Fatal(err)
	}
	// Removing keeps the branch unless asked.
	done, err := RemoveWorktree(b, dir, false, false, RemoveOpts{})
	if err != nil || wsExists(dir) || !slices.ContainsFunc(done, func(d string) bool { return strings.Contains(d, "was kept") }) {
		t.Fatal(done, err)
	}
	if wsSh(t, src, "branch", "--list", *b.Branch) == "" {
		t.Fatal("the branch went")
	}
	// A folder Hover did not make is never removed.
	if RemovalOf(core.WorkspaceBinding{Kind: "folder", Source: src}, src, false, false).Safe() {
		t.Fatal("a folder Hover didn't make is removable")
	}
}

func TestWorkspaceATasksWorkComesBackOnlyOnRequestAndAConflictChangesNothing(t *testing.T) {
	src := wsRepo(t)
	root := wsTemp(t)
	parent := wsOwn(t, src, "Lead", root)
	helper := wsOwn(t, src, "Helper", root)
	pf, hf, hb := parent.Folder, helper.Folder, *helper.Binding.Branch
	wsWrite(t, filepath.Join(hf, "helper.txt"), "h\n")
	wsWrite(t, filepath.Join(hf, "a.txt"), "helper version\n")
	wsSh(t, hf, "add", "-A")
	wsSh(t, hf, "commit", "-qm", "helper")
	if wsExists(filepath.Join(pf, "helper.txt")) {
		t.Fatal("work came back by itself")
	}
	wsWrite(t, filepath.Join(pf, "a.txt"), "lead version\n")
	if _, err := BringBack(hb, pf); err == nil || !strings.Contains(err.Error(), "not committed") {
		t.Fatal(err)
	}
	wsSh(t, pf, "commit", "-qam", "lead")
	r, err := BringBack(hb, pf)
	if err != nil || r.Merged || !slices.Equal(r.Conflicts, []string{"a.txt"}) {
		t.Fatalf("%+v %v", r, err)
	}
	if wsRead(t, filepath.Join(pf, "a.txt")) != "lead version\n" || wsSh(t, pf, "status", "--porcelain") != "" {
		t.Fatal("half merged")
	}
	// Without the clash it merges.
	wsSh(t, hf, "checkout", "-q", "HEAD~1")
	wsSh(t, hf, "checkout", "-q", "-B", hb)
	wsWrite(t, filepath.Join(hf, "only.txt"), "o\n")
	wsSh(t, hf, "add", "-A")
	wsSh(t, hf, "commit", "-qm", "only")
	if r, err := BringBack(hb, pf); err != nil || !r.Merged || !wsExists(filepath.Join(pf, "only.txt")) {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := BringBack("--upload-pack=x", pf); err == nil {
		t.Fatal("an option was taken for a branch")
	}
}

func TestWorkspaceStatusCountsAndCommitAllThenMergeIntoTheSource(t *testing.T) {
	src := wsRepo(t)
	root := wsTemp(t)
	w := wsOwn(t, src, "Status", root)
	b := *w.Binding
	wsWrite(t, filepath.Join(w.Folder, "a.txt"), "two\n")
	wsWrite(t, filepath.Join(w.Folder, "b.txt"), "b\n")
	st, err := WorktreeStatus(b, w.Folder)
	if err != nil || st.Ahead != 0 || st.Changed != 1 || st.Untracked != 1 || st.SourceBranch == nil || *st.SourceBranch != "main" {
		t.Fatalf("%+v %v", st, err)
	}
	// A repository with no identity of its own commits as Hover.
	wsSh(t, src, "config", "user.name", "")
	wsSh(t, src, "config", "user.email", "")
	if err := CommitAll(w.Folder, "Hover: Status"); err != nil {
		t.Fatal(err)
	}
	wsWrite(t, filepath.Join(src, "c.txt"), "c\n")
	wsSh(t, src, "add", "c.txt")
	wsSh(t, src, "commit", "-qm", "on main")
	st, _ = WorktreeStatus(b, w.Folder)
	if st.Ahead != 1 || st.Behind != 1 || st.Changed+st.Untracked != 0 || st.SourceChanges != 0 {
		t.Fatalf("%+v", st)
	}
	r, err := BringBack(*b.Branch, src)
	if err != nil || !r.Merged || wsRead(t, filepath.Join(src, "b.txt")) != "b\n" {
		t.Fatalf("%+v %v", r, err)
	}
	if st, _ = WorktreeStatus(b, w.Folder); st.Ahead != 0 {
		t.Fatalf("%+v", st)
	}
}

func TestWorkspaceWorktreesAreListedAndCountAsTheirProject(t *testing.T) {
	src := wsRepo(t)
	w := wsOwn(t, src, "One", WorktreesRoot())
	t.Cleanup(func() { w.Plan.Rollback() })
	all := ListWorktrees(src)
	if len(all) != 2 || all[0].Path != src {
		t.Fatalf("%+v", all)
	}
	real := func(p string) string { r, _ := filepath.EvalSymlinks(p); return r }
	if !slices.ContainsFunc(all, func(m Listed) bool {
		return real(m.Path) == real(w.Folder) && m.Branch != nil && *m.Branch == *w.Binding.Branch
	}) {
		t.Fatalf("%+v", all)
	}
	if ProjectFolder(w.Folder) != src || !SameProject(w.Folder, src) || SpaceTitle(w.Folder) != filepath.Base(src) {
		t.Fatalf("%s is not %s", ProjectFolder(w.Folder), src)
	}
	if ProjectFolder(src) != src {
		t.Fatal("a checkout is another project")
	}
	s := KiroSession{Folder: w.Folder, Ext: core.SessionExt{Workspace: w.Binding}}
	if SessionProject(&s) != src {
		t.Fatal(SessionProject(&s))
	}
}
