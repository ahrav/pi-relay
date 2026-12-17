#!/usr/bin/env node
// Eval runner. Each run gives one case of a suite to one arm in a fresh
// workspace with a fresh pi agent directory, records the JSON event stream, and
// grades what the run left.
//
//   node evals/run.mjs --out <dir> --work-dir <dir> --suite toolkit \
//     --arms solo-fable,relay-opus --cases eight-a --modes tests
//   node evals/run.mjs --out <dir> --work-dir <dir> --suite backlog --fixture <dir> \
//     --arms solo-fable,relay-opus --cases bundles --split train
//
// Output layout:
//   <out>/meta-<time>.json
//   <out>/<arm>/results.jsonl                      one row per graded run
//   <out>/<arm>/errors.jsonl                       one row per run that pi did not finish
//   <out>/<arm>/traces/<case>_<mode>_rep<k>.jsonl   pi events without streaming deltas
//   <out>/<arm>/traces/<case>_<mode>_rep<k>_child<i>.jsonl   child session files
//   <out>/<arm>/artifacts/<case>_<mode>_rep<k>/     the run's diff and the files the suite keeps
//
// CPU use. At most --max-slots agents run at once across every runner process
// that shares the work directory (default 4). A solo run is one agent and a
// delegating run is one agent per child, limited by --max-parallel. pi and
// everything it starts run at background priority (macOS `taskpolicy -b`),
// which keeps them on the efficiency cores at the lowest scheduling and disk
// priority, and numeric libraries are held to one thread. --priority normal
// turns the background priority off.
//
// Each run has one root directory under --work-dir holding its workspace, its
// pi agent directory, and its own temp directory. --work-dir must be outside
// the system temp directory. pi runs under a macOS sandbox profile that
// confines file writes to the run's root, denies reading file contents in this
// repository, the output directory, the suite's fixture, and other runs'
// roots, and denies signals to processes outside the sandbox. It denies reading
// file contents anywhere under the users' home directories except the run's
// root, the runtimes pi needs, and paths given with --allow-read, so a run
// cannot compare its checkout with another copy of the code on the machine.
// It allows network connections to this machine only. The runner's loopback
// server (lib/egress.mjs) forwards HTTPS to the hosts given with
// --egress-allow and hands out the credentials of --aws-profile. Shell
// commands a model runs inherit the profile. Grading runs model-written code
// under the same write and network limits.

import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DEFAULT_CONFIG } from "../extensions/relay/config.ts";
import { startEgress } from "./lib/egress.mjs";
import { renderPolicy } from "../extensions/relay/policy.ts";

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = realpathSync(join(EVALS_DIR, ".."));
const USER_AGENT_DIR = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
const SUBAGENT_TIMEOUT_MS = 12 * 60 * 60 * 1000;
const RESPONSE_TIMEOUT_MS = 30 * 60 * 1000;
const GRADER_FILES = /\b(hidden\.mjs|reference\.mjs|bugs\.mjs|mutants\.json|pieces\.json|reverse\.patch)\b/;
// Appended to the system prompt of every arm. On the Bedrock Converse API a tool
// call's arguments arrive only when they are complete, and a stream that stays
// silent for five minutes is closed, so one very large `write` call fails on
// every retry. The note states that limit; evals/policy/*/focus.md repeats it
// for children.
const ENVIRONMENT_NOTE =
	"Environment limit: a tool call whose arguments take more than five minutes to generate is cut off, and the whole response is lost. Keep the arguments of each tool call under about 6,000 words. Create a large file with several calls: write the first part, then append the rest.";
