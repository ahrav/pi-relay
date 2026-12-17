#!/usr/bin/env node
// Summarizes one or more run directories written by run.mjs.
//
//   node evals/report.mjs <out-dir> [<out-dir>...] [--mode tests]
//
// Tables:
//   1. arm x mode x bundle size: runs, mean primary score, worst piece, cost, wall time
//   2. per piece: mean primary score and effort for each arm and bundle size
//   3. paired change per piece from a bundle of one to a bundle of eight, per arm

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dirs = [];
let onlyMode;
for (let i = 2; i < process.argv.length; i++) {
	if (process.argv[i] === "--mode") onlyMode = process.argv[++i];
	else dirs.push(resolve(process.argv[i]));
}

const rows = [];
const unfinished = [];
for (const dir of dirs) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const file = join(dir, entry.name, "results.jsonl");
		if (!entry.isDirectory() || !existsSync(file)) continue;
		for (const line of readFileSync(file, "utf8").split("\n")) {
			if (!line) continue;
			const row = JSON.parse(line);
			if (onlyMode && row.mode !== onlyMode) continue;
			// A run that pi did not finish is listed and left out of every mean.
			if (row.status === "ok") rows.push(row);
			else unfinished.push(row);
		}
	}
}
if (rows.length === 0) {
	console.log("no results");
	process.exit(1);
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : Number.NaN);
const fmt = (value, digits = 3) => (Number.isFinite(value) ? value.toFixed(digits) : "-");
const groupBy = (items, key) => {
	const groups = new Map();
	for (const item of items) {
		const k = key(item);
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(item);
	}
	return groups;
};
const table = (header, lines) => {
	const widths = header.map((h, i) => Math.max(h.length, ...lines.map((line) => String(line[i]).length)));
	const render = (cells) => cells.map((cell, i) => String(cell).padEnd(widths[i])).join("  ");
	console.log(render(header));
	console.log(widths.map((w) => "-".repeat(w)).join("  "));
	for (const line of lines) console.log(render(line));
	console.log();
};
const effort = (piece) => (piece.mode === "tests" ? piece.tests : undefined);

console.log(`${rows.length} finished runs from ${dirs.length} director${dirs.length === 1 ? "y" : "ies"}\n`);
if (unfinished.length) {
	console.log(`Unfinished runs, excluded from the tables: ${unfinished.map((row) => `${row.arm} ${row.case} ${row.mode} (${row.status}, $${row.cost.toFixed(2)})`).join("; ")}\n`);
}

// 1. Arm summary.
console.log("## Runs by arm, mode, and bundle size\n");
table(
	["arm", "mode", "n", "runs", "ok", "primary", "score", "worst", "tests/piece", "cost $", "wall s", "children", "turns"],
	[...groupBy(rows, (row) => `${row.arm}|${row.mode}|${row.n}`)]
		.sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
		.map(([key, group]) => {
			const [arm, mode, n] = key.split("|");
			const pieces = group.flatMap((row) => row.pieces);
			return [
				arm,
				mode,
				n,
				group.length,
				group.filter((row) => row.status === "ok").length,
				fmt(mean(pieces.map((piece) => piece.primary))),
				fmt(mean(pieces.map((piece) => piece.score))),
				fmt(Math.min(...pieces.map((piece) => piece.primary))),
				fmt(mean(pieces.map(effort).filter((value) => value !== undefined)), 1),
				fmt(mean(group.map((row) => row.cost)), 2),
				fmt(mean(group.map((row) => row.wallSeconds)), 0),
				fmt(mean(group.map((row) => (row.childSessions ?? row.children).length)), 1),
				fmt(mean(group.map((row) => row.turns)), 1),
			];
		}),
);

// 2. Per-piece detail.
const pieceRows = rows.flatMap((row) => row.pieces.map((piece) => ({ ...piece, arm: row.arm, n: row.n, mode: row.mode, case: row.case })));
for (const [mode, modeRows] of groupBy(pieceRows, (piece) => piece.mode)) {
	const columns = [...new Set(modeRows.map((piece) => `${piece.arm} n=${piece.n}`))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
	console.log(`## ${mode}: primary score per piece (mean over runs${mode === "tests" ? "; tests written in brackets" : ""})\n`);
	const lines = [...groupBy(modeRows, (piece) => piece.piece)].sort().map(([piece, group]) => [
		piece,
		...columns.map((column) => {
			const cell = group.filter((p) => `${p.arm} n=${p.n}` === column);
			if (cell.length === 0) return "-";
			const tests = mode === "tests" ? ` [${fmt(mean(cell.map((p) => p.tests)), 0)}]` : "";
			return `${fmt(mean(cell.map((p) => p.primary)))}${tests}`;
		}),
	]);
	lines.push([
		"MEAN",
		...columns.map((column) => {
			const cell = modeRows.filter((p) => `${p.arm} n=${p.n}` === column);
			const tests = mode === "tests" ? ` [${fmt(mean(cell.map((p) => p.tests)), 0)}]` : "";
			return `${fmt(mean(cell.map((p) => p.primary)))}${tests}`;
		}),
	]);
	table(["piece", ...columns], lines);
}

// 3. Paired change from a bundle of one to a bundle of eight.
console.log("## Change per piece from n=1 (same orchestrator model, no delegation) to n=8\n");
const lines = [];
for (const [mode, modeRows] of groupBy(pieceRows, (piece) => piece.mode)) {
	const orchestrators = groupBy(rows.filter((row) => row.mode === mode), (row) => row.orchestrator);
	for (const [orchestrator, group] of orchestrators) {
		const soloArm = group.find((row) => !row.worker && row.n === 1)?.arm;
		if (!soloArm) continue;
		const single = groupBy(modeRows.filter((p) => p.arm === soloArm && p.n === 1), (p) => p.piece);
		for (const arm of new Set(group.filter((row) => row.n === 8).map((row) => row.arm))) {
			const bundled = groupBy(modeRows.filter((p) => p.arm === arm && p.n === 8), (p) => p.piece);
			const pieces = [...bundled.keys()].filter((piece) => single.has(piece));
			if (pieces.length === 0) continue;
			const delta = (metric) => mean(pieces.map((piece) => mean(bundled.get(piece).map(metric)) - mean(single.get(piece).map(metric))));
			const ratio = (metric) => mean(pieces.map((piece) => mean(bundled.get(piece).map(metric)) / mean(single.get(piece).map(metric))));
			lines.push([
				mode,
				`${soloArm} n=1`,
				`${arm} n=8`,
				pieces.length,
				fmt(delta((p) => p.primary)),
				fmt(delta((p) => p.score)),
				mode === "tests" ? fmt(ratio((p) => p.tests), 2) : "-",
				mode === "tests" ? fmt(ratio((p) => p.asserts), 2) : "-",
				orchestrator.split("/").pop(),
			]);
		}
	}
}
table(["mode", "baseline", "compared", "pieces", "Δ primary", "Δ score", "tests ratio", "asserts ratio", "orchestrator"], lines);
