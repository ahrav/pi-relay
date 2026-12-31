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
| Worker agent | `agents/focus.md`, added to the role directories when the subagents package emits `subagents:roles` and the mode is `auto` or `always`. A session that was given the role keeps it while pi has it open, also over a reload, and one whose `/relay` entries say that the policy was on keeps it for good, so that a waiting or continued child finds it. Its model is set in `subagents.json` under `roles.focus`. |
| Tool activation | When `Agent` is registered and inactive, the handler activates it. It stays active when the policy ends in that session. |
| Skill profiles | `profiles` maps a skill name to an agent and a parallel limit. A `/skill:<name>` prompt adds the profile note to that run's section. A `read` of a profiled `SKILL.md` gets the note appended to the tool result. |
| Commands | `/relay off`, `/relay auto`, `/relay always`, `/relay status`. The choice is stored in the session and restored on resume. The footer shows the mode and the worker. |
| Dispatch log | While the mode is `auto` or `always`, each `subagents:ended` event appends one JSON line to `<agent dir>/relay/dispatch.jsonl`: time, session, duration, and the child's name, role, model, turns, cost, and exit code. |
| Activation | The section is present when the mode is `auto` or `always`, `Agent` is registered, and the session model matches `orchestrators`. In a child process (`PI_SUBAGENT_CHILD=1`) the extension registers nothing. |
| Off | The default. Where nothing turned the policy on in a session, the prompt, the tools, the roles and the footer stay as they are without the extension, the dispatch log gets no record, and `/relay` alone answers. When a session turns the policy off again, an activated `Agent` tool and the role stay. The default is `off` because settings travel without `relay.json`: a copy of an agent directory, on a worker or for a job, can name this package and lack that file. |

### Configuration

`<agent dir>/relay.json`. Where the user turned the policy on, by that file or by
`/relay`, `.pi/relay.json` of a trusted project overrides it field by field. pi asks
nobody for trust where that file is all that a repository brings. So the user alone
turns the policy on, and `policyPath` in a project's file is refused: a clone could
name any file of the user and put its text into the prompt. The roles and the skills
that a project names are plain names, and its `briefDir` is a folder below it, since
each stands in a text that speaks in the user's name. No link out of the project is
followed. A `.pi` that is a file holds no config, and one that does not open, as a
folder without rights or a link in a circle, counts as off.

A change counts at the next prompt, and at once for the role and the dispatch log. A
file that stands there and does not open, parse or validate counts as `mode: "off"`
until it reads, since it can be the one that said `off`. In a session with a UI, a
warning at the next prompt names it. A mode chosen with `/relay` still holds.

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
- `before_agent_start` reads the config files that apply, parses one only when it
  changed, and returns cached policy text. Every other handler returns after a name
  comparison for events it does not handle.
- The packaged policy section stays under 1,800 characters. A test enforces it.
- `npm run bench` reports load time, handler time, and section size.

## Tests

`npm test` runs `node --test` over:

- `tests/relay.test.mjs`: the extension against a fake `pi`. It covers the
  section text, activation rules, tool activation, modes and their
  persistence, config precedence, validation, a changed file, the template override,
  skill profiles, the dispatch log, and inertness in a child process and while
  the mode is `off`.
- `tests/reload.test.mjs`: the extension in a session of real pi, behind a
  stand-in that asks for the roles in its own `session_start`, as the subagents
  package does. It covers which lookups get the role over a start, a reload, a
  new session and a change of the project's trust.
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
- The array of `subagents:roles` has a property `ctx`, the context of the session
  that asks, from subagents #25 on. An older version names none. Ahead of
  `session_start` the user's `relay.json` alone then says whether the role is given.
- `subagents:ended` names no session, and sessions of one process can share an event
  bus. The README asks for a bus of its own for each session. A pass that ends ahead of
  the first handler belongs to the session that the last lookup named. With an older
  version of subagents it waits for that handler, and the mode of that moment counts.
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
