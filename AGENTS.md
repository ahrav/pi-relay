# AGENTS.md

pi-relay is a pi extension that adds a delegation policy to the system prompt
of sessions on an orchestrator model. `docs/spec.md` is the design.

| Path | Role |
|---|---|
| `extensions/relay/index.ts` | Handlers, `/relay`, status, dispatch log |
| `extensions/relay/config.ts` | `relay.json` loading, validation, model patterns |
| `extensions/relay/policy.ts`, `policy.md` | Policy template and rendering |
| `agents/focus.md` | The role the subagents package runs for one piece |
| `tests/` | Extension tests with a fake `pi`, and those of a reload in a session of real pi |
| `scripts/bench.mjs` | Load time, handler time, policy size |
| `evals/policy/v2/` | The policy variant that is packaged, at the path that hosts name in `policyPath` |

The evals lie on the branch `evals`, with rules of their own at the end of its
AGENTS.md: `git worktree add ../pi-relay-evals origin/evals`. Merge `main` into
it to measure a change.

- Node runs the TypeScript sources with type stripping. Use only erasable
  syntax: no parameter properties, enums, or namespaces.
- After code changes, run `npm test` and `npm run typecheck`. After a change to
  a handler, run `npm run bench`.
- Never stash or discard working changes. Preserve concurrent user edits.
- The extension makes no model call and registers nothing in a
  child process. Where nothing turned the policy on in a session, it leaves the
  prompt, the tools, the roles and the footer as they are and writes no record
  in the dispatch log. Tests cover each of these.
- `extensions/relay/policy.md` and `agents/focus.md` change only through an
  eval on the branch `evals`: run the candidate as a policy variant on the train
  bundles, check it on val, and copy the kept variant into the package and into
  `evals/policy/v2/`.

## The evals on this branch

`evals/README.md` says how the runner, the arms and the suites work.

| Path | Role |
|---|---|
| `evals/run.mjs`, `evals/report.mjs` | Eval runner and summary |
| `evals/suites/` | Suite definitions: `toolkit`, `backlog` |
| `evals/pieces/`, `evals/validate.mjs`, `evals/gen-mutants.mjs` | Toolkit modules and their graders |
| `evals/backlog/` | Builder and repository configs for real-bug fixtures |
| `evals/policy/<variant>/` | Policy variants: `policy.md` and `focus.md` |
| `tests/pieces.test.mjs` | Validation of the graders |

- `evals/run.mjs` calls real models. Use the `smoke-*` arms to check plumbing.
- Agents in a run execute test suites and scripts, which is where an eval's CPU
  time goes. Keep `--max-slots` at its default unless the machine's owner asks
  for more, and keep the background priority on.
- Every model run goes through the write sandbox, with its files under
  `--work-dir` and its `TMPDIR` inside its own root. Keep `--work-dir` and
  `--out` outside the system temp directory and outside this repository.
- Hidden checks, references, reverse patches, and withheld tests stay out of
  every workspace a model can read.
- Model ids live in `evals/arms.json`, which is local. `evals/arms.example.json`
  is the committed shape.
- Keep run output and measurements outside this repository.
- After a change to a toolkit piece, run `npm run eval:validate`. After a
  change to a reference implementation, run `node evals/gen-mutants.mjs <piece>`.
