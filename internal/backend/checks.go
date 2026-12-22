package backend

import (
	"fmt"
	"path/filepath"

	"github.com/4regab/Hover/internal/agents"
	"github.com/4regab/Hover/internal/core"
)

// `checks {id, op}`: the CI checks of a session's pull request (internal/agents/checks.go).
// `fix` sends the session the failing checks and the end of their logs, through the same
// path as `reply` (queued while it runs); `watch` hands each new failure to it until the
// checks pass, it has had three tries, or the user stopped it; `status` is the last look.
// Each answers `checks` with the `id` and `op` it was asked with; gh runs off the loop.

// newChecks makes the watches: sealed beside the orchestrator's record when there is a
// history key, in memory for this run when not.
func newChecks(link *Link, sessions *agents.KiroSessions, orch *agents.Orch, desk *agents.Desk, crypto *core.Crypto) *agents.CIWatches {
	var doc *core.Sealed
	if crypto != nil && testRunner == nil {
		doc = core.SealedIn(filepath.Join(core.Support(), "checks"), "watches", crypto)
	}
	return agents.NewCIWatches(agents.CIEnv{
		Poll: desk.PollCI,
		Logs: desk.FailedLogs,
		Send: func(key, text string) (bool, string) { return watchSend(sessions, orch, key, text) },
		Toast: func(text string) {
			if !link.closed() {
				link.out.Toast(text)
			}
		},
		Notify: func(key, title, text string) {
			if link.closed() {
				return
			}
			if t := sessionTitle(sessions, key); t != "" {
				text = t + ": " + text
			}
			link.out.Send(core.JObj(core.P("type", jst("notify")), core.P("title", jst(title)), core.P("text", jst(text))))
		},
		Changed: link.push,
	}, doc)
}

// stoppedNow: the user stopped the session (or Hover's quitting did) and nothing newer
// started, or its replies are held. A watch never starts such a session again.
func stoppedNow(s *agents.KiroSession) bool {
	return s.Held || s.Stopping || s.State == core.Cancelled
}

func sessionTitle(sessions *agents.KiroSessions, key string) string {
	if s, ok := sessions.Find(key); ok {
		return s.Title()
	}
	if saved, ok := sessions.Saved(key); ok {
		v := agents.NewKiroSession(saved.Tool)
		v.Restore(&saved)
		return v.Title()
	}
	return ""
}

// watchSend gives a watched session its fix message. A session that left the office
// (Hover restarted) is brought back to a desk as `reply` with a key does, unless the user
// had stopped it. Not sent and no reason: try again at the next look (every desk busy).
func watchSend(sessions *agents.KiroSessions, orch *agents.Orch, key, text string) (bool, string) {
	stopped := func(s *agents.KiroSession) string {
		return fmt.Sprintf("%s was stopped, so the failing checks weren’t sent and aren’t watched any more.", botName(s))
	}
	s, ok := sessions.Find(key)
	if !ok {
		saved, found := sessions.Saved(key)
		if !found {
			return false, "The task of the failing checks is gone, so they aren’t watched any more."
		}
		v := agents.NewKiroSession(saved.Tool)
		v.Restore(&saved)
		if stoppedNow(&v) {
			return false, stopped(&v)
		}
		if s, ok = sessions.Wake(key); !ok {
			return false, ""
		}
	}
	if stoppedNow(&s) || orch != nil && orch.StoppedNow(key) {
		return false, stopped(&s)
	}
	return sessions.ReplyMsg(s.ID, agents.Msg{Text: text}), ""
}

// checksJSON is state.sessions[].checks: null, or the watch and its last look (status's
// fields without `ok`).
func (b *Backend) checksJSON(key string) core.JSON {
	w, ok := b.checks.Of(key)
	if !ok || !w.Watching && w.Last == nil {
		return core.JNull
	}
	return core.JObj(statusProps(w)[1:]...)
}

// checksOf is the session's `checks` in a state: null when nothing reads them (a test's ctx).
func (c *ctx) checksOf(key string) core.JSON {
	if c.checks == nil {
		return core.JNull
	}
	return c.checks(key)
}

