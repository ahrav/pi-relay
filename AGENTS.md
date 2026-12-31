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
