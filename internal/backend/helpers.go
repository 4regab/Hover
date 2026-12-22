package backend

import (
	"errors"
	"fmt"
	"path/filepath"

	"github.com/4regab/Hover/internal/agents"
	"github.com/4regab/Hover/internal/core"
)

// Helpers: agents asking other agents for help (internal/agents/orch.go), on the hosts'
// backend as in the Go app (internal/app/hover.go). The sessions' MCP lists already carry
// the helpers server (agents.OrchServers); without an orchestrator installed its every
// call was refused. The record of runs is sealed with the history key in the data folder
// so a restart delivers what finished while no lead was there; without a key it lives for
// this run only, as the history does.

// newOrch makes and installs the orchestrator over the sessions. A test's stand-in
// runners keep it in memory, as the Go app's tests do.
func newOrch(sessions *agents.KiroSessions, settings *core.Settings, crypto *core.Crypto) *agents.Orch {
	var doc *core.Sealed
	if crypto != nil && testRunner == nil {
		doc = core.SealedIn(filepath.Join(core.Support(), "orch"), "runs", crypto)
	}
	o := agents.NewOrch(sessions, agents.NewSystemEnv(settings), doc)
	o.Install()
	return o
}

// botName is what the user calls the session's agent: its bot's name, else the tool's.
func botName(s *agents.KiroSession) string {
	if n := agents.BotName(s.Bot); n != "" {
		return n
	}
	return s.Tool.Name()
}

// delegation is `delegation {id, on}`: the switch for a task's helpers (the Go app's chat
// menu, internal/shell/chatact.go "helpers"). Answered with a state and a toast.
func (b *Backend) delegation(m core.JSON, s *agents.KiroSession) error {
	if s == nil {
		return errChat
	}
	on, ok := boolOf(m, "on")
	if !ok {
		return errors.New("Say whether this task may ask other agents for help.")
	}
	if on {
		// The same tasks as the Go app's menu offers it to: helpers ride a Unix socket, a
		// Kiro Web task runs in the cloud, and a helper doesn't lead helpers of its own.
		switch {
		case !agents.OrchMcpSupported():
			return errors.New("Helpers aren’t available on this computer yet.")
		case s.Cloud != nil:
			return errors.New("A Kiro Web task can’t ask other agents for help.")
		case s.Ext.Orch != nil && s.Ext.Orch.Parent != nil:
			return errors.New("A helper can’t ask other agents for help.")
		}
	}
	if b.orch == nil || !b.orch.Enable(s.Key, on) {
		return errChat
	}
	name := botName(s)
	if on {
		l := core.DefaultDelegationLimits()
		b.link.out.Toast(fmt.Sprintf("%s can ask other agents for help: up to %d helpers, %d at once.", name, l.MaxHelpers, l.MaxParallel))
	} else {
		b.link.out.Toast(name + " won't ask other agents.")
	}
	b.link.push()
	return nil
}
