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
well-specified work inline. The eval suites measure both directions.

## Mechanism

pi-relay is a policy layer over [subagents](https://github.com/ahrav/subagents),
which starts the children, enforces the model allowlist, and reports child usage.

| Part | Behavior |
|---|---|
| Policy section | A `before_agent_start` handler sets the `relay` entry of `systemPromptOptions.sections`. The text authorizes delegation, states when to split a request, and defines the brief. pi sends only changed sections, so switching the policy on or off keeps the cached prompt prefix on models that accept system messages mid-conversation. |
| Policy template | `extensions/relay/policy.md`, with `{{when}}`, `{{worker}}`, `{{maxParallel}}`, and `{{briefDir}}`. `policyPath` in the config names a replacement file. |
| Worker agent | `agents/focus.md`, added to the role directories when the subagents package emits `subagents:roles`. With the mode at `off` it is added only for a session that has a child of that role, since a child looks its role up again when it leaves the line and when it goes on. The session entry `relay-child`, written at the first `subagents:begun` of the role, and the `subagents` entries of the children say so. Its model is set in `subagents.json` under `roles.focus`. |
| Tool activation | When `Agent` is registered and inactive, the handler activates it for the run. |
| Skill profiles | `profiles` maps a skill name to an agent and a parallel limit. A `/skill:<name>` prompt adds the profile note to that run's section. A `read` of a profiled `SKILL.md` gets the note appended to the tool result. |
| Commands | `/relay off`, `/relay auto`, `/relay always`, `/relay status`. The choice is stored in the session and restored on resume. The footer shows the mode and the worker. |
| Dispatch log | While the mode is not `off`, each `subagents:ended` event appends one JSON line to `<agent dir>/relay/dispatch.jsonl`: time, session, duration, and the child's name, role, model, turns, cost, and exit code. The session comes from `session_start`, or from `ctx` of a `subagents:roles` event ahead of it, as when a resume ends an interrupted pass. |
| Activation | The section is present when the mode is `auto` or `always`, `Agent` is registered, and the session model matches `orchestrators`. In a child process (`PI_SUBAGENT_CHILD=1`) the extension registers nothing. |

### Configuration

`<agent dir>/relay.json`, overridden field by field by `.pi/relay.json` in a
trusted project. An open session reads a config file, and the `policyPath`
template, each time it uses one, so it follows an edit that keeps the file's
modification time.

A project's file is held to more, since pi trusts a project without a question
when `relay.json` is all that it brings:

- It is opened once. The open file is compared with the one that stands inside
  the project, and the text comes from the open file.
- Without the user's own word for the project, each value that enters the prompt
  is a plain name, and `policyPath` is refused. The word is a saved decision in
  `trust.json`, or a yes to a project that has resources pi asks about.
- `briefDir` is a folder inside the project, or a new one below such a folder.
- A file that stands there and fails a rule, or fails to open, parse, or
  validate, counts as `{ "mode": "off" }`. A project whose `.pi` is a regular
  file has no such file.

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
- `before_agent_start` reads the config files, and the policy template when
  the policy is active. Successive reads of the same user file reuse the parsed
  config. Every other handler returns after a name comparison for events it
  does not handle.
- The packaged policy section stays under 1,800 characters. A test enforces it.
- `npm run bench` reports load time, handler time, and section size.

## Tests

`npm test` runs `node --test` over:

- `tests/relay.test.mjs`: the extension against a fake `pi`. It covers the
  section text, activation rules, tool activation, modes and their
  persistence, config precedence, validation, reload, the template override,
  skill profiles, the rules for a project's file, the role and the dispatch log
  at `off`, and inertness in a child process.
- `tests/pieces.test.mjs`: `evals/validate.mjs`, which proves every toolkit
  grader.

## Evals

### Runner

`evals/run.mjs` gives one case of a suite to one arm:

- Each run has one root directory under `--work-dir` with a fresh workspace, a
  fresh pi agent directory, and its own temp directory. `--work-dir` must be
  outside the system temp directory.
- CPU use is bounded. At most `--max-slots` agents (default 4) run at once
  across every runner process that shares the work directory. A solo run is
  one agent, and a delegating run is one agent per concurrent child, capped by
  `--max-parallel`. pi and everything it starts run at background priority
  (`taskpolicy -b`), and numeric libraries are held to one thread.
- pi runs under a macOS `sandbox-exec` profile:
  - File writes are confined to the run's root.
  - Reading file contents is denied under the users' home directories except
    the run's root, the shared dependencies of the fixture, and the runtimes
    pi needs. This covers this repository, the output directory, the fixture,
    other runs' roots, and any other copy of the code on the machine.
  - Network connections are allowed to this machine only. The runner's
    loopback server forwards HTTPS to the hosts named with `--egress-allow`
    and hands out the credentials of `--aws-profile`. A refused host is
    recorded on the run.
  - Signals to processes outside the sandbox are denied.
  - Shell commands a model runs inherit the profile.
- Grading runs model-written code under the same write and network limits.
- A run with no event from pi and no write to a child session file for
  `--stall-min` minutes is stopped. A run whose last model request failed is
  recorded with status `error` and runs again on the next invocation.
- Discovered extensions, skills, and prompt templates are off. Delegating arms
  load subagents, and arms with `delivery: "extension"` load a copy of
  `extensions/relay`.
- Every arm gets the same prompt and the same environment note about the
  tool-call limit listed under platform facts. `--thinking` sets the
  orchestrator's level and `--worker-thinking` the workers'.
- The runner records the event stream, child session files, cost (parent plus
  children), wall time, the run's diff, and the files the suite keeps.
- A root is removed after its result row is written. A run the runner did not
  finish keeps its root.

### Arms

An arm names an orchestrator model, an optional worker model, a policy
directory under `evals/policy/`, and how the policy reaches the model.
`evals/arms.example.json` shows the shape; `evals/arms.json` is local.
`--arms name@variant` runs an arm with another policy directory.

### Suites

**toolkit** (`evals/pieces/`): eight small specified modules written for this
repository, each with hidden checks, seeded defects, and generated mutants.
`build` and `repair` are regression controls that current models complete at
or near the maximum. `tests` measures how much test code a run writes per
module, alone and in a bundle of eight.

**backlog** (`evals/backlog/`): real bugs from public repositories.
`evals/backlog/build.mjs` mines fix commits that changed one unit's source
file and its test file, and keeps a fix when:

- its reverse still applies at the pinned commit;
- the unit's tests pass at the pinned commit;
- at least one of them fails with the reverse applied;
- the fix closed an issue.

A workspace is the pinned tree with the bundle's bugs brought back, the units'
test files withheld, and release notes removed. A piece is resolved when its
withheld test file passes in full.

| Mode | The run receives | It measures |
|---|---|---|
| `fix` | The issue text of each bug | Fixing reported bugs |
| `brief` | Each issue's title and the affected file | Fixing bugs from terse reports |
| `audit` | The affected file names only | Finding each bug by reading the code |
| `tests` | The fixed source with the units' test files withheld | Writing test files; a file scores when it passes on the fixed source and fails with the unit's bug brought back |

Pieces are split into train, val, and test, and bundles are formed inside a
split. One repository is held out in the test split. Repositories:
`evals/backlog/repos/`.

### Metrics

- Resolved pieces, and the fraction of fail-to-pass tests fixed.
- The change in a piece's score from a run that holds it alone to a bundle.
- Cost and wall time per run.
- Delegation decisions: which bundles were delegated.
- Flagged runs: a shell command that fetched code.

### Hillclimb

Variants are policy directories. A round runs the candidate on the train
bundles, compares it with the current best on the same cases, and keeps it
when the gain exceeds run-to-run noise. A kept variant is checked on the val
split. The test split runs once, for the final comparison. `v0` and `v1` name
the tool of pi-subagents. The packaged `policy.md` and `focus.md` are `v2`: `v0`
written for the `Agent` tool. `v2` is packaged ahead of its round, since `Agent`
is the tool that subagents registers, and its round is still to run.

## Platform facts this design relies on

Checked against pi 1.12.0 and subagents 0.1.0:

- `systemPromptOptions.sections` is a map of tag name to text, and a changed
  section is sent as a patch.
- `tool_result` handlers can replace a tool result's content.
- `pi.events` runs a listener before `emit` returns, so a directory added to
  `subagents:roles` is there when the emitter reads it.
- `roles.<name>.model` in `subagents.json` takes precedence over role
  frontmatter, and a model named in a call takes precedence over both.
- Children run with `PI_SUBAGENT_CHILD=1`.
- A parent without a session file keeps child sessions in
  `<temp dir>/subagents-<pid>/`.
- On the Bedrock Converse API, a tool call's arguments arrive when they are
  complete. A response that stays silent for five minutes while the model
  writes a large argument ends with `Bedrock stream ended without a stop
  reason`, and each retry repeats it. Tool calls with arguments under about
  6,000 words finish.