const ENVIRONMENT_ID = "note-1";
/** Numeric libraries start one worker thread per core by default. A run's test commands get one. */
const SINGLE_THREAD = { OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", VECLIB_MAXIMUM_THREADS: "1", NUMEXPR_NUM_THREADS: "1" };

function parseArgs(argv) {
	const args = { suite: "toolkit", arms: [], cases: [], modes: [], reps: 1, concurrency: 4, thinking: "high", timeoutMin: 90, keep: false, sandbox: true, allowWrite: [], allowRead: [], egressAllow: [], budget: Number.POSITIVE_INFINITY, maxSlots: 4, priority: "background", stallMin: 30 };
	const list = (value) => value.split(",").filter(Boolean);
	for (let i = 0; i < argv.length; i++) {
		const flag = argv[i];
		const value = () => {
			if (argv[i + 1] === undefined) throw new Error(`missing value for ${flag}`);
			return argv[++i];
		};
		if (flag === "--out") args.out = resolve(value());
		else if (flag === "--work-dir") args.workDir = resolve(value());
		else if (flag === "--suite") args.suite = value();
		else if (flag === "--fixture") args.fixture = resolve(value());
		else if (flag === "--bundle-size") args.bundleSize = Number(value());
		else if (flag === "--arms") args.arms = list(value());
		else if (flag === "--arms-file") args.armsFile = resolve(value());
		else if (flag === "--cases") args.cases = list(value());
		else if (flag === "--split") args.split = value();
		else if (flag === "--modes") args.modes = list(value());
		else if (flag === "--reps") args.reps = Number(value());
		else if (flag === "--concurrency") args.concurrency = Number(value());
		else if (flag === "--thinking") args.thinking = value();
		else if (flag === "--worker-thinking") args.workerThinking = value();
		else if (flag === "--timeout-min") args.timeoutMin = Number(value());
		else if (flag === "--budget") args.budget = Number(value());
		else if (flag === "--max-slots") args.maxSlots = Number(value());
		else if (flag === "--priority") args.priority = value();
		else if (flag === "--max-parallel") args.maxParallel = Number(value());
		else if (flag === "--stall-min") args.stallMin = Number(value());
		else if (flag === "--allow-write") args.allowWrite.push(resolve(value()));
		else if (flag === "--allow-read") args.allowRead.push(resolve(value()));
		else if (flag === "--egress-allow") args.egressAllow.push(value());
		else if (flag === "--aws-profile") args.awsProfile = value();
		else if (flag === "--subagents-path") args.subagentsPath = resolve(value());
		else if (flag === "--keep-workspaces") args.keep = true;
		else if (flag === "--no-sandbox") args.sandbox = false;
		else throw new Error(`unknown flag ${flag}`);
	}
	for (const required of ["out", "workDir"]) if (!args[required]) throw new Error(`--${required === "workDir" ? "work-dir" : required} is required`);
	if (args.arms.length === 0) throw new Error("--arms is required");
	if (args.cases.length === 0) throw new Error("--cases is required: case ids, all, bundles, or singles");
	args.subagentsPath ??= join(USER_AGENT_DIR, "npm", "node_modules", "pi-subagents");
	// Workers think at the orchestrator's level unless --worker-thinking names another.
	args.workerThinking ??= args.thinking;
	args.armsFile ??= join(EVALS_DIR, existsSync(join(EVALS_DIR, "arms.json")) ? "arms.json" : "arms.example.json");
	if (!["background", "normal"].includes(args.priority)) throw new Error("--priority is background or normal");
	if (args.sandbox && process.platform !== "darwin") {
		throw new Error("the write sandbox needs macOS sandbox-exec; pass --no-sandbox only inside a disposable machine or container");
	}
	return args;
}

const inside = (path, parent) => path === parent || path.startsWith(parent + sep);

/** Creates the work directory and checks that no run file lands in a temp directory or in a path the sandbox denies. */
function prepareWorkDir(args) {
	mkdirSync(join(args.workDir, "runs"), { recursive: true });
	mkdirSync(join(args.workDir, "scratch"), { recursive: true });
	mkdirSync(join(args.workDir, "slots"), { recursive: true });
	mkdirSync(args.out, { recursive: true });
	args.workDir = realpathSync(args.workDir);
	args.out = realpathSync(args.out);
	for (const temp of [realpathSync(tmpdir()), "/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp"]) {
		if (inside(args.workDir, temp)) throw new Error(`--work-dir must be outside the temp directory ${temp}`);
	}
	if (inside(args.workDir, REPO_ROOT) || inside(args.workDir, args.out) || inside(args.out, args.workDir)) {
		throw new Error("--work-dir must be separate from this repository and from --out");
	}
	process.env.RELAY_EVAL_SCRATCH = join(args.workDir, "scratch");
}

/** Resolves an arm to full model ids and checks each against the user's enabledModels. */
function resolveArm(name, config) {
	// `arm@variant` runs the arm with the policy in evals/policy/<variant>.
	const [base, variant] = name.split("@");
	const arm = config.arms[base];
	if (!arm) throw new Error(`unknown arm ${base}; known: ${Object.keys(config.arms).join(", ")}`);
	const enabled = JSON.parse(readFileSync(join(USER_AGENT_DIR, "settings.json"), "utf8")).enabledModels ?? [];
	const model = (alias) => {
		const id = config.models[alias];
		if (!id) throw new Error(`arm ${name}: unknown model alias ${alias}`);
		if (!enabled.includes(id)) throw new Error(`arm ${name}: ${id} is not in enabledModels`);
		return id;
	};
	const policy = arm.worker ? (variant ?? arm.policy) : undefined;
	if (policy && !existsSync(join(EVALS_DIR, "policy", policy))) throw new Error(`arm ${name}: no policy directory evals/policy/${policy}`);
	return { name, orchestrator: model(arm.orchestrator), worker: arm.worker ? model(arm.worker) : undefined, policy, delivery: arm.delivery ?? "agents-md" };
}

function hashDirectory(dir) {
	const hash = createHash("sha256");
	const walk = (path) => {
		for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
			const full = join(path, entry.name);
			if (entry.isDirectory()) walk(full);
			else hash.update(entry.name).update(readFileSync(full));
		}
	};
	walk(dir);
	return hash.digest("hex").slice(0, 16);
}

