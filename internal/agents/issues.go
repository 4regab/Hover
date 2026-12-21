package agents

// The desk's Issues tab: the open issues and open pull requests of the GitHub repository
// the session's folder belongs to, read through gh like the Pull request and Linked tabs.
// No model is involved. Everything gh prints is text that someone else wrote, so it is parsed
// into typed structs, cut short, and never reaches a shell or a command line: a new task
// from an issue gets only its number, one line of its title and its address.

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

const (
	// issueLimit is how many of each gh is asked for.
	issueLimit = 30
	// issueTitleMax, issueLabelMax and issueLabelsMax cut what a list row can hold.
	issueTitleMax  = 200
	issueLabelMax  = 40
	issueLabelsMax = 8
	issueNameMax   = 40
	issueURLMax    = 300
	// issuesOutMax is gh's output we read: 30 rows with long titles fit well inside.
	issuesOutMax = 512 * 1024
)

const (
	issueFields = "number,title,labels,updatedAt,url,author"
	prListField = "number,title,isDraft,updatedAt,url,author,headRefName"
)

// DeskIssue is an open issue.
type DeskIssue struct {
	Number    uint32
	Title     string
	Labels    []string
	UpdatedAt string
	URL       string
	Author    string
}

// Prompt is what a new task from the issue starts with: the agent reads the issue itself
// with gh, so the body is not pasted in. Title is one line, so the address stays on its own.
func (i DeskIssue) Prompt() string {
	return fmt.Sprintf("Work on GitHub issue #%d: %s\n%s", i.Number, i.Title, i.URL)
}

// DeskOpenPr is an open pull request of the repository.
type DeskOpenPr struct {
	Number    uint32
	Title     string
	IsDraft   bool
	UpdatedAt string
	URL       string
	Author    string
	Head      string
}

// DeskIssues is the Issues tab. Kind is PrError (Message says why there is nothing),
// PrSetup (gh isn't installed or signed in, as the Pull request tab says) or PrOpen (the
// lists). Note says why one list is missing when the other is there (a fork often has
// issues turned off).
type DeskIssues struct {
	Kind    PrPanelKind
	Message string
	Need    GhNeed
	Note    string
	Issues  []DeskIssue
	Prs     []DeskOpenPr
}

// ghAuthor is the part of gh's author object we read.
type ghAuthor struct {
	Login string `json:"login"`
}

type ghIssueRow struct {
	Number    int64    `json:"number"`
	Title     string   `json:"title"`
	UpdatedAt string   `json:"updatedAt"`
	URL       string   `json:"url"`
	Author    ghAuthor `json:"author"`
	Labels    []struct {
		Name string `json:"name"`
	} `json:"labels"`
}

type ghPrRow struct {
	Number      int64    `json:"number"`
	Title       string   `json:"title"`
	IsDraft     bool     `json:"isDraft"`
	UpdatedAt   string   `json:"updatedAt"`
	URL         string   `json:"url"`
	Author      ghAuthor `json:"author"`
	HeadRefName string   `json:"headRefName"`
}

// oneLine is s as a single clipped line: control characters dropped, runs of white space
// made one space. A title with a line break could otherwise split the prompt built from it.
func oneLine(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && !unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s)
	return clipChars(strings.Join(strings.Fields(s), " "), max)
}

// issueURL is u when it is a plain https address, else "": a row's address is opened in
// the browser, so nothing gh prints is trusted to be one.
func issueURL(u string) string {
	if !strings.HasPrefix(u, "https://") || len(u) > issueURLMax || strings.ContainsFunc(u, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return ""
	}
	return u
}

// ParseIssues reads `gh issue list --json number,title,labels,updatedAt,url,author`. A row
// without a positive number or a usable address is dropped; at most issueLimit are kept.
func ParseIssues(out string) ([]DeskIssue, error) {
	var rows []ghIssueRow
	if err := json.Unmarshal([]byte(out), &rows); err != nil {
		return nil, err
	}
	list := make([]DeskIssue, 0, min(len(rows), issueLimit))
	for _, r := range rows {
		url := issueURL(r.URL)
		if r.Number <= 0 || r.Number > 1<<31 || url == "" || len(list) == issueLimit {
			continue
		}
		var labels []string
		for _, l := range r.Labels {
			if name := oneLine(l.Name, issueLabelMax); name != "" && len(labels) < issueLabelsMax {
				labels = append(labels, name)
			}
		}
		list = append(list, DeskIssue{uint32(r.Number), oneLine(r.Title, issueTitleMax), labels, oneLine(r.UpdatedAt, 40), url, oneLine(r.Author.Login, issueNameMax)})
	}
	return list, nil
}

