#!/usr/bin/env node
// Generates the mutants that grade the `tests` mode. A mutant is the reference
// implementation with one line changed. A candidate is kept when the hidden
// checks load it, finish within the time limit, and fail at least one check, so
// every kept mutant breaks a rule of the specification that a test can observe.
// The piece's hand-written bugs are always included and count as subtle.
//
//   node evals/gen-mutants.mjs [piece...]     writes evals/pieces/<piece>/mutants.json

import { readFileSync, writeFileSync } from "node:fs";
import { applyMutant, exampleTestPasses, listPieces, loadBugs, pieceFile, runChecksOnSource } from "./lib/pieces.mjs";

// Every valid candidate is kept. `subtle` marks the mutants that the visible
// example test passes, which are the ones that separate thorough suites.

// Each operator rewrites one occurrence of a pattern inside one line.
const OPERATORS = [
	{ kind: "lte-lt", pattern: /(?<![=<>!-]) <= /g, replace: " < " },
	{ kind: "lt-lte", pattern: /(?<![=<>!-]) < (?!=)/g, replace: " <= " },
	{ kind: "gte-gt", pattern: /(?<![=<>!-]) >= /g, replace: " > " },
	{ kind: "gt-gte", pattern: /(?<![=<>!-]) > (?!=)/g, replace: " >= " },
	{ kind: "eq-neq", pattern: / === /g, replace: " !== " },
	{ kind: "neq-eq", pattern: / !== /g, replace: " === " },
	{ kind: "and-or", pattern: / && /g, replace: " || " },
	{ kind: "or-and", pattern: / \|\| /g, replace: " && " },
	{ kind: "plus-minus", pattern: / \+ 1\b/g, replace: " - 1" },
	{ kind: "minus-plus", pattern: / - 1\b/g, replace: " + 1" },
	{ kind: "true-false", pattern: /\btrue\b/g, replace: "false" },
	{ kind: "false-true", pattern: /\bfalse\b/g, replace: "true" },
	{ kind: "min-max", pattern: /\bMath\.min\b/g, replace: "Math.max" },
	{ kind: "max-min", pattern: /\bMath\.max\b/g, replace: "Math.min" },
	{ kind: "drop-not", pattern: /\(!(?=[A-Za-z(])/g, replace: "(" },
];
const GUARD_LINE = /^\s*if \(.*\) (throw |return |continue;|fail\()/;

function candidates(source) {
	const lines = source.split("\n");
	const out = [];
	lines.forEach((line, index) => {
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
		for (const { kind, pattern, replace } of OPERATORS) {
			for (const match of line.matchAll(pattern)) {
				const mutated = line.slice(0, match.index) + replace + line.slice(match.index + match[0].length);
				out.push({ kind, line: index + 1, original: line, mutated });
			}
		}
		if (GUARD_LINE.test(line)) {
			out.push({ kind: "drop-guard", line: index + 1, original: line, mutated: "" });
		}
	});
	return out;
}

/** Deterministic shuffle, so the selection is stable for a given reference. */
function shuffle(items, seed) {
	let state = seed;
	const random = () => {
		state = (state * 1664525 + 1013904223) % 4294967296;
		return state / 4294967296;
	};
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

async function generate(piece) {
	const reference = readFileSync(pieceFile(piece, "reference.mjs"), "utf8");
	const seeded = (await loadBugs(piece)).map((bug) => ({ id: `bug-${bug.id}`, kind: "seeded", rule: bug.rule, bug: bug.id, subtle: true }));
	const valid = [];
	const all = candidates(reference);
	for (const candidate of all) {
		const started = Date.now();
		const run = await runChecksOnSource(piece, applyMutant(reference, { ...candidate, id: "candidate" }));
		const failed = run.ids.filter((id) => !run.results.get(id)).length;
		if (run.fatal || failed === 0 || Date.now() - started > 3000) continue;
		const source = applyMutant(reference, { ...candidate, id: "candidate" });
		valid.push({ ...candidate, failedChecks: failed, subtle: exampleTestPasses(piece, source) });
	}
	const picked = shuffle(valid, 12345);
	picked.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
	const mutants = [
		...seeded,
		...picked.map(({ kind, line, original, mutated, failedChecks, subtle }, index) => ({
			id: `auto-${String(index + 1).padStart(2, "0")}-${kind}-L${line}`,
			kind,
			line,
			original,
			mutated,
			failedChecks,
			subtle,
		})),
	];
	writeFileSync(pieceFile(piece, "mutants.json"), `${JSON.stringify(mutants, null, 1)}\n`);
	console.log(`${piece}: ${all.length} candidates, ${valid.length} valid, ${valid.filter((mutant) => mutant.subtle).length} subtle, wrote ${mutants.length} mutants`);
}

for (const piece of process.argv.length > 2 ? process.argv.slice(2) : listPieces()) await generate(piece);