/** Directories outside a run's root that pi and its tools read: the Node runtime, pi, and pi-subagents with the packages installed beside it. */
function runtimePaths(args) {
	const paths = [dirname(dirname(realpathSync(process.execPath))), dirname(args.subagentsPath), join(USER_AGENT_DIR, "install"), ...args.allowRead];
	try {
		paths.push(dirname(realpathSync(execFileSync("which", ["pi"], { encoding: "utf8" }).trim())));
	} catch {}
	return paths.filter((path) => existsSync(path)).map((path) => realpathSync(path));
}

/**
 * Writes the two sandbox profiles of one run. `run` is for pi and everything
 * it starts. `grader` is for grading: the same write and network limits, with
 * reads open so the grader can load its own files.
 */
function writeSandboxProfiles(root, args, suite) {
	const quote = (path) => JSON.stringify(path);
	const subpaths = (paths) => paths.map((path) => `(subpath ${quote(path)})`).join(" ");
	const limits = [
		"(version 1)",
		"(allow default)",
		"(deny file-write*)",
		`(allow file-write* ${subpaths([root, ...args.allowWrite.filter((dir) => existsSync(dir)).map((dir) => realpathSync(dir))])})`,
		'(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$") (regex #"^/dev/fd/"))',
		"(deny signal)",
		"(allow signal (target same-sandbox))",
		"(deny network*)",
		'(allow network* (remote ip "localhost:*") (local ip "localhost:*"))',
	];
	// Reading file contents and listing directories is denied; metadata stays
	// readable, so path resolution through these directories still works.
	const denied = ["/Users", "/System/Volumes/Data/Users", "/Volumes", REPO_ROOT, args.out, args.workDir, ...suite.deniedPaths.map((path) => realpathSync(path))];
	const readable = [root, ...suite.readablePaths.map((path) => realpathSync(path)), ...runtimePaths(args)];
	const reads = [`(deny file-read-data ${subpaths(denied)})`, `(allow file-read-data ${subpaths(readable)})`];
	const run = join(root, "sandbox.sb");
	const grader = join(root, "grader.sb");
	writeFileSync(run, `${[...limits, ...reads].join("\n")}\n`);
	writeFileSync(grader, `${limits.join("\n")}\n`);
	return { run, grader };
}

