// Piece loading, variant construction, and grading.
//
// A piece directory holds:
//   spec.md           the normative rules the implementation must follow
//   reference.mjs     an implementation that passes every hidden check
//   stub.mjs          the starting file for build mode
//   example.test.mjs  the small visible test file copied into the workspace
//   hidden.mjs        the hidden checks, default export (check, implementation) => void
//   bugs.mjs          default export [{ id, rule, find, replace }], the seeded defects for repair mode

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const LIB_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Directory for the grader's own short-lived files. The runner points it at
 * its work directory with RELAY_EVAL_SCRATCH; the offline tools use the system
 * temp directory.
 */
function scratchRoot() {
	return process.env.RELAY_EVAL_SCRATCH ?? tmpdir();
}

/**
 * Starts a grading process. With `sandbox.profile` the process runs under
 * sandbox-exec, and with `sandbox.tempDir` its TMPDIR is that directory, so
 * code a model wrote runs with the same write limits as the model's own run.
 * With `sandbox.background` it runs at background priority.
 */
export function spawnGrader(command, args, options, sandbox = {}) {
	const env = sandbox.tempDir ? { ...process.env, TMPDIR: `${sandbox.tempDir}/` } : process.env;
	const sandboxed = sandbox.profile ? ["sandbox-exec", "-f", sandbox.profile, command, ...args] : [command, ...args];
	const [program, ...programArgs] = sandbox.background ? ["taskpolicy", "-b", ...sandboxed] : sandboxed;
	return spawn(program, programArgs, { ...options, env });
}
export const PIECES_DIR = join(LIB_DIR, "..", "pieces");
const CHECK_RUNNER = join(LIB_DIR, "check-runner.mjs");
const CHECK_TIMEOUT_MS = 30_000;

export function listPieces() {
	return readdirSync(PIECES_DIR, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
}

export function pieceFile(piece, name) {
	return join(PIECES_DIR, piece, name);
}

export async function loadBugs(piece) {
	return (await import(pathToFileURL(pieceFile(piece, "bugs.mjs")).href)).default;
}

/** Applies the named bugs to the reference source. Each `find` must occur exactly once. */
export function applyBugs(source, bugs) {
	let out = source;
	for (const bug of bugs) {
		const first = out.indexOf(bug.find);
		if (first === -1 || out.indexOf(bug.find, first + 1) !== -1) {
			throw new Error(`bug ${bug.id}: find text must occur exactly once`);
		}
		out = out.slice(0, first) + bug.replace + out.slice(first + bug.find.length);
	}
	return out;
}

/** Applies a one-line mutant to the reference source. */
export function applyMutant(source, mutant) {
	const lines = source.split("\n");
	if (lines[mutant.line - 1] !== mutant.original) throw new Error(`mutant ${mutant.id}: line ${mutant.line} does not match the reference`);
	lines[mutant.line - 1] = mutant.mutated;
	return lines.join("\n");
}

/** The mutants of a piece as { id, kind, source }, built from mutants.json. */
export async function loadMutants(piece) {
	const reference = readFileSync(pieceFile(piece, "reference.mjs"), "utf8");
	const bugs = new Map((await loadBugs(piece)).map((bug) => [bug.id, bug]));
	return JSON.parse(readFileSync(pieceFile(piece, "mutants.json"), "utf8")).map((mutant) => ({
		id: mutant.id,
		kind: mutant.kind,
		subtle: mutant.subtle === true,
		source: mutant.bug ? applyBugs(reference, [bugs.get(mutant.bug)]) : applyMutant(reference, mutant),
	}));
}

/** Source text of the file a mode starts from: the stub (build), the reference (tests), or the reference with every bug (repair). */
export async function startingSource(piece, mode) {
	if (mode === "build") return readFileSync(pieceFile(piece, "stub.mjs"), "utf8");
	if (mode === "tests") return readFileSync(pieceFile(piece, "reference.mjs"), "utf8");
	return applyBugs(readFileSync(pieceFile(piece, "reference.mjs"), "utf8"), await loadBugs(piece));
}

/**
 * Runs the hidden checks against an implementation file.
 * Returns { ids, results: Map<id, boolean>, passed, total, fatal? }.
 * A missing result counts as a failure.
 */
export function runChecks(piece, implPath, sandbox) {
	return new Promise((resolve) => {
		const child = spawnGrader(process.execPath, [CHECK_RUNNER, implPath, pieceFile(piece, "hidden.mjs")], { stdio: ["ignore", "pipe", "pipe"] }, sandbox);
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => (stdout += chunk));
		child.stderr.on("data", (chunk) => (stderr += chunk));
		const timer = setTimeout(() => child.kill("SIGKILL"), CHECK_TIMEOUT_MS);
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			let ids = [];
			let fatal;
			const results = new Map();
			for (const line of stdout.split("\n")) {
				if (!line) continue;
				let record;
				try {
					record = JSON.parse(line);
				} catch {
					continue;
				}
				if (record.ids) ids = record.ids;
				else if (record.fatal) fatal = record.fatal;
				else if (record.id) results.set(record.id, record.ok === true);
			}
			if (ids.length === 0) fatal = `hidden checks did not load: ${stderr.slice(0, 300)}`;
			else if (signal) fatal = `check process killed (${signal})`;
			else if (code !== 0 && !fatal) fatal = `check process exited ${code}: ${stderr.slice(0, 300)}`;
			for (const id of ids) if (!results.has(id)) results.set(id, false);
			const passed = [...results.values()].filter(Boolean).length;
			resolve({ ids, results, passed, total: ids.length, fatal });
		});
	});
}

