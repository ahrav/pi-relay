#!/usr/bin/env node
// Validates every piece before it is used to grade a model:
//   - the reference passes every hidden check and the visible example test
//   - the stub passes at most a fifth of the hidden checks
//   - each bug applies to exactly one place, fails at least one hidden check that
//     no other bug fails, and leaves the visible example test passing
//   - the repair starting file (every bug applied) fails every bug's unique checks
//
//   node evals/validate.mjs [piece...]

import { readFileSync } from "node:fs";
import { applyBugs, bugSignatures, exampleTestPasses, listPieces, loadBugs, pieceFile, runChecksOnSource, startingSource } from "./lib/pieces.mjs";

const pieces = process.argv.length > 2 ? process.argv.slice(2) : listPieces();
let failures = 0;
const fail = (piece, message) => {
	failures++;
	console.log(`  FAIL ${piece}: ${message}`);
};

for (const piece of pieces) {
	const reference = readFileSync(pieceFile(piece, "reference.mjs"), "utf8");
	const referenceRun = await runChecksOnSource(piece, reference);
	const bugs = await loadBugs(piece);
	console.log(`${piece}: ${referenceRun.total} checks, ${bugs.length} bugs`);

	if (referenceRun.fatal) fail(piece, `reference: ${referenceRun.fatal}`);
	const referenceFailed = referenceRun.ids.filter((id) => !referenceRun.results.get(id));
	if (referenceFailed.length) fail(piece, `reference fails ${referenceFailed.join(", ")}`);
	if (new Set(referenceRun.ids).size !== referenceRun.ids.length) fail(piece, "duplicate check ids");
	if (!exampleTestPasses(piece, reference)) fail(piece, "reference fails the example test");

	const stubRun = await runChecksOnSource(piece, await startingSource(piece, "build"));
	if (stubRun.passed / Math.max(stubRun.total, 1) > 0.2) fail(piece, `stub passes ${stubRun.passed}/${stubRun.total}`);

	let signatures = [];
	try {
		signatures = await bugSignatures(piece);
	} catch (error) {
		fail(piece, error.message);
	}
	for (const bug of signatures) {
		console.log(`  ${bug.id} (${bug.rule}): fails ${bug.signature.length}, unique ${bug.unique.length}`);
		if (bug.unique.length === 0) fail(piece, `bug ${bug.id} has no unique failing check (fails: ${bug.signature.join(", ") || "none"})`);
	}
	for (const bug of bugs) {
		if (!exampleTestPasses(piece, applyBugs(reference, [bug]))) fail(piece, `bug ${bug.id} fails the example test`);
	}

	const repairRun = await runChecksOnSource(piece, await startingSource(piece, "repair"));
	if (repairRun.fatal) fail(piece, `repair starting file: ${repairRun.fatal}`);
	for (const bug of signatures) {
		const stillFailing = bug.unique.filter((id) => !repairRun.results.get(id));
		if (stillFailing.length !== bug.unique.length) fail(piece, `bug ${bug.id}: another bug masks ${bug.unique.length - stillFailing.length} of its unique checks`);
	}
	console.log(`  repair starting file passes ${repairRun.passed}/${repairRun.total}`);
}

console.log(failures ? `\n${failures} failure(s)` : "\nall pieces valid");
process.exit(failures ? 1 : 0);