/** Creates the pi agent directory of one run: settings, credentials, and the arm's delegation policy. */
function createAgentDir(dir, arm, workerThinking, maxParallel) {
	const relayConfig = maxParallel ? { ...DEFAULT_CONFIG, maxParallel } : DEFAULT_CONFIG;
	mkdirSync(dir, { recursive: true });
	for (const file of ["auth.json", "models.json", "models-store.json"]) {
		if (existsSync(join(USER_AGENT_DIR, file))) copyFileSync(join(USER_AGENT_DIR, file), join(dir, file));
	}
	const [provider, ...rest] = arm.orchestrator.split("/");
	const settings = {
		defaultProvider: provider,
		defaultModel: rest.join("/"),
		defaultProjectTrust: "always",
		quietStartup: true,
		httpIdleTimeoutMs: RESPONSE_TIMEOUT_MS,
		retry: { enabled: true, maxRetries: 20, baseDelayMs: 2000, provider: { timeoutMs: RESPONSE_TIMEOUT_MS } },
	};
	if (arm.worker) {
		// The run deadline is long, so the runner's --timeout-min bounds a run and
		// the 30-minute pi-subagents default does not.
		settings.subagents = { agentOverrides: { focus: { model: arm.worker, thinking: workerThinking } }, timeoutMs: SUBAGENT_TIMEOUT_MS };
		const policyDir = join(EVALS_DIR, "policy", arm.policy);
		mkdirSync(join(dir, "agents"), { recursive: true });
		mkdirSync(join(dir, "extensions", "subagent"), { recursive: true });
		copyFileSync(join(policyDir, "focus.md"), join(dir, "agents", "focus.md"));
		// A policy directory holds either a finished AGENTS.md or a policy.md
		// template. The template reaches the model through the extension, or as a
		// rendered AGENTS.md when the arm measures the text without the extension.
		if (!existsSync(join(policyDir, "policy.md"))) {
			copyFileSync(join(policyDir, "AGENTS.md"), join(dir, "AGENTS.md"));
		} else if (arm.delivery === "extension") {
			copyFileSync(join(policyDir, "policy.md"), join(dir, "relay-policy.md"));
			writeFileSync(join(dir, "relay.json"), `${JSON.stringify({ mode: "auto", policyPath: "relay-policy.md", maxParallel: relayConfig.maxParallel })}\n`);
		} else {
			writeFileSync(join(dir, "AGENTS.md"), `# Delegation\n\n${renderPolicy(readFileSync(join(policyDir, "policy.md"), "utf8"), relayConfig, "auto")}\n`);
		}
		writeFileSync(join(dir, "extensions", "subagent", "config.json"), `${JSON.stringify({ toolActivation: "eager", timeoutMs: SUBAGENT_TIMEOUT_MS })}\n`);
	}
	writeFileSync(join(dir, "settings.json"), `${JSON.stringify(settings, null, 2)}\n`);
}

function emptySummary() {
	return { settled: false, aborted: false, turns: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costParent: 0, costChildren: 0, models: new Set(), toolCalls: {}, children: [], leaks: [], flags: [], finalText: "", endedWithError: undefined };
}

/** Records a tool call's arguments when they name a grader file or a denied path, or run a command the suite flags. */
function inspectToolCall(summary, toolName, toolArgs, context) {
	const text = JSON.stringify(toolArgs ?? {});
	if (GRADER_FILES.test(text) || context.deniedPaths.some((path) => text.includes(path))) summary.leaks.push(text.slice(0, 300));
	const command = toolName === "bash" ? toolArgs?.command : undefined;
	if (typeof command === "string" && context.suite.flagsCommand?.(command)) summary.flags.push(command.slice(0, 300));
}

/** Folds one pi JSON event into the run summary. */
function fold(summary, record, context) {
	if (record.type === "agent_settled") {
		summary.settled = true;
		summary.aborted = record.aborted === true;
	} else if (record.type === "message_end" && record.message?.role === "assistant") {
		const { usage, content, provider, model, stopReason, errorMessage } = record.message;
		summary.turns++;
		summary.endedWithError = stopReason === "error" ? (errorMessage ?? "error").slice(0, 300) : undefined;
		if (provider && model) summary.models.add(`${provider}/${model}`);
		if (usage) {
			for (const key of Object.keys(summary.usage)) summary.usage[key] += usage[key] ?? 0;
			summary.costParent += usage.cost?.total ?? 0;
		}
		const text = (content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
		if (text) summary.finalText = text;
	} else if (record.type === "tool_execution_start") {
		summary.toolCalls[record.toolName] = (summary.toolCalls[record.toolName] ?? 0) + 1;
		inspectToolCall(summary, record.toolName, record.args, context);
	} else if (record.type === "tool_execution_end" && record.toolName === "subagent") {
		summary.costChildren += record.result?.usage?.cost?.total ?? 0;
		for (const child of record.result?.details?.results ?? []) {
			summary.children.push({ agent: child.agent, model: child.model, exitCode: child.exitCode, turns: child.usage?.turns, cost: child.usage?.cost, output: child.usage?.output });
		}
	}
}

/**
 * Reads every child session file a run left in its temp directory. The files
 * exist for children that finished and for children the run stopped, so their
 * usage and tool calls are counted when the `subagent` call itself failed.
 */
function readChildSessions(tempDir, summary, context) {
	const files = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name === "session.jsonl") files.push(full);
		}
	};
	for (const entry of readdirSync(tempDir, { withFileTypes: true })) {
		if (entry.isDirectory() && entry.name.startsWith("pi-subagent-session-")) walk(join(tempDir, entry.name));
	}
	return files.sort().map((file) => {
		const session = { file, model: undefined, turns: 0, output: 0, cost: 0 };
		for (const line of readFileSync(file, "utf8").split("\n")) {
			if (!line) continue;
			let entry;
			try {
				entry = JSON.parse(line);
			} catch {
				continue;
			}
			const message = entry.message;
			if (entry.type !== "message" || message?.role !== "assistant") continue;
			session.turns++;
			session.model = `${message.provider}/${message.model}`;
			session.output += message.usage?.output ?? 0;
			session.cost += message.usage?.cost?.total ?? 0;
			for (const block of message.content ?? []) {
				if (block.type === "toolCall") inspectToolCall(summary, block.name, block.arguments, context);
			}
		}
		return session;
	});
}

