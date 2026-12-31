# The evals of pi-relay

This branch keeps the evals beside a current copy of the extension. `main` is
merged into it, and it is not merged back.

## Run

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

## Runner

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

## Arms

An arm names an orchestrator model, an optional worker model, a policy
directory under `evals/policy/`, and how the policy reaches the model.
`evals/arms.example.json` shows the shape; `evals/arms.json` is local.
`--arms name@variant` runs an arm with another policy directory.

## Suites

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

## Metrics

- Resolved pieces, and the fraction of fail-to-pass tests fixed.
- The change in a piece's score from a run that holds it alone to a bundle.
- Cost and wall time per run.
- Delegation decisions: which bundles were delegated.
- Flagged runs: a shell command that fetched code.

## Hillclimb

Variants are policy directories. A round runs the candidate on the train
bundles, compares it with the current best on the same cases, and keeps it
when the gain exceeds run-to-run noise. A kept variant is checked on the val
split. The test split runs once, for the final comparison. `v0` and `v1` name
the tool of pi-subagents. The packaged `policy.md` and `focus.md` are `v2`: `v0`
written for the `Agent` tool. `v2` is packaged ahead of its round, since `Agent`
is the tool that subagents registers, and its round is still to run.
