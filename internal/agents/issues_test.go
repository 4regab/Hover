package agents

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestParseIssues(t *testing.T) {
	long := strings.Repeat("é", 500)
	many := "[" + strings.TrimSuffix(strings.Repeat(`{"number":1,"title":"t","url":"https://github.com/a/b/issues/1"},`, 40), ",") + "]"
	tests := []struct {
		name, in string
		want     int
		check    func(t *testing.T, got []DeskIssue)
	}{
		{"normal", `[{"number":7,"title":"Crash on start","labels":[{"name":"bug"},{"name":"help wanted"}],"updatedAt":"2026-01-02T03:04:05Z","url":"https://github.com/a/b/issues/7","author":{"login":"zed"}}]`, 1,
			func(t *testing.T, g []DeskIssue) {
				if g[0].Number != 7 || g[0].Title != "Crash on start" || strings.Join(g[0].Labels, ",") != "bug,help wanted" || g[0].Author != "zed" {
					t.Errorf("got %+v", g[0])
				}
			}},
		{"empty", `[]`, 0, nil},
		{"title is cut to 200 characters", fmt.Sprintf(`[{"number":1,"title":%q,"url":"https://github.com/a/b/issues/1"}]`, long), 1,
			func(t *testing.T, g []DeskIssue) {
				if n := utf8.RuneCountInString(g[0].Title); n != 200 || !strings.HasSuffix(g[0].Title, "…") {
					t.Errorf("title has %d characters", n)
				}
			}},
		{"title is one line", `[{"number":1,"title":"a\nb\r\n\u001b[31mc\u0000  d","url":"https://github.com/a/b/issues/1"}]`, 1,
			func(t *testing.T, g []DeskIssue) {
				if g[0].Title != "a b [31mc d" || strings.Count(g[0].Prompt(), "\n") != 1 {
					t.Errorf("title %q, prompt %q", g[0].Title, g[0].Prompt())
				}
			}},
		{"prompt is the number, the title and the address", `[{"number":12,"title":"Add dark mode","url":"https://github.com/a/b/issues/12"}]`, 1,
			func(t *testing.T, g []DeskIssue) {
				if want := "Work on GitHub issue #12: Add dark mode\nhttps://github.com/a/b/issues/12"; g[0].Prompt() != want {
					t.Errorf("prompt %q", g[0].Prompt())
				}
			}},
		{"rows without a number or a plain https address are dropped", `[
			{"number":0,"title":"x","url":"https://github.com/a/b/issues/0"},
			{"number":-3,"title":"x","url":"https://github.com/a/b/issues/3"},
			{"number":4,"title":"x","url":"javascript:alert(1)"},
			{"number":5,"title":"x","url":"http://github.com/a/b/issues/5"},
			{"number":6,"title":"x","url":"https://github.com/a/b/issues/6 --flag"},
			{"number":8,"title":"x","url":""}]`, 0, nil},
		{"at most 30 are kept", many, 30, nil},
		{"labels are limited", `[{"number":1,"title":"x","url":"https://github.com/a/b/issues/1","labels":[{"name":"1"},{"name":"2"},{"name":"3"},{"name":"4"},{"name":"5"},{"name":"6"},{"name":"7"},{"name":"8"},{"name":"9"}]}]`, 1,
			func(t *testing.T, g []DeskIssue) {
				if len(g[0].Labels) != 8 {
					t.Errorf("%d labels", len(g[0].Labels))
				}
			}},
		{"a missing author is empty", `[{"number":1,"title":"x","url":"https://github.com/a/b/issues/1","author":null}]`, 1,
			func(t *testing.T, g []DeskIssue) {
				if g[0].Author != "" {
					t.Errorf("author %q", g[0].Author)
				}
			}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := ParseIssues(tt.in)
			if err != nil {
				t.Fatal(err)
			}
			if len(got) != tt.want {
				t.Fatalf("got %d rows, want %d", len(got), tt.want)
			}
			if tt.check != nil {
				tt.check(t, got)
			}
		})
	}
	for _, bad := range []string{``, `not json`, `{"number":1}`, `[{"number":"1"}]`, `[{"number":1,"title":5}]`} {
		if _, err := ParseIssues(bad); err == nil {
			t.Errorf("ParseIssues(%q) accepted it", bad)
		}
	}
}

func TestParseOpenPrs(t *testing.T) {
	got, err := ParseOpenPrs(`[
		{"number":3,"title":"Fix it","isDraft":true,"updatedAt":"2026-01-02T03:04:05Z","url":"https://github.com/a/b/pull/3","author":{"login":"zed"},"headRefName":"fix/it"},
		{"number":4,"title":"No address","url":"ftp://x"}]`)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Number != 3 || !got[0].IsDraft || got[0].Head != "fix/it" || got[0].Author != "zed" {
		t.Errorf("got %+v", got)
	}
	if _, err := ParseOpenPrs(`{}`); err == nil {
		t.Error("an object is not a list")
	}
}