/**
 * Agent slots shared by every runner process that uses the same work
 * directory. A slot is a directory under <work-dir>/slots that names the
 * runner holding it. A solo run takes one slot and a delegating run takes one
 * per piece, so the number of agents running on the machine stays at or below
 * --max-slots however many runner processes are started.
 */
const heldSlots = new Set();

function slotIsStale(dir) {
	try {
		process.kill(Number(readFileSync(join(dir, "owner"), "utf8")), 0);
		return false;
	} catch (error) {
		return error.code !== "EPERM";
	}
}

function tryTakeSlot(dir) {
	try {
		mkdirSync(dir);
	} catch {
		if (!slotIsStale(dir)) return false;
		rmSync(dir, { recursive: true, force: true });
		try {
			mkdirSync(dir);
		} catch {
			return false;
		}
	}
	writeFileSync(join(dir, "owner"), String(process.pid));
	heldSlots.add(dir);
	return true;
}

function releaseSlots(slots) {
	for (const dir of slots) {
		rmSync(dir, { recursive: true, force: true });
		heldSlots.delete(dir);
	}
}

async function acquireSlots(args, count) {
	const wanted = Math.min(count, args.maxSlots);
	for (;;) {
		const taken = [];
		for (let index = 0; index < args.maxSlots && taken.length < wanted; index++) {
			const dir = join(args.workDir, "slots", `slot-${index}`);
			if (tryTakeSlot(dir)) taken.push(dir);
		}
		if (taken.length === wanted) return taken;
		// A partial set is given back, so two runners that each need several slots cannot hold each other up.
		releaseSlots(taken);
		await new Promise((done) => setTimeout(done, 2000 + Math.random() * 6000));
	}
}

/** The latest modification time of any child session file in a run's temp directory, or 0. */
function newestChildActivity(tempDir) {
	let newest = 0;
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name === "session.jsonl") newest = Math.max(newest, statSync(full).mtimeMs);
		}
	};
	try {
		for (const entry of readdirSync(tempDir, { withFileTypes: true })) {
			if (entry.isDirectory() && entry.name.startsWith("pi-subagent-session-")) walk(join(tempDir, entry.name));
		}
	} catch {}
	return newest;
}

const running = new Set();

/** Runs pi once and returns the folded summary. The trace keeps every event except streaming deltas. */
function runPi({ agentDir, cwd, arm, thinking, text, subagentsPath, extensionPath, retryExtension, tracePath, timeoutMs, stallMs, tempDir, sandboxProfile, background, network, context }) {
	return new Promise((resolvePromise) => {
		const argv = ["--agent-dir", agentDir, "--mode", "json", "--no-session", "-ne", "-ns", "-np", "--model", arm.orchestrator, "--thinking", thinking];
		if (arm.worker) argv.push("-e", subagentsPath);
		if (extensionPath) argv.push("-e", extensionPath);
		argv.push("-e", retryExtension);
		argv.push("--append-system-prompt", ENVIRONMENT_NOTE, text);
		const env = { ...process.env, PI_OFFLINE: "1", TMPDIR: `${tempDir}/`, npm_config_cache: join(tempDir, "npm-cache"), ...SINGLE_THREAD, ...network };
		for (const key of Object.keys(env)) {
			if (/^PI_(SESSION|MODEL|PROVIDER|REASONING|CODING_AGENT_DIR)/.test(key) || key === "RELAY_EVAL_SCRATCH") delete env[key];
		}
		const started = Date.now();
		const sandboxed = sandboxProfile ? ["sandbox-exec", "-f", sandboxProfile, "pi", ...argv] : ["pi", ...argv];
		const [command, ...commandArgs] = background ? ["taskpolicy", "-b", ...sandboxed] : sandboxed;
		const child = spawn(command, commandArgs, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
		running.add(child.pid);
		const trace = createWriteStream(tracePath);
		const summary = emptySummary();
		let buffer = "";
		let stderr = "";
		let timedOut = false;
		let stalled = false;
		const kill = () => {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {}
		};
		const timer = setTimeout(() => {
			timedOut = true;
			kill();
		}, timeoutMs);
		// A run with no event from pi and no write to a child session file for
		// the stall limit is stopped: a shell command a model started without a
		// time limit can otherwise hold a run until the run deadline.
		let lastEvent = Date.now();
		const watchdog = setInterval(() => {
			if (Date.now() - Math.max(lastEvent, newestChildActivity(tempDir)) > stallMs) {
				stalled = true;
				kill();
			}
		}, 30_000);
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk) => {
			lastEvent = Date.now();
			buffer += chunk;
			let newline = buffer.indexOf("\n");
			while (newline !== -1) {
				const line = buffer.slice(0, newline);
				buffer = buffer.slice(newline + 1);
				newline = buffer.indexOf("\n");
				if (!line || line.startsWith('{"type":"message_update"') || line.startsWith('{"type":"tool_execution_update"')) continue;
				trace.write(`${line}\n`);
				try {
					fold(summary, JSON.parse(line), context);
				} catch {}
			}
		});
		child.stderr.on("data", (chunk) => {
			stderr = (stderr + chunk).slice(-4000);
		});
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			clearInterval(watchdog);
			running.delete(child.pid);
			trace.end(() => resolvePromise({ summary, exitCode, timedOut, stalled, stderr, wallSeconds: (Date.now() - started) / 1000 }));
		});
	});
}

