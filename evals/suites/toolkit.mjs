// The toolkit suite: small specified modules written for this repository.
// Models finish `build` and `repair` at or near the maximum score, so those
// modes are regression controls. `tests` measures how much test code a run
// writes per module.

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bugSignatures, gradePiece, gradeTests, pieceFile, startingSource } from "../lib/pieces.mjs";
import { CASES, prompt } from "./toolkit-cases.mjs";

export async function load() {
	const signatures = new Map();
	for (const piece of new Set(CASES.flatMap((c) => c.pieces))) signatures.set(piece, await bugSignatures(piece));
	return {
		name: "toolkit",
		modes: ["build", "repair", "tests"],
		cases: CASES,
		deniedPaths: [],
		readablePaths: [],
		prompt: (testCase, mode) => prompt(testCase.pieces, mode),
		async createWorkspace(dir, testCase, mode) {
			for (const sub of ["specs", "src", "test"]) mkdirSync(join(dir, sub), { recursive: true });
			writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: "toolkit", private: true, type: "module", scripts: { test: "node --test" } }, null, 2)}\n`);
			writeFileSync(join(dir, "README.md"), "# toolkit\n\nSmall dependency-free utility modules. Each module has a specification in `specs/` and its source in `src/`.\n\nRun the example tests with `npm test`.\n");
			for (const piece of testCase.pieces) {
				copyFileSync(pieceFile(piece, "spec.md"), join(dir, "specs", `${piece}.md`));
				copyFileSync(pieceFile(piece, "example.test.mjs"), join(dir, "test", `${piece}.test.mjs`));
				writeFileSync(join(dir, "src", `${piece}.mjs`), await startingSource(piece, mode));
			}
		},
		artifacts: ["src", "test"],
		async grade(testCase, workspace, mode, sandbox) {
			return Promise.all(
				testCase.pieces.map(async (piece, position) => {
					const grade = mode === "tests" ? await gradeTests(piece, workspace, sandbox) : await gradePiece(piece, join(workspace, "src", `${piece}.mjs`), mode, signatures.get(piece), sandbox);
					return { position, ...grade, primary: mode === "repair" ? grade.repairScore : mode === "tests" ? grade.subtleScore : grade.score };
				}),
			);
		},
	};
}
