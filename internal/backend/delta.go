package backend

import (
	"hash/fnv"

	"github.com/4regab/Hover/internal/core"
)

// sentState is what the last `state` had, for a host that takes deltas (the Mac's). Every
// change sent the whole office again: the history and every turn of every session, so a
// long chat's every streamed word sent its whole transcript to the host and the page. Now
// a state leaves out the history when it is the same, and of each session the turns before
// the first one that changed: that session has `turnsFrom`, the number of turns the host
// keeps from the state before. Each state has a number (`seq`); a delta says which state
// it builds on (`base`), and a host that doesn't have that one asks for a whole state
// (`fullState`). The first state, and the one after `fullState`, are whole.
type sentState struct {
	seq     int64
	history uint64
	// turns are the hashes of each session's turns, by session id; nil: send it whole.
	turns map[int64][]uint64
}

func (s *sentState) reset() { s.turns = nil }

func digest(v core.JSON) uint64 {
	h := fnv.New64a()
	h.Write([]byte(v.Compact()))
	return h.Sum64()
}

// next is the state to send for this snapshot, and remembers it.
func (s *sentState) next(state core.JSON) core.JSON {
	props, err := state.Props()
	if err != nil {
		return state
	}
	base, delta := s.seq, s.turns != nil
	s.seq++
	seen := map[int64][]uint64{}
	out := make([]core.Prop, 0, len(props)+3)
	for _, p := range props {
		switch p.Key {
		case "history":
			h := digest(p.Val)
			same := delta && h == s.history
			s.history = h
			if same {
				continue
			}
		case "sessions":
			if items, err := p.Val.Items(); err == nil {
				list := make([]core.JSON, len(items))
				for i, x := range items {
					list[i] = s.session(x, delta, seen)
				}
				p = core.P("sessions", core.JArr(list...))
			}
		}
		out = append(out, p)
	}
	s.turns = seen
	out = append(out, core.P("seq", jint(s.seq)))
	if delta {
		out = append(out, core.P("delta", jbool(true)), core.P("base", jint(base)))
	}
	return core.JObj(out...)
}

// session is one session of the state: whole when it is new to the host, else with only
// its turns from the first that changed.
func (s *sentState) session(x core.JSON, delta bool, seen map[int64][]uint64) core.JSON {
	props, err := x.Props()
	if err != nil {
		return x
	}
	idv, _ := x.Get("id")
	id, err := idv.I64()
	if err != nil {
		return x
	}
	tv, _ := x.Get("turns")
	items, err := tv.Items()
	if err != nil {
		return x
	}
	hashes := make([]uint64, len(items))
	for i, t := range items {
		hashes[i] = digest(t)
	}
	seen[id] = hashes
	old, had := s.turns[id]
	if !delta || !had {
		return x
	}
	from := 0
	for from < len(hashes) && from < len(old) && hashes[from] == old[from] {
		from++
	}
	out := make([]core.Prop, 0, len(props)+1)
	for _, p := range props {
		if p.Key == "turns" {
			p = core.P("turns", core.JArr(items[from:]...))
		}
		out = append(out, p)
	}
	return core.JObj(append(out, core.P("turnsFrom", jint(int64(from))))...)
}