// checksCmd is `checks {id, op}`.
func (b *Backend) checksCmd(m core.JSON, s *agents.KiroSession) error {
	id, _ := intOf(m, "id")
	op, _ := strOf(m, "op")
	out := b.link.out
	answer := func(props ...core.Prop) {
		out.Send(core.JObj(append([]core.Prop{core.P("type", jst("checks")), core.P("id", jint(int64(id))), core.P("op", jst(op))}, props...)...))
	}
	failed := func(why string, more ...core.Prop) {
		answer(append([]core.Prop{core.P("ok", jbool(false))}, append(more, core.P("error", jst(why)))...)...)
	}
	if op != "fix" && op != "watch" && op != "status" {
		failed("Ask for fix, watch or status.")
		return nil
	}
	if s == nil {
		failed(errChat.Error())
		return nil
	}
	snap, key, sid := agents.SnapOf(s), s.Key, s.ID
	d, sessions, watches := b.desk, b.sessions, b.checks
	switch op {
	case "fix":
		go func() {
			r, logs, err := d.CIReport(&snap)
			if err != nil {
				failed(err.Error(), core.P("sent", jbool(false)), core.P("failing", jstrs(nil)))
				return
			}
			watches.Seen(key, r, false)
			failing := r.Failing()
			if len(failing) == 0 {
				why := "No checks are failing on the pull request."
				if r.Counts().Pending > 0 || len(r.Checks) == 0 {
					why = "The checks are still running, and none has failed yet."
				}
				failed(why, core.P("sent", jbool(false)), core.P("failing", jstrs(nil)))
				return
			}
			if !sessions.ReplyMsg(sid, agents.Msg{Text: agents.FixMessage(r.FailingChecks(), logs)}) {
				failed("Could not send this reply. A desk may be busy.", core.P("sent", jbool(false)), core.P("failing", jstrs(failing)))
				return
			}
			// A watch doesn't send this set again.
			watches.Seen(key, r, true)
			answer(core.P("ok", jbool(true)), core.P("sent", jbool(true)), core.P("failing", jstrs(failing)), core.P("error", core.JNull))
		}()
	case "watch":
		on, ok := boolOf(m, "on")
		if !ok {
			failed("Say whether to watch the checks.", core.P("watching", jbool(b.watching(key))))
			return nil
		}
		if !on {
			watches.Watch(key, "", false)
			answer(core.P("ok", jbool(true)), core.P("watching", jbool(false)))
			return nil
		}
		go func() {
			url, err := d.CIPullRequest(&snap)
			if err != nil {
				failed(err.Error(), core.P("watching", jbool(false)))
				return
			}
			watches.Watch(key, url, true)
			answer(core.P("ok", jbool(true)), core.P("watching", jbool(true)))
		}()
	case "status":
		// A watch looks for itself: its last look costs no gh call. Else a fresh one.
		if w, ok := watches.Of(key); ok && w.Watching && w.Last != nil {
			answer(statusProps(w)...)
			return nil
		}
		go func() {
			url, err := d.CIPullRequest(&snap)
			if err != nil {
				failed(err.Error(), core.P("watching", jbool(false)))
				return
			}
			r, cerr := d.PollCI(url)
			if cerr != nil {
				failed(cerr.Why, core.P("watching", jbool(false)))
				return
			}
			watches.Seen(key, r, false)
			w, _ := watches.Of(key)
			if w.Key == "" {
				w = agents.CIWatch{Key: key, URL: r.URL, Last: &agents.CIPoll{State: r.Outcome(), Counts: r.Counts(), URL: r.URL}}
			}
			answer(statusProps(w)...)
		}()
	}
	return nil
}

func (b *Backend) watching(key string) bool {
	w, ok := b.checks.Of(key)
	return ok && w.Watching
}

func statusProps(w agents.CIWatch) []core.Prop {
	state, url := "pending", w.URL
	var n agents.CheckCounts
	if l := w.Last; l != nil {
		state, n = l.State, l.Counts
		if l.URL != "" {
			url = l.URL
		}
	}
	return []core.Prop{
		core.P("ok", jbool(true)), core.P("watching", jbool(w.Watching)), core.P("rounds", jcount(w.Rounds)), core.P("state", jst(state)),
		core.P("fail", jcount(n.Fail)), core.P("pass", jcount(n.Pass)), core.P("pending", jcount(n.Pending)), core.P("url", jst(url)),
	}
}