const execFileAsync = promisify(execFile);

/**
 * Environment that routes a run's network use through the egress server:
 * the proxy for HTTPS, package managers set to fail without a download, and,
 * with --aws-profile, an AWS profile whose credentials come from the server.
 */
function networkEnvironment(root, args, egress) {
	if (!egress) return {};
	const proxy = egress.proxyUrl(basename(root));
	const env = { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", PIP_NO_INDEX: "1", UV_OFFLINE: "1", npm_config_offline: "true" };
	if (egress.credentialCommand) {
		const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "us-east-1";
		writeFileSync(join(root, "aws-config"), `[profile work]\ncredential_process = ${egress.credentialCommand}\nregion = ${region}\n`);
		writeFileSync(join(root, "aws-credentials"), "");
		Object.assign(env, { AWS_PROFILE: "work", AWS_CONFIG_FILE: join(root, "aws-config"), AWS_SHARED_CREDENTIALS_FILE: join(root, "aws-credentials"), AWS_EC2_METADATA_DISABLED: "true" });
	}
	return env;
}

/** Runs git in a workspace under the grader profile, so repository configuration a model wrote cannot write outside the root. */
async function workspaceGit(workspace, profile, argv) {
	const base = ["-c", "core.hooksPath=/dev/null", "-c", "user.name=runner", "-c", "user.email=runner@example.invalid", ...argv];
	const [command, args] = profile ? ["sandbox-exec", ["-f", profile, "git", ...base]] : ["git", base];
	return (await execFileAsync(command, args, { cwd: workspace, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).stdout;
}

async function runOne(job, args, suite, context) {
	const { arm, testCase, mode, rep } = job;
	const id = `${testCase.id}_${mode}_rep${rep}`;
	const armDir = join(args.out, arm.name);
	mkdirSync(join(armDir, "traces"), { recursive: true });
	const root = realpathSync(mkdtempSync(join(args.workDir, "runs", "wk-")));
	const workspace = join(root, "checkout");
	const agentDir = join(root, "agent");
	const tempDir = join(root, "tmp");
	let finished = false;
	const slots = await acquireSlots(args, arm.worker ? Math.min(testCase.pieces.length, args.maxParallel ?? DEFAULT_CONFIG.maxParallel) : 1);
	try {
		mkdirSync(tempDir);
		const profiles = args.sandbox ? writeSandboxProfiles(root, args, suite) : {};
		await suite.createWorkspace(workspace, testCase, mode);
		await workspaceGit(workspace, undefined, ["init", "-q", "-b", "main"]);
		await workspaceGit(workspace, undefined, ["add", "-A"]);
		await workspaceGit(workspace, undefined, ["commit", "-q", "-m", "Initial import"]);
		createAgentDir(agentDir, arm, args.workerThinking, args.maxParallel);
		// The sandbox denies reads of this repository, so extensions are loaded from copies in the run's root.
		const retryExtension = join(root, "transient-retry.ts");
		copyFileSync(join(EVALS_DIR, "lib", "transient-retry.ts"), retryExtension);
		if (arm.worker) {
			const agentFile = join(agentDir, "agents", "focus.md");
			writeFileSync(agentFile, readFileSync(agentFile, "utf8").replace(/^---\n/, `---\nsubagentOnlyExtensions: ${retryExtension}\n`));
		}
		let extensionPath;
		if (arm.worker && arm.delivery === "extension") {
			cpSync(join(REPO_ROOT, "extensions", "relay"), join(root, "extension"), { recursive: true });
			extensionPath = join(root, "extension", "index.ts");
		}
		const run = await runPi({
			retryExtension,
			stallMs: args.stallMin * 60_000,
			network: networkEnvironment(root, args, context.egress),
			background: args.priority === "background",
			extensionPath,
			tempDir,
			sandboxProfile: profiles.run,
			agentDir,
			cwd: workspace,
			arm,
			thinking: args.thinking,
			text: suite.prompt(testCase, mode),
			subagentsPath: args.subagentsPath,
			tracePath: join(armDir, "traces", `${id}.jsonl`),
			timeoutMs: args.timeoutMin * 60_000,
			context,
		});
		const { summary } = run;
		const childSessions = readChildSessions(tempDir, summary, context).map(({ file, ...session }, index) => {
			copyFileSync(file, join(armDir, "traces", `${id}_child${index}.jsonl`));
			return session;
		});
		const costChildren = Math.max(summary.costChildren, childSessions.reduce((sum, session) => sum + session.cost, 0));
		const status = run.timedOut ? "timeout" : run.stalled ? "stalled" : run.exitCode !== 0 ? "exit" : summary.aborted || !summary.settled ? "unsettled" : summary.endedWithError ? "error" : "ok";

		// The run's changes are kept, so a grader change can regrade without a new model run.
		const artifactDir = join(armDir, "artifacts", id);
		mkdirSync(artifactDir, { recursive: true });
		try {
			await workspaceGit(workspace, profiles.grader, ["add", "-A"]);
			writeFileSync(join(artifactDir, "changes.diff"), await workspaceGit(workspace, profiles.grader, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "HEAD"]));
		} catch (error) {
			writeFileSync(join(artifactDir, "changes.diff.error"), String(error.message).slice(0, 2000));
		}
		for (const sub of suite.artifacts) {
			if (existsSync(join(workspace, sub))) cpSync(join(workspace, sub), join(artifactDir, sub), { recursive: true });
		}

		// A run that did not finish is still graded: the files it left are its result.
		const pieces = await suite.grade(testCase, workspace, mode, { profile: profiles.grader, tempDir, background: args.priority === "background" });
		const row = {
			id,
			suite: suite.name,
			case: testCase.id,
			split: testCase.split,
			arm: arm.name,
			mode,
			rep,
			n: testCase.pieces.length,
			status,
			orchestrator: arm.orchestrator,
			worker: arm.worker,
			policy: arm.policy,
			delivery: arm.worker ? arm.delivery : undefined,
			thinking: args.thinking,
			workerThinking: arm.worker ? args.workerThinking : undefined,
			environment: ENVIRONMENT_ID,
			wallSeconds: Math.round(run.wallSeconds),
			turns: summary.turns,
			usage: summary.usage,
			costParent: summary.costParent,
			costChildren,
			cost: summary.costParent + costChildren,
			models: [...summary.models],
			toolCalls: summary.toolCalls,
			delegated: childSessions.length > 0 || summary.children.length > 0,
			children: summary.children,
			childSessions,
			leaks: summary.leaks,
			flags: summary.flags,
			refusedHosts: context.egress?.takeDenied(basename(root)) ?? [],
			primary: pieces.reduce((sum, piece) => sum + piece.primary, 0) / pieces.length,
			pieces,
			finalText: summary.finalText.slice(0, 2000),
		};
		if (status !== "ok") {
			appendFileSync(join(armDir, "errors.jsonl"), `${JSON.stringify({ id, arm: arm.name, status, exitCode: run.exitCode, cost: row.cost, modelError: summary.endedWithError, stderr: run.stderr.slice(-1500) })}\n`);
		}
		appendFileSync(join(armDir, "results.jsonl"), `${JSON.stringify(row)}\n`);
		finished = true;
		return row;
	} finally {
		releaseSlots(slots);
		// A root is removed only after its row is written. A run that the runner
		// did not finish keeps its root, so its files can be recovered.
		if (finished && !args.keep) await rm(root, { recursive: true, force: true });
		else console.log(`kept ${root}`);
	}
}

function completedIds(armDir) {
	const file = join(armDir, "results.jsonl");
	if (!existsSync(file)) return new Set();
	return new Set(
		readFileSync(file, "utf8")
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line))
			.filter((row) => row.status === "ok")
			.map((row) => row.id),
	);
}

