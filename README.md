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

Name the worker model in `~/.pi/agent/subagents.json`:

```json
{ "roles": { "focus": { "model": "<provider/model>", "thinking": "xhigh" } } }
```

Turn the policy on in `~/.pi/agent/relay.json`, then start a session or run `/reload`:

```json
{ "mode": "auto" }
```

## Use

The policy is `off` until `mode` in `~/.pi/agent/relay.json` says `auto` or `always`.
pi-relay looks at that file as pi loads it: at the start of pi, at `/reload`, and where
another session takes the place of the open one, by `/new`, `/resume`, `/fork`, `/clone`
or `/import`.

**Where the file says `off`, is absent or does not read,** the session is the one that it
is without this package: the same system prompt, tools, roles, footer and files. The
command `/relay` is there and only answers: with each argument it says that the policy
is off and names the file that turns it on. A file that does not read gives one warning
at the start of the session, where the session has a UI.

**Where the file turns the policy on,** `/relay` sets the mode of the session:

| Command | Effect |
|---|---|
| `/relay auto` | Delegate when a request holds two or more independent, substantial pieces |
| `/relay always` | Delegate every substantial piece |
| `/relay off` | Remove the policy from this session |
| `/relay status` | Show the mode, the worker, and whether the policy is active |

The footer shows `relay: <mode> → <worker>` while the policy is active. The line goes as
the session ends.

What a change of the mode does:

- In a session that loaded with `off`, `/relay auto` and `/relay always` turn nothing on and
  name the file, also where the session chose a mode earlier. In one that loaded with the
  policy on they count, also where the file or a project's file says `off` by now.
- A file that goes to `auto` or `always` reaches an open session when that loads again.
- A session that loaded with the policy on loses the policy text at its next prompt, when
  the file, a project's file or `/relay` goes to `off`. It keeps the role `focus`, the
  dispatch log and an `Agent` tool that the policy activated until it loads again.
- Loading again with `off` in the file takes the role `focus` away. A child of that role
  that waits in line, or that is to go on later, then fails with `No role is called
  "focus"`. Let such children end first, or keep the policy on for them.

The version before this one gave the role in each mode and left its line in the footer.
So at the first `/reload` into this version with `off` in the file, the last point holds
too, and a client of `--mode rpc` that keeps the footer can show the old line until it
starts anew.

## Configure

`~/.pi/agent/relay.json` alone turns the policy on. While it does, `.pi/relay.json` of a
trusted project overrides it field by field, and can turn the policy off for its sessions.
A `policyPath` in a project's file is passed over, with one warning for each change of the
file.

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

In a session that loaded with the policy on, an edit of either file counts at the next
prompt. Your own file counts as `mode: "off"` while it does not open or parse, or holds an
unknown field or a wrong value. A project's file of that kind counts as absent. In a
session with a UI, a warning at the next prompt names the file. A mode chosen with
`/relay` still holds.

There, each finished pass of a child appends a record to
`~/.pi/agent/relay/dispatch.jsonl` with its name, role, model, turns, and cost.

A program that runs sessions by pi's SDK gives each an event bus of its own, since a
lookup of a role is answered on the whole bus and the end of a pass names no session. It
ends each by `AgentSessionRuntime.dispose()`, which tells the extensions first.
`session.dispose()` alone tells them nothing, and the line in the footer stays.

Such a program sets `PI_CODING_AGENT_DIR` to an absolute path and leaves it as it is, and
starts a process for each agent directory, since the extension reads the directory of the
process.

Known limits: [#3](https://github.com/ahrav/pi-relay/issues/3) with the policy on, and
[#4](https://github.com/ahrav/pi-relay/issues/4) for programs on pi's SDK.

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