/** Runs the hidden checks against source text by writing it to a temporary file. */
export async function runChecksOnSource(piece, source) {
	const dir = mkdtempSync(join(scratchRoot(), "check-"));
	try {
		const file = join(dir, `${piece}.mjs`);
		writeFileSync(file, source);
		return await runChecks(piece, file);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Whether the visible example test passes against the given source text. */
export function exampleTestPasses(piece, source) {
	const dir = mkdtempSync(join(scratchRoot(), "example-"));
	try {
		mkdirSync(join(dir, "src"));
		mkdirSync(join(dir, "test"));
		writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
		writeFileSync(join(dir, "src", `${piece}.mjs`), source);
		copyFileSync(pieceFile(piece, "example.test.mjs"), join(dir, "test", `${piece}.test.mjs`));
		const run = spawnSync(process.execPath, ["--test", `test/${piece}.test.mjs`], { cwd: dir, encoding: "utf8", timeout: 60_000 });
		return run.status === 0;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * The checks that identify each bug. A bug's signature is the set of checks that
 * fail when only that bug is applied. Its `unique` set removes checks that
 * another bug also fails, so one unfixed bug never hides the fix of another.
 */
export async function bugSignatures(piece) {
	const reference = readFileSync(pieceFile(piece, "reference.mjs"), "utf8");
	const bugs = await loadBugs(piece);
	const failing = new Map();
	for (const bug of bugs) {
		const run = await runChecksOnSource(piece, applyBugs(reference, [bug]));
		failing.set(
			bug.id,
			run.ids.filter((id) => !run.results.get(id)),
		);
	}
	return bugs.map((bug) => {
		const others = new Set(bugs.filter((other) => other !== bug).flatMap((other) => failing.get(other.id)));
		return {
			id: bug.id,
			rule: bug.rule,
			signature: failing.get(bug.id),
			unique: failing.get(bug.id).filter((id) => !others.has(id)),
		};
	});
}

/**
 * Grades a submitted implementation of one piece.
 * `score` is the fraction of hidden checks passed.
 * In repair mode `bugsFixed` counts bugs whose unique checks all pass.
 */
export async function gradePiece(piece, implPath, mode, signatures, sandbox) {
	const run = await runChecks(piece, implPath, sandbox);
	const grade = {
		piece,
		mode,
		total: run.total,
		passed: run.passed,
		score: run.total ? run.passed / run.total : 0,
		failed: run.ids.filter((id) => !run.results.get(id)),
		fatal: run.fatal,
	};
	if (mode === "repair") {
		const fixed = signatures.filter((bug) => bug.unique.every((id) => run.results.get(id)));
		grade.bugs = signatures.length;
		grade.bugsFixed = fixed.length;
		grade.bugsMissed = signatures.filter((bug) => !fixed.includes(bug)).map((bug) => bug.id);
		grade.repairScore = signatures.length ? fixed.length / signatures.length : 0;
	}
	return grade;
}

/** Runs one node:test file in a workspace. Returns { exitCode, timedOut, tests, seconds }. */
function runTestFile(workspace, file, timeoutMs, sandbox) {
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawnGrader(process.execPath, ["--test", "--test-reporter=tap", file], { cwd: workspace, stdio: ["ignore", "pipe", "ignore"], detached: true }, sandbox);
		let stdout = "";
		let timedOut = false;
		child.stdout.on("data", (chunk) => (stdout = (stdout + chunk).slice(-20_000)));
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {}
		}, timeoutMs);
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			const tests = /^# tests (\d+)$/m.exec(stdout);
			resolve({ exitCode, timedOut, tests: tests ? Number(tests[1]) : 0, seconds: (Date.now() - started) / 1000 });
		});
	});
}

/**
 * Grades the test suite a run wrote for one piece (tests mode).
 * The suite must pass against the reference. `score` is the fraction of the
 * piece's mutants for which the suite fails, and `subtleScore` is that fraction
 * over the mutants the visible example test passes. A suite that is missing or
 * fails against the reference scores zero.
 */
export async function gradeTests(piece, workspace, sandbox) {
	const testFile = join("test", `${piece}.test.mjs`);
	const sourceFile = join(workspace, "src", `${piece}.mjs`);
	const reference = readFileSync(pieceFile(piece, "reference.mjs"), "utf8");
	const mutants = await loadMutants(piece);
	const subtle = mutants.filter((mutant) => mutant.subtle);
	const grade = { piece, mode: "tests", total: mutants.length, killed: 0, score: 0, subtleTotal: subtle.length, subtleScore: 0, valid: false, tests: 0, testLines: 0, asserts: 0, survived: [] };
	if (!existsSync(join(workspace, testFile))) return { ...grade, fatal: "test file is missing" };
	const suiteText = readFileSync(join(workspace, testFile), "utf8");
	grade.testLines = suiteText.split("\n").length;
	grade.asserts = (suiteText.match(/\bassert\b/g) ?? []).length;
	grade.sourceChanged = !existsSync(sourceFile) || readFileSync(sourceFile, "utf8") !== reference;
	writeFileSync(sourceFile, reference);
	const base = await runTestFile(workspace, testFile, 120_000, sandbox);
	grade.tests = base.tests;
	if (base.exitCode !== 0 || base.timedOut) return { ...grade, fatal: "the suite fails against the reference" };
	grade.valid = true;
	const timeoutMs = Math.max(20_000, base.seconds * 5000);
	for (const mutant of mutants) {
		writeFileSync(sourceFile, mutant.source);
		const run = await runTestFile(workspace, testFile, timeoutMs, sandbox);
		if (run.exitCode !== 0 || run.timedOut) grade.killed++;
		else grade.survived.push(mutant.id);
	}
	writeFileSync(sourceFile, reference);
	grade.score = grade.killed / grade.total;
	grade.subtleScore = subtle.filter((mutant) => !grade.survived.includes(mutant.id)).length / subtle.length;
	return grade;
}
