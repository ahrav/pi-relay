#!/usr/bin/env node
// Exports runner results into the flow-directory layout that Claude Code's
// `/claude-api` hillclimb loop and its report builder read, so a hillclimb
// over policy variants can be viewed and continued there.
//
//   node evals/export-flow.mjs --flow <dir> --variant baseline --arm ext-opus <run-dir>...
//   node evals/export-flow.mjs --flow <dir> --variant v1 --arm ext-opus@v1 --change "what changed and why" <run-dir>...
//
// One row is written per piece and repetition. A piece's id is
// <repository>/<piece>, and its split comes from the run row. Cost and wall
// time of a bundle run are divided evenly over its pieces.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = { runs: [] };
for (let i = 2; i < process.argv.length; i++) {
	const flag = process.argv[i];
	if (flag === "--flow") args.flow = resolve(process.argv[++i]);
	else if (flag === "--variant") args.variant = process.argv[++i];
	else if (flag === "--arm") args.arm = process.argv[++i];
	else if (flag === "--change") args.change = process.argv[++i];
	else if (flag === "--bundles-only") args.bundlesOnly = true;
	else args.runs.push(resolve(flag));
}
if (!args.flow || !args.variant || !args.arm || args.runs.length === 0) {
	console.error("usage: export-flow.mjs --flow <dir> --variant <baseline|vN> --arm <arm> [--change <text>] [--bundles-only] <run-dir>...");
	process.exit(2);
}

const rows = [];
for (const dir of args.runs) {
	const file = join(dir, args.arm, "results.jsonl");
	if (!existsSync(file)) continue;
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (!line) continue;
		const run = JSON.parse(line);
		if (run.status !== "ok" || (args.bundlesOnly && run.n === 1)) continue;
		const repository = run.suite.split(":")[1] ?? run.suite;
		for (const piece of run.pieces) {
			rows.push({
				prompt_id: `${repository}/${piece.piece}`,
				rep: run.rep - 1,
				prompt: `${run.mode} ${repository} ${piece.piece}, in case ${run.case} of ${run.n}`,
				tags: [repository, run.mode, run.split ?? "unsplit", `n${run.n}`],
				grade: { resolved: piece.resolved ? 1 : 0, fail_to_pass: piece.score ?? 0 },
				model: run.orchestrator,
				latency_s: Math.round(run.wallSeconds / run.n),
				cost_usd: run.cost / run.n,
				meta: { case: run.case, split: run.split, worker: run.worker, policy: run.policy, delegated: run.delegated, regressions: piece.regressions, flags: run.flags.length, refused_hosts: run.refusedHosts ?? [] },
			});
		}
	}
}
if (rows.length === 0) {
	console.error(`no finished rows for arm ${args.arm}`);
	process.exit(1);
}

const variantDir = join(args.flow, args.variant);
mkdirSync(variantDir, { recursive: true });
writeFileSync(join(variantDir, "results.jsonl"), rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
writeFileSync(
	join(variantDir, "summary.json"),
	`${JSON.stringify({ variant: args.variant, arm: args.arm, rows: rows.length, resolved: mean(rows.map((row) => row.grade.resolved)), fail_to_pass: mean(rows.map((row) => row.grade.fail_to_pass)), cost_usd_per_piece: mean(rows.map((row) => row.cost_usd)) }, null, 2)}\n`,
);
if (args.change) writeFileSync(join(variantDir, "change.md"), `${args.change}\n`);

// The split is fixed by the baseline export and kept by later ones.
const stateFile = join(args.flow, "_state.json");
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
if (args.variant === "baseline" || !state.train_ids) {
	const ids = (split) => [...new Set(rows.filter((row) => row.meta.split === split).map((row) => row.prompt_id))].sort();
	Object.assign(state, { train_ids: ids("train"), val_ids: ids("val"), test_ids: ids("test") });
}
const rounds = readdirSync(args.flow).filter((name) => /^v\d+$/.test(name)).map((name) => Number(name.slice(1)));
Object.assign(state, {
	current_round: Math.max(0, ...rounds),
	goal: state.goal ?? { target: "resolved", direction: "higher", hold: ["cost_usd"] },
	metrics: [
		{ id: "resolved", kind: "binary", label: "Resolved" },
		{ id: "fail_to_pass", kind: "float", label: "Fail-to-pass tests fixed", better: "higher" },
	],
	perf_fields: [
		{ id: "cost_usd", label: "Cost per piece", unit: "$" },
		{ id: "latency_s", label: "Time per piece", unit: "s" },
	],
});
writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
console.log(`${args.variant}: ${rows.length} rows, resolved ${mean(rows.map((row) => row.grade.resolved)).toFixed(3)}`);
