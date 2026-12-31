# pi-relay

A [pi](https://pi.dev) extension for sessions that run on a strong orchestrator
model. It adds a delegation policy to the system prompt. Under the policy the
orchestrator gives each large, independent piece of a request to a child
agent, and each child works in a fresh context on a worker model with a brief
for that piece alone. The orchestrator checks the reports and integrates them.

pi-relay needs [subagents](https://github.com/ahrav/subagents), which starts
the children.

## Install

```bash
pi install git:github.com/ahrav/subagents
pi install git:github.com/ahrav/pi-relay
```

It needs [subagents](https://github.com/ahrav/subagents) with its pull request 25,
which names the session that looks a role up. With an older one `~/.pi/agent/relay.json`
alone counts for the first lookup of a session, at its start and at a reload.

**The first reload that brings this version in place of one from ahead of 31 December
2026:** the older version gave the role `focus` in each mode and leaves no word of it. So
ahead of that reload, run `/relay off` in each session where a pass of `focus` waits or a
child of it is to go on later, also where the mode is `off` already. Where the policy is
to stay on there, run `/relay` with its mode, `auto` or `always`. The session keeps the
role by that entry, also when it is closed and opened again. A client that keeps the
footer over `/new` can show the older version's line until it starts anew, where the mode
goes to `off` with that reload and no `/relay off` came ahead of it.

Where a child finds `No role is called "focus"`, `/relay auto` gives its session the role,
and the role stays behind `/relay off`.

Name the worker model in `~/.pi/agent/subagents.json`:

```json
{ "roles": { "focus": { "model": "<provider/model>", "thinking": "xhigh" } } }
```

Turn the policy on in `~/.pi/agent/relay.json`:

```json
{ "mode": "auto" }
```

## Use

The policy is `off` until `relay.json` or `/relay` turns it on.

| Command | Effect |
|---|---|
| `/relay auto` | Delegate when a request holds two or more independent, substantial pieces |
| `/relay always` | Delegate every substantial piece |
| `/relay off` | Remove the policy from this session |
| `/relay status` | Show the mode, the worker, and whether the policy is active |

The footer shows `relay: <mode> → <worker>` while the policy is active.

Where nothing turned the policy on in a session, pi-relay changes nothing there:
the system prompt, the tools, the roles and the footer stay as they are, and the
dispatch log gets no record. When the policy is turned off again in a session, two
things stay with it, so that its children can go on: the `Agent` tool where the
policy activated it, and the role `focus`. The role stays while pi has the session
open, or while a program holds its session manager. In a session that is opened again it stays where `/relay` turned the policy on or
off there, and otherwise it goes by the mode of that moment.

## Configure

`~/.pi/agent/relay.json` turns the policy on, or `/relay` does in one session. Where
it is on, `.pi/relay.json` of a trusted project can turn it off for its sessions and
set each field but `policyPath`. There a role or a skill is a name of at most 64 letters,
digits and `. : _ -`, and `briefDir` is a folder below the project, of at most 200 letters,
digits and `. / _ -`, with no link out of the project on its way. Where a project's file holds another value, or does not open, a warning
names the reason and the project counts as `off` until it is mended. A value that these
rules refuse goes into `~/.pi/agent/relay.json`.

| Field | Default | Meaning |
|---|---|---|
| `mode` | `"off"` | `off`, `auto`, or `always` |
| `orchestrators` | `[]` | Patterns over `provider/model-id`, with `*` as a wildcard. The policy applies when the session model matches one. An empty list matches every model. |
| `worker` | `"focus"` | The role that does one piece |
| `maxParallel` | `8` | Largest number of children at once |
| `briefDir` | `".relay"` | Directory for brief files, relative to the working directory. A template of your own can name it as `{{briefDir}}`; the packaged one does not. |
| `policyPath` | packaged policy | A policy template that replaces `extensions/relay/policy.md` |
| `profiles` | `{}` | Skill name to `{ "agent", "maxParallel" }`: the agent and limit for that skill's lanes |

The policy text is a plain markdown template. Copy `extensions/relay/policy.md`,
edit it, and point `policyPath` in your own `relay.json` at the copy.

A file that does not open or parse, or that holds an unknown field or a wrong
value, counts as `mode: "off"` until it is mended. In a session with a UI, a warning
at the next prompt names it. A mode chosen with `/relay` still holds.

A program that runs sessions by pi's SDK gives each an event bus of its own, since the
end of a pass names no session. It ends each by `AgentSessionRuntime.dispose()`, which
tells the extensions first. `session.dispose()` alone tells them nothing: the line in the
footer stays, and a role or a record from ahead of the first handler is lost.

Such a program sets `PI_CODING_AGENT_DIR` to an absolute path and leaves it as it is, and
starts a process for each agent directory, since the extension reads the directory of the
process.

While the mode is `auto` or `always`, each finished pass of a child appends a
record to `~/.pi/agent/relay/dispatch.jsonl` with its name, role, model, turns,
and cost.

## Develop

```bash
npm ci
npm test            # extension tests
npm run typecheck
npm run bench       # load time, handler time, policy size
```

`docs/spec.md` describes the design.

## Evals

The runner, the suites and their graders lie on the branch `evals`, so that a
host which installs this package gets the extension alone. To go there:

```bash
git worktree add ../pi-relay-evals origin/evals && cd ../pi-relay-evals && npm ci
```

Its `evals/README.md` says how to run them.
