# pi-relay specification

## Purpose

A pi session on a strong orchestrator model plans, dispatches, checks, and
integrates. The orchestrator gives each large, independent piece of a request
to a child agent that runs in a fresh context with a brief for that piece
alone.

The target is loss of depth per piece when one context holds several large
pieces. A fresh context per piece addresses that cause. Changing the model
that answers inside the same context leaves the cause in place and loses the
prompt cache on each switch, so pi-relay delegates.

Delegation costs a cold prompt cache and a start-up per child. The policy
therefore has to delegate where depth per piece is at risk and keep small,
well-specified work inline. The evals measure both directions.

## Mechanism

pi-relay is a policy layer over [subagents](https://github.com/ahrav/subagents),
which starts the children, enforces the model allowlist, and reports child usage.

| Part | Behavior |
|---|---|
| Policy section | A `before_agent_start` handler sets the `relay` entry of `systemPromptOptions.sections`. The text authorizes delegation, states when to split a request, and defines the brief. pi sends only changed sections, so switching the policy on or off keeps the cached prompt prefix on models that accept system messages mid-conversation. |
| Policy template | `extensions/relay/policy.md`, with `{{when}}`, `{{worker}}` and `{{maxParallel}}`. `policyPath` in the user's config names a replacement file, which can hold `{{briefDir}}` too. |
| Worker agent | `agents/focus.md`, added to the role directories when the subagents package emits `subagents:roles`. Its model is set in `subagents.json` under `roles.focus`. |
| Tool activation | When `Agent` is registered and inactive, the handler activates it. It stays active in that session. |
| Skill profiles | `profiles` maps a skill name to an agent and a parallel limit. A `/skill:<name>` prompt adds the profile note to that run's section. A `read` of a profiled `SKILL.md` gets the note appended to the tool result. |
| Commands | `/relay off`, `/relay auto`, `/relay always`, `/relay status`. The choice is stored in the session and restored on resume. The footer shows the mode and the worker, and its line goes as the session ends, since a client can keep the footer for the next one. |
| Dispatch log | Each `subagents:ended` event appends one JSON line to `<agent dir>/relay/dispatch.jsonl`: time, session, duration, and the child's name, role, model, turns, cost, and exit code. |
| Activation | The section is present when the mode is `auto` or `always`, `Agent` is registered, and the session model matches `orchestrators`. In a child process (`PI_SUBAGENT_CHILD=1`) the extension registers nothing. |
| Off | The default. The extension reads the user's `relay.json` as pi loads it, and decides once. While the file says `off`, is absent or does not read, it registers `/relay`, which only answers, and no handler or listener of the rows above. A file that does not read adds one `session_start` handler, which shows the warning. So the prompt, the tools, the roles, the footer and the files are those of a session without the extension. |

The decision at load has a cost. In a session that loaded with `off`, `/relay auto` turns
nothing on. A file that goes to on reaches an open session when that loads again. A file
that goes to `off` takes the policy text from an open session at its next prompt, and the
role and the dispatch log when it loads again.

The default is `off` because settings travel without `relay.json`: a copy of an agent
directory, on a worker or for a job, can name this package and lack that file.

### Configuration

`<agent dir>/relay.json` turns the policy on. While it does, `.pi/relay.json` in a trusted
project overrides it field by field. pi asks nobody for trust where that file is all that
a repository brings. So the user alone turns the policy on, and a project's `policyPath`
is passed over: a clone could name any file of the user and put its text into the prompt.

In a session that loaded with the policy on, a file is read again when its modification
time changes. A user's file that does not open, parse or validate counts as `mode: "off"`
until it reads, since it can be the one that said `off`. A project's file of that kind
counts as absent. Each such file is reported once for each change. A link that leads
nowhere is an absent file.

```json
{
  "mode": "auto",
  "orchestrators": ["*strong-model*"],
  "worker": "focus",
  "maxParallel": 8,
  "briefDir": ".relay",
  "policyPath": "my-policy.md",
  "profiles": {
    "incident-triage": { "agent": "triage-lane", "maxParallel": 12 }
  }
}
```

The worker model is named in `<agent dir>/subagents.json`:

```json
{ "roles": { "focus": { "model": "<provider/model>", "thinking": "xhigh" } } }
```

## Performance budget

- The extension makes no model call.
- Where the policy is off as pi loads the extension, no handler runs in the session.
- `before_agent_start` reads two file modification times and returns cached
  text. Every other handler returns after a name comparison for events it does
  not handle.
- The packaged policy section stays under 1,800 characters. A test enforces it.
- `npm run bench` reports load time, handler time, and section size.

## Tests

`npm test` runs `node --test` over:

- `tests/relay.test.mjs`: the extension against a fake `pi`. It covers the
  section text, activation rules, tool activation, modes and their
  persistence, config precedence, validation, a changed file, the template override,
  skill profiles, the dispatch log, the footer, and what is registered in a child
  process and while the mode is `off`.
- `tests/session.test.mjs`: the extension in sessions of real pi with a made provider.
  Where the policy is off, the request, the active tools, the roles, the footer and the
  files equal those of a session without the package. It also covers when a change of the
  file counts.
- `tests/policy.test.mjs`: the packaged policy and role are the ones of
  `evals/policy/v2/`.

## Evals

The branch `evals` holds the runner, the suites, the policy variants and the
part of this specification that describes them. `evals/policy/v2/` stands on
`main` too, since a host's `relay.json` can name it in `policyPath`. The packaged
`policy.md` and `focus.md` are `v2`. It is packaged ahead of its eval round, since
`Agent` is the tool that subagents registers, and its round is still to run.

## Platform facts this design relies on

Checked against pi 1.12.0 and subagents 0.1.0:

- `systemPromptOptions.sections` is a map of tag name to text, and a changed
  section is sent as a patch.
- `tool_result` handlers can replace a tool result's content.
- `pi.events` runs a listener before `emit` returns, so a directory added to
  `subagents:roles` is there when the emitter reads it.
- pi loads each extension anew for `/reload` and for each session that replaces
  another: `/new`, `/resume`, `/fork`, `/clone` and `/import`.
- `subagents:ended` names no session, and sessions of one process can share an event
  bus. The README asks for a bus of its own for each session.
- `AgentSessionRuntime.dispose()` emits `session_shutdown`, and `AgentSession.dispose()`
  emits nothing.
- `roles.<name>.model` in `subagents.json` takes precedence over role
  frontmatter, and a model named in a call takes precedence over both.
- Children run with `PI_SUBAGENT_CHILD=1`.
- A parent without a session file keeps child sessions in
  `<temp dir>/subagents-<random>/`.
- On the Bedrock Converse API, a tool call's arguments arrive when they are
  complete. A response that stays silent for five minutes while the model
  writes a large argument ends with `Bedrock stream ended without a stop
  reason`, and each retry repeats it. Tool calls with arguments under about
  6,000 words finish.
