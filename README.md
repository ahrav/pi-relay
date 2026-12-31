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

While the mode is `off`, the session keeps its system prompt, its tools and its
roles as they are, and no record is written.

## Configure

`~/.pi/agent/relay.json`, or `.pi/relay.json` in a trusted project:

| Field | Default | Meaning |
|---|---|---|
| `mode` | `"off"` | `off`, `auto`, or `always` |
| `orchestrators` | `[]` | Patterns over `provider/model-id`, with `*` as a wildcard. The policy applies when the session model matches one. An empty list matches every model. |
| `worker` | `"focus"` | The role that does one piece |
| `maxParallel` | `8` | Largest number of children at once |
| `briefDir` | `".relay"` | Directory for brief files, relative to the working directory |
| `policyPath` | packaged policy | A policy template that replaces `extensions/relay/policy.md` |
| `profiles` | `{}` | Skill name to `{ "agent", "maxParallel" }`: the agent and limit for that skill's lanes |

The policy text is a plain markdown template. Copy `extensions/relay/policy.md`,
edit it, and point `policyPath` at the copy.

A file that does not read, or that names an unknown field, turns the mode `off`
until it is mended, and a warning names the file. `/relay auto` still works in
that session.

While the mode is `auto` or `always`, each finished pass of a child appends a
record to `~/.pi/agent/relay/dispatch.jsonl` with its name, role, model, turns,
and cost.

## Develop

```bash
npm ci
npm test            # extension tests and eval grader validation
npm run typecheck
npm run bench       # load time, handler time, policy size
```

`docs/spec.md` describes the design and the eval method.

## Evals

The runner calls real models through pi and runs each one under a macOS
sandbox that confines writes to the run's own directory.

```bash
cp evals/arms.example.json evals/arms.json     # then name your models

# Build a fixture of real bugs from a public repository (needs git, gh, npm or uv).
node evals/backlog/build.mjs --repo eslint --fixture ~/relay-work/fixtures/eslint

# Run one arm on the train bundles, then summarize.
node evals/run.mjs --out ~/relay-runs/first --work-dir ~/relay-work \
  --suite backlog --fixture ~/relay-work/fixtures/eslint \
  --arms relay --cases bundles --split train --modes audit
node evals/report.mjs ~/relay-runs/first
```

`--work-dir` holds every run's files and must be outside the system temp
directory. Keep `--out` outside this repository.

The runner limits its own load. `--max-slots` (default 4) is the number of
agents that run at once, and every run is at background priority. A run reaches
the network only through the hosts named with `--egress-allow`, for example
`--egress-allow 'bedrock-runtime.*.amazonaws.com' --aws-profile <profile>`.