// ParseOpenPrs reads `gh pr list --json number,title,isDraft,updatedAt,url,author,headRefName`.
func ParseOpenPrs(out string) ([]DeskOpenPr, error) {
	var rows []ghPrRow
	if err := json.Unmarshal([]byte(out), &rows); err != nil {
		return nil, err
	}
	list := make([]DeskOpenPr, 0, min(len(rows), issueLimit))
	for _, r := range rows {
		url := issueURL(r.URL)
		if r.Number <= 0 || r.Number > 1<<31 || url == "" || len(list) == issueLimit {
			continue
		}
		list = append(list, DeskOpenPr{uint32(r.Number), oneLine(r.Title, issueTitleMax), r.IsDraft, oneLine(r.UpdatedAt, 40), url, oneLine(r.Author.Login, issueNameMax), oneLine(r.HeadRefName, 100)})
	}
	return list, nil
}

// Issues is the Issues tab: the folder's repository's open issues and pull requests (60 s).
// Runs gh.
func (d *Desk) Issues(s *DeskSnap) DeskIssues {
	if s.isCloud() {
		// A Kiro Web session works in Kiro's sandbox: the folder here isn't its repository.
		return DeskIssues{Kind: PrError, Message: "This session runs in Kiro’s cloud, not on this computer."}
	}
	repo := d.RepoOf(s.Folder)
	if !repo.Git {
		if d.git == "" {
			return DeskIssues{Kind: PrError, Message: "Git isn’t installed."}
		}
		return DeskIssues{Kind: PrError, Message: "Not a Git repository."}
	}
	gh := d.gh.Exe()
	if gh == "" {
		return DeskIssues{Kind: PrSetup, Need: NeedInstall, Message: "Install the GitHub CLI to see issues and pull requests."}
	}
	if !d.gh.Check(false).SignedIn {
		return DeskIssues{Kind: PrSetup, Need: NeedSignIn, Message: "Sign in to GitHub to see issues and pull requests."}
	}
	return deskCached(d, "issues\x00"+s.Folder, 60*time.Second, func() DeskIssues { return d.issuesOf(gh, s.Folder) })
}

func (d *Desk) issuesOf(gh, folder string) DeskIssues {
	var (
		wg               sync.WaitGroup
		issues           []DeskIssue
		prs              []DeskOpenPr
		issuesErr, prErr string
	)
	// gh is given the arguments one by one, never a shell line.
	ask := func(args ...string) (string, string) {
		r := d.runGh(gh, folder, 20000, issuesOutMax, nil, args...)
		switch {
		case r.Code != 0:
			return "", GhReason(r.Err)
		case r.Capped:
			return "", "gh’s answer was too long to read."
		}
		return r.Out, ""
	}
	wg.Add(2)
	go func() {
		defer wg.Done()
		out, why := ask("issue", "list", "--state", "open", "--limit", strconv.Itoa(issueLimit), "--json", issueFields)
		if why == "" {
			var err error
			if issues, err = ParseIssues(out); err != nil {
				why = "gh’s answer couldn’t be read."
			}
		}
		issuesErr = why
	}()
	go func() {
		defer wg.Done()
		out, why := ask("pr", "list", "--state", "open", "--limit", strconv.Itoa(issueLimit), "--json", prListField)
		if why == "" {
			var err error
			if prs, err = ParseOpenPrs(out); err != nil {
				why = "gh’s answer couldn’t be read."
			}
		}
		prErr = why
	}()
	wg.Wait()
	switch {
	case issuesErr != "" && prErr != "":
		return DeskIssues{Kind: PrError, Message: issuesErr}
	case issuesErr != "":
		return DeskIssues{Kind: PrOpen, Note: "Issues: " + issuesErr, Prs: prs}
	case prErr != "":
		return DeskIssues{Kind: PrOpen, Note: "Pull requests: " + prErr, Issues: issues}
	}
	return DeskIssues{Kind: PrOpen, Issues: issues, Prs: prs}
}
