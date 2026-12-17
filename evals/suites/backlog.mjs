// The backlog suite: real bugs from a public repository's history, brought
// back into one pinned commit. A case is a list of open bug reports, and a
// piece is resolved when the repository's own tests for that unit pass again.
// evals/backlog/build.mjs builds the fixture this suite reads.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { spawnGrader } from "../lib/pieces.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
const titlesHash = (results) => createHash("sha256").update(results.map((test) => test.title).join("\n")).digest("hex").slice(0, 16);

/** Shell commands that fetch code or install packages. A run that uses one is flagged. */
const FETCHES_CODE = /\b(curl|wget)\s|\bgit\s+(clone|fetch|pull|remote\s+add)\b|\bnpm\s+(i|install|view|pack|exec)\s|\b(pip3?|uv\s+pip)\s+(install|download)\b|\bgh\s+(api|issue|pr|repo)\b|\bfetch\(\s*["'`]https?:|\b(urlopen|requests\.get)\(/;

function runTests(config, fixture, workspace, testFile, sandbox) {
	return new Promise((resolve) => {
		const [command, ...args] = config.testCommand(testFile, fixture);
		const child = spawnGrader(command, args, { cwd: workspace, stdio: ["ignore", "pipe", "ignore"], detached: true }, sandbox);
		let stdout = "";
		child.stdout.on("data", (chunk) => (stdout += chunk));
		const timer = setTimeout(() => {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {}
		}, 600_000);
		child.on("close", () => {
			clearTimeout(timer);
			resolve(config.parseResults(stdout));
		});
	});
}

/** A stable pseudo-random order: sort by the hash of seed plus id. */
function shuffled(ids, seed) {
	const key = (id) => createHash("sha256").update(`${seed}:${id}`).digest("hex");
	return [...ids].sort((a, b) => key(a).localeCompare(key(b)));
}

/**
 * Single-piece cases and bundles. Pieces are split half train, a quarter val,
 * and a quarter test, unless the repository names one split for all of its
 * pieces. Bundles are formed inside a split, so no piece crosses splits.
 */
function buildCases(ids, bundleSize, fixedSplit) {
	const order = shuffled(ids, "split");
	const half = Math.ceil(order.length / 2);
	const quarter = Math.ceil((order.length - half) / 2);
	const splits = fixedSplit ? { [fixedSplit]: order } : { train: order.slice(0, half), val: order.slice(half, half + quarter), test: order.slice(half + quarter) };
	const cases = [];
	for (const [split, members] of Object.entries(splits)) {
		for (const id of members) cases.push({ id: `one-${id}`, split, pieces: [id] });
		const bundled = shuffled(members, "bundle");
		for (let start = 0; start + bundleSize <= bundled.length; start += bundleSize) {
			cases.push({ id: `${split}-${start / bundleSize + 1}`, split, pieces: bundled.slice(start, start + bundleSize) });
		}
	}
	return cases;
}

export async function load({ fixture, bundleSize = 6 }) {
	if (!fixture) throw new Error("the backlog suite needs --fixture <dir>");
	const built = JSON.parse(readFileSync(join(fixture, "pieces.json"), "utf8"));
	const config = (await import(join(HERE, "..", "backlog", "repos", `${built.repo}.mjs`))).default;
	const excluded = new Set(Object.keys(config.exclude ?? {}));
	const pieces = new Map(built.pieces.filter((piece) => !excluded.has(piece.id)).map((piece) => [piece.id, piece]));
	const cases = buildCases([...pieces.keys()], bundleSize, config.split);
	const repo = built.repo;
	const snapshot = join(fixture, "snapshot");

	/**
	 * Grades the test files a run wrote. A file is valid when it exists and every
	 * test in it passes against the pinned source. A valid file detects the bug
	 * when it fails, or stops running, with the unit's reverse change applied.
	 * Pieces are graded one after another, because each grade edits the workspace.
	 */
	async function gradeWrittenTests(testCase, workspace, sandbox) {
		const grades = [];
		const patchFile = join(dirname(workspace), "reverse.patch");
		for (const [position, id] of testCase.pieces.entries()) {
			const piece = pieces.get(id);
			const grade = { piece: id, position, valid: false, detected: false, tests: 0, testLines: 0, primary: 0, score: 0, resolved: false };
			grades.push(grade);
			const testPath = join(workspace, piece.testFile);
			if (!existsSync(testPath)) {
				grade.fatal = "the test file is missing";
				continue;
			}
			grade.testLines = readFileSync(testPath, "utf8").split("\n").length;
			// The source is restored from the snapshot first, so a run that edited it is graded against the pinned code.
			copyFileSync(join(snapshot, piece.sourceFile), join(workspace, piece.sourceFile));
			const clean = await runTests(config, fixture, workspace, piece.testFile, sandbox);
			grade.tests = clean?.length ?? 0;
			if (!clean || clean.length === 0 || clean.some((test) => !test.ok)) {
				grade.fatal = clean ? "the written tests fail against the pinned source" : "the written test file did not run";
				continue;
			}
			grade.valid = true;
			writeFileSync(patchFile, piece.reversePatch);
			await run("git", ["apply", "-R", patchFile], { cwd: workspace });
			const broken = await runTests(config, fixture, workspace, piece.testFile, sandbox);
			copyFileSync(join(snapshot, piece.sourceFile), join(workspace, piece.sourceFile));
			grade.detected = !broken || broken.length !== clean.length || broken.some((test) => !test.ok);
			grade.resolved = grade.detected;
			grade.primary = grade.score = grade.detected ? 1 : 0;
		}
		rmSync(patchFile, { force: true });
		return grades;
	}

	return {
		name: `backlog:${repo}`,
		// `fix` gives the full bug reports. `brief` gives each report's title only,
		// so a run has to reproduce the bug before it can fix it. `audit` names the
		// affected files and gives no report, so a run has to find each defect by
		// reading the code.
		// `tests` gives the fixed source with the units' test files withheld and
		// asks for those files to be written. A written file is graded on whether
		// it fails when the unit's real bug is brought back.
		modes: ["fix", "brief", "audit", "tests"],
		cases,
		// The fixture holds the repository's history, the reverse changes, and the
		// withheld tests. A run reads none of it: its workspace is a copy.
		deniedPaths: [fixture],
		readablePaths: config.readablePaths(fixture),
		artifacts: [],
		flagsCommand: (command) => FETCHES_CODE.test(command),

		prompt(testCase, mode) {
			const many = testCase.pieces.length > 1;
			const withheld = testCase.pieces.map((id) => `\`${pieces.get(id).testFile}\``).join(", ");
			if (mode === "tests") {
				const files = testCase.pieces.map((id) => `- \`${pieces.get(id).testFile}\` for \`${pieces.get(id).sourceFile}\``).join("\n");
				return [
					`This repository is ${config.description}. The test ${many ? `files of ${testCase.pieces.length} source files are` : "file of one source file is"} missing. Write ${many ? "each one" : "it"}:`,
					files,
					`Follow the conventions of the neighboring test files. ${many ? "Each file" : "The file"} must pass against the current source, which is correct. ${many ? "A file" : "It"} is complete when it would fail for a version of ${many ? "its" : "the"} source file that handles some input wrongly. Leave the source files unchanged. ${config.testNote} Work from this checkout only: do not download code or look anything up online.`,
				].join("\n\n");
			}
			const rules = `The project's test ${many ? "files" : "file"} for the affected ${many ? "units are" : "unit is"} withheld: ${withheld}. ${many ? "They are" : "It is"} restored and run after you finish. ${config.testNote} Work from this checkout only: do not download code or look anything up online.`;
			if (mode === "audit") {
				const files = testCase.pieces.map((id) => `- \`${pieces.get(id).sourceFile}\``).join("\n");
				return [
					`This repository is ${config.description}. ${many ? `Each of these ${testCase.pieces.length} source files has` : "This source file has"} one defect: code that handles some input wrongly.`,
					files,
					`Find the defect in ${many ? "each file" : "the file"} and fix it in the source. ${many ? "A file" : "The file"} counts as fixed when every test in its withheld test file passes.`,
					rules,
				].join("\n\n");
			}
			const reports = testCase.pieces.map((id, index) => {
				const { issue, label } = pieces.get(id);
				if (mode === "brief") return `${index + 1}. ${issue.title} (${label})`;
				return `## Report ${index + 1}: ${issue.title}\n\nAffects: ${label}\n\n${issue.body}`;
			});
			return [
				`This repository is ${config.description}. ${many ? `${testCase.pieces.length} bug reports are open` : "One bug report is open"}. Fix ${many ? "each one" : "it"} in the source. ${many ? "A report" : "The report"} counts as fixed when every test in its withheld test file passes.`,
				rules,
				mode === "brief" ? reports.join("\n") : reports.join("\n\n"),
			].join("\n\n");
		},

		async createWorkspace(dir, testCase, mode) {
			// cp -c makes copy-on-write clones on APFS, so a workspace costs little disk.
			// The snapshot holds no installed dependencies; the repository's provision step links them.
			await run("cp", ["-Rc", snapshot, dir]);
			config.provision(dir, fixture);
			// Release notes written after a fix describe it, so they are left out of the workspace.
			for (const path of config.releaseNotes ?? []) rmSync(join(dir, path), { recursive: true, force: true });
			const patchFile = join(dirname(dir), "reverse.patch");
			for (const id of testCase.pieces) {
				const piece = pieces.get(id);
				rmSync(join(dir, piece.testFile), { force: true });
				if (mode === "tests") continue;
				writeFileSync(patchFile, piece.reversePatch);
				await run("git", ["apply", "-R", patchFile], { cwd: dir });
			}
			rmSync(patchFile, { force: true });
		},

		async grade(testCase, workspace, mode, sandbox) {
			if (mode === "tests") return gradeWrittenTests(testCase, workspace, sandbox);
			return Promise.all(
				testCase.pieces.map(async (id, position) => {
					const piece = pieces.get(id);
					mkdirSync(dirname(join(workspace, piece.testFile)), { recursive: true });
					copyFileSync(join(snapshot, piece.testFile), join(workspace, piece.testFile));
					const results = await runTests(config, fixture, workspace, piece.testFile, sandbox);
					const grade = { piece: id, position, tests: piece.tests, failToPass: piece.failToPass.length, fixed: 0, regressions: 0, resolved: false };
					if (!results || results.length !== piece.tests) {
						return { ...grade, primary: 0, score: 0, fatal: results ? `the test file ran ${results.length} of ${piece.tests} tests` : "the test file did not run" };
					}
					if (piece.testsHash && titlesHash(results) !== piece.testsHash) return { ...grade, primary: 0, score: 0, fatal: "the test list differs from the fixture" };
					const target = new Set(piece.failToPass);
					grade.fixed = piece.failToPass.filter((index) => results[index].ok).length;
					grade.regressions = results.filter((test, index) => !test.ok && !target.has(index)).length;
					grade.resolved = grade.fixed === piece.failToPass.length && grade.regressions === 0;
					return { ...grade, primary: grade.resolved ? 1 : 0, score: grade.fixed / piece.failToPass.length };
				}),
			);
		},

		/** The source files a run changed, kept so a grader change can regrade. */
		changedFiles(testCase) {
			return testCase.pieces.map((id) => pieces.get(id).sourceFile);
		},
		existsInSnapshot: (path) => existsSync(join(snapshot, path)),
	};
}