function selectCases(suite, args) {
	const splits = args.split?.split(",");
	const pool = splits ? suite.cases.filter((c) => splits.includes(c.split)) : suite.cases;
	const selected = new Map();
	for (const name of args.cases) {
		const matches = name === "all" ? pool : name === "bundles" ? pool.filter((c) => c.pieces.length > 1) : name === "singles" ? pool.filter((c) => c.pieces.length === 1) : pool.filter((c) => c.id === name);
		if (matches.length === 0) throw new Error(`no case matches ${name}${args.split ? ` in split ${args.split}` : ""}`);
		for (const match of matches) selected.set(match.id, match);
	}
	return [...selected.values()];
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	prepareWorkDir(args);
	const config = JSON.parse(readFileSync(args.armsFile, "utf8"));
	const arms = args.arms.map((name) => resolveArm(name, config));
	const suite = await (await import(join(EVALS_DIR, "suites", `${args.suite}.mjs`))).load({ fixture: args.fixture, bundleSize: args.bundleSize });
	const modes = args.modes.length ? args.modes : [suite.modes[0]];
	for (const mode of modes) if (!suite.modes.includes(mode)) throw new Error(`suite ${suite.name} has no mode ${mode}; modes: ${suite.modes.join(", ")}`);
	const cases = selectCases(suite, args);
	const egress = args.sandbox ? await startEgress({ allowHosts: args.egressAllow, awsProfile: args.awsProfile }) : undefined;
	const context = { suite, egress, deniedPaths: [REPO_ROOT, args.out, ...suite.deniedPaths] };
	const piVersion = execFileSync("pi", ["--version"], { encoding: "utf8" }).trim();
	writeFileSync(
		join(args.out, `meta-${Date.now()}.json`),
		`${JSON.stringify({ argv: process.argv.slice(2), started: new Date().toISOString(), piVersion, suite: suite.name, harnessHash: hashDirectory(EVALS_DIR), environment: ENVIRONMENT_ID, arms }, null, 2)}\n`,
	);

	const jobs = [];
	for (const arm of arms) {
		const done = completedIds(join(args.out, arm.name));
		for (const testCase of cases) {
			for (const mode of modes) {
				for (let rep = 1; rep <= args.reps; rep++) {
					if (!done.has(`${testCase.id}_${mode}_rep${rep}`)) jobs.push({ arm, testCase, mode, rep });
				}
			}
		}
	}
	console.log(`${jobs.length} run(s), concurrency ${args.concurrency}`);
	const stop = () => {
		releaseSlots([...heldSlots]);
		for (const pid of running) {
			try {
				process.kill(-pid, "SIGKILL");
			} catch {}
		}
		process.exit(1);
	};
	process.on("SIGTERM", stop);
	process.on("SIGINT", stop);

	let next = 0;
	let totalCost = 0;
	const worker = async () => {
		while (next < jobs.length) {
			if (totalCost >= args.budget) {
				console.log(`budget of $${args.budget} reached; ${jobs.length - next} run(s) not started`);
				next = jobs.length;
				return;
			}
			const job = jobs[next++];
			const label = `${job.arm.name} ${job.testCase.id} ${job.mode} rep${job.rep}`;
			try {
				const row = await runOne(job, args, suite, context);
				totalCost += row.cost;
				const detail = row.pieces.map((piece) => `${piece.piece}=${piece.primary.toFixed(2)}`).join(" ");
				const notes = `${row.flags.length ? ` flags ${row.flags.length}` : ""}${row.leaks.length ? ` leaks ${row.leaks.length}` : ""}${row.refusedHosts.length ? ` refused ${row.refusedHosts.join(",")}` : ""}`;
				console.log(`${row.status.padEnd(9)} ${label}: primary ${row.primary.toFixed(3)} cost $${row.cost.toFixed(2)} ${row.wallSeconds}s children ${row.childSessions.length}${notes} | ${detail}`);
			} catch (error) {
				console.log(`failed    ${label}: ${error.stack ?? error}`);
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(args.concurrency, jobs.length) }, worker));
	await egress?.close();
	console.log(`done, total cost $${totalCost.toFixed(2)}`);
}

process.on("uncaughtException", (error) => {
	// A reset connection on the egress server reaches here when no listener
	// holds it. The runs in flight continue; every other error ends the runner.
	if (error?.code === "ECONNRESET" || error?.code === "EPIPE") return;
	console.error(error);
	process.exit(1);
});

await main();
