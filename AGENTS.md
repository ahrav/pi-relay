# AGENTS.md

pi-relay is a pi extension that adds a delegation policy to the system prompt
of sessions on an orchestrator model. `docs/spec.md` is the design.

| Path | Role |
|---|---|
| `extensions/relay/index.ts` | Handlers, `/relay`, status, dispatch log |
| `extensions/relay/config.ts` | `relay.json` loading, validation, model patterns |
| `extensions/relay/policy.ts`, `policy.md` | Policy template and rendering |
| `agents/focus.md` | The role the subagents package runs for one piece |
| `tests/` | Extension tests with a fake `pi`; eval grader validation |
| `scripts/bench.mjs` | Load time, handler time, policy size |
| `evals/run.mjs`, `evals/report.mjs` | Eval runner and summary |
| `evals/suites/` | Suite definitions: `toolkit`, `backlog` |
| `evals/pieces/`, `evals/validate.mjs`, `evals/gen-mutants.mjs` | Toolkit modules and their graders |
| `evals/backlog/` | Builder and repository configs for real-bug fixtures |
| `evals/policy/<variant>/` | Policy variants: `policy.md` and `focus.md` |

- Node runs the TypeScript sources with type stripping. Use only erasable
  syntax: no parameter properties, enums, or namespaces.
- After code changes, run `npm test` and `npm run typecheck`. After a change to
  a handler, run `npm run bench`.
- Never stash or discard working changes. Preserve concurrent user edits.
- The extension makes no model call and registers nothing in a
  child process. While the mode is `off` it leaves the prompt, the tools, the
  roles, the footer and the disk as they are. Tests cover the last two.
- `extensions/relay/policy.md` and `agents/focus.md` change only through an
  eval: run the candidate as a policy variant on the train bundles, check it
  on val, and copy the kept variant into the package.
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
