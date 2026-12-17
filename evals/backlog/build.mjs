#!/usr/bin/env node
// Builds a backlog fixture from a public repository: real bug fixes from its
// history, reapplied in reverse onto one pinned commit.
//
// A piece is one fix commit that changed exactly one unit's source file and
// that unit's test file. The fixture stores the reverse of the source change.
// Applying it to the pinned tree brings the bug back. The piece is kept when
// the reverse change applies cleanly, the unit's tests at the pinned commit
// all pass without it, and at least one of them fails with it. The failing
// tests are the piece's fail-to-pass set. The piece's statement is the text
// of the issue the fix closed.
//
//   node evals/backlog/build.mjs --repo eslint --fixture <dir>
//
// The fixture directory must be outside the system temp directory:
//   clone/        the repository at the pinned commit, with dependencies installed
//   snapshot/     the pinned tree without history
//   issues/       cached GitHub API responses
//   pieces.json   the validated pieces

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
	const args = {};
	for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
	if (!args.repo || !args.fixture) throw new Error("usage: build.mjs --repo <name> --fixture <dir>");
	args.fixture = resolve(args.fixture);
	return args;
}

const args = parseArgs(process.argv.slice(2));
const config = (await import(join(HERE, "repos", `${args.repo}.mjs`))).default;
const clone = join(args.fixture, "clone");
const git = (...argv) => execFileSync("git", argv, { cwd: clone, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

function prepareClone() {
	mkdirSync(args.fixture, { recursive: true });
	if (!existsSync(clone)) execFileSync("git", ["clone", "--quiet", config.url, clone], { stdio: "inherit" });
	git("checkout", "--quiet", "--force", config.pin);
	if (!existsSync(join(args.fixture, "installed"))) {
		for (const [command, ...commandArgs] of config.install(args.fixture)) execFileSync(command, commandArgs, { cwd: clone, stdio: "inherit" });
		writeFileSync(join(args.fixture, "installed"), `${config.pin}\n`);
	}
	const snapshot = join(args.fixture, "snapshot");
	if (!existsSync(snapshot)) {
		mkdirSync(snapshot);
		execFileSync("/bin/sh", ["-c", `git archive ${config.pin} | tar -x -C ${JSON.stringify(snapshot)}`], { cwd: clone });
	}
}

/** Runs one unit's tests in the clone. Returns null when they do not finish within the repository's time limit. */
function runTests(testFile) {
	const [command, ...commandArgs] = config.testCommand(testFile, args.fixture);
	const limit = (config.maxTestSeconds ?? 300) * 1000;
	const run = spawnSync(command, commandArgs, { cwd: clone, encoding: "utf8", timeout: limit, maxBuffer: 256 * 1024 * 1024 });
	if (run.error?.code === "ETIMEDOUT" || run.signal) return null;
	return config.parseResults(run.stdout ?? "");
}

/** Fix commits that changed exactly one unit's source file and its test file. */
function candidates() {
	const log = git("log", config.pin, `--since=${config.since}`, "--no-merges", "--format=%H%x1f%cs%x1f%s%x1f%b%x1e", "--", config.sourceRoot);
	const out = [];
	for (const record of log.split("\x1e")) {
		const [hash, date, subject, body = ""] = record.trim().split("\x1f");
		if (!hash || !config.subjectPattern.test(subject)) continue;
		const changed = git("diff-tree", "--no-commit-id", "--name-status", "-r", hash)
			.trim()
			.split("\n")
			.map((line) => line.split("\t"));
		const sources = changed.filter(([, path]) => config.isSource(path));
		if (sources.length !== 1 || sources[0][0] !== "M") continue;
		const unit = config.unit(sources[0][1]);
		if (!unit || !changed.some(([status, path]) => status === "M" && path === unit.testFile)) continue;
		if (!existsSync(join(clone, unit.testFile)) || !existsSync(join(clone, sources[0][1]))) continue;
		out.push({ hash, date, subject, body, unit, sourceFile: sources[0][1] });
	}
	return out;
}

function github(path) {
	const cache = join(args.fixture, "issues", `${path.replaceAll("/", "_")}.json`);
	if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8"));
	mkdirSync(dirname(cache), { recursive: true });
	const run = spawnSync("gh", ["api", `repos/${config.github}/${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	const value = run.status === 0 ? JSON.parse(run.stdout) : null;
	writeFileSync(cache, JSON.stringify(value));
	return value;
}

const ISSUE_REFERENCE = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)\s*:?\s+(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/|[\w.-]+\/[\w.-]+#|#)(\d+)/gi;

/** The issue a fix commit closed: from the commit message, else from its pull request's description. */
function linkedIssue(commit) {
	const numbers = [...`${commit.subject}\n${commit.body}`.matchAll(ISSUE_REFERENCE)].map((match) => match[1]);
	if (numbers.length === 0) {
		// A squash commit names its pull request in the subject. For other commits GitHub lists the pull requests that contain them.
		const named = /\(#(\d+)\)\s*$/.exec(commit.subject)?.[1];
		const pulls = named ? [named] : (github(`commits/${commit.hash}/pulls`) ?? []).map((pull) => String(pull.number));
		for (const pull of pulls) {
			const description = github(`pulls/${pull}`)?.body ?? "";
			numbers.push(...[...description.matchAll(ISSUE_REFERENCE)].map((match) => match[1]));
		}
	}
	for (const number of numbers) {
		const issue = github(`issues/${number}`);
		if (issue && !issue.pull_request && issue.body) return { number: Number(number), title: issue.title, body: cleanText(issue.body) };
	}
	return null;
}

function cleanText(text) {
	return text
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/\r\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim()
		.slice(0, 8000);
}

function buildPieces() {
	const baseline = new Map();
	const taken = new Set();
	const pieces = [];
	const rejected = {};
	const reject = (reason) => (rejected[reason] = (rejected[reason] ?? 0) + 1);
	for (const commit of candidates()) {
		if (taken.has(commit.unit.id)) {
			reject("unit already has a newer piece");
			continue;
		}
		const patch = git("diff", `${commit.hash}^`, commit.hash, "--", commit.sourceFile);
		const patchFile = join(args.fixture, "candidate.patch");
		writeFileSync(patchFile, patch);
		if (spawnSync("git", ["apply", "-R", "--check", patchFile], { cwd: clone }).status !== 0) {
			reject("reverse change does not apply at the pinned commit");
			continue;
		}
		if (!baseline.has(commit.unit.testFile)) baseline.set(commit.unit.testFile, runTests(commit.unit.testFile));
		const clean = baseline.get(commit.unit.testFile);
		if (!clean || clean.length === 0 || clean.some((test) => !test.ok)) {
			reject("unit tests do not pass at the pinned commit");
			continue;
		}
		git("apply", "-R", patchFile);
		const broken = runTests(commit.unit.testFile);
		git("checkout", "--", commit.sourceFile);
		if (!broken || broken.length !== clean.length) {
			reject("tests do not run with the bug applied");
			continue;
		}
		const failToPass = broken.map((test, index) => (test.ok ? -1 : index)).filter((index) => index !== -1);
		if (failToPass.length === 0) {
			reject("no test fails with the bug applied");
			continue;
		}
		const issue = linkedIssue(commit);
		if (!issue) {
			reject("no linked issue");
			continue;
		}
		taken.add(commit.unit.id);
		pieces.push({
			id: commit.unit.id,
			label: commit.unit.label,
			sourceFile: commit.sourceFile,
			testFile: commit.unit.testFile,
			commit: commit.hash,
			date: commit.date,
			subject: commit.subject,
			issue,
			reversePatch: patch,
			tests: clean.length,
			testsHash: createHash("sha256").update(clean.map((test) => test.title).join("\n")).digest("hex").slice(0, 16),
			failToPass,
			failToPassTitles: failToPass.slice(0, 5).map((index) => clean[index].title.slice(0, 160)),
		});
		console.log(`piece ${commit.unit.id}: ${failToPass.length}/${clean.length} tests fail with the bug (#${issue.number} ${issue.title.slice(0, 70)})`);
	}
	rmSync(join(args.fixture, "candidate.patch"), { force: true });
	console.log(`rejected: ${JSON.stringify(rejected)}`);
	return pieces;
}

prepareClone();
const pieces = buildPieces();
writeFileSync(join(args.fixture, "pieces.json"), `${JSON.stringify({ repo: config.name, pin: config.pin, pieces }, null, 1)}\n`);
console.log(`${pieces.length} pieces`);
