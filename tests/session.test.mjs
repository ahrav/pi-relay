import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "relay-session-"));
const agentDir = join(root, "agent");
const project = join(root, "project");
process.env.PI_CODING_AGENT_DIR = agentDir;
delete process.env.PI_SUBAGENT_CHILD;
const { createAgentSessionFromServices, createAgentSessionRuntime, createAgentSessionServices, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
after(() => rmSync(root, { recursive: true, force: true }));

const RELAY = fileURLToPath(new URL("../extensions/relay/index.ts", import.meta.url));
const userFile = join(agentDir, "relay.json");
const projectFile = join(project, ".pi", "relay.json");
const log = join(agentDir, "relay", "dispatch.jsonl");
let writes = 0;
const write = (path, text) => (writeFileSync(path, text), utimesSync(path, new Date(), new Date(Date.now() + ++writes * 1000)));
beforeEach(() => {
	for (const path of [agentDir, project]) rmSync(path, { recursive: true, force: true });
	mkdirSync(agentDir);
	mkdirSync(join(project, ".pi"), { recursive: true });
});

/** Answers each request of the made model with one word, and keeps the messages of the request, the system prompt and the tools among them. */
function provider(requests) {
	const model = { id: "big", name: "big", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 8000 };
	return {
		name: "made", apiKey: "x", baseUrl: "http://127.0.0.1:9", api: "made", models: [model],
		streamSimple(_model, context) {
			requests.push(JSON.parse(JSON.stringify(context.messages, (key, value) => (key === "timestamp" ? undefined : value))));
			const message = { role: "assistant", content: [{ type: "text", text: "done" }], api: "made", provider: "made", model: "big", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() };
			return {
				async *[Symbol.asyncIterator]() {
					yield { type: "start", partial: message };
					yield { type: "done", reason: "stop", message };
				},
				result: async () => message,
			};
		},
	};
}

/**
 * pi's own runtime with one session, as the program `pi` has it. A stand-in for the subagents package loads ahead of pi-relay, registers the tool `Agent` and
 * looks the role up as a session starts. `footer` and `notes` belong to the client and outlive each session.
 */
async function start({ relay = true } = {}) {
	const requests = [];
	const errors = [];
	const footer = new Map();
	const notes = [];
	let bus;
	let atStart;
	const roles = () => {
		const dirs = [];
		bus.emit("subagents:roles", dirs);
		return dirs;
	};
	const runtime = await createAgentSessionRuntime(async ({ cwd, sessionManager, sessionStartEvent }) => {
		const services = await createAgentSessionServices({
			cwd, agentDir,
			settingsManager: SettingsManager.inMemory({ defaultProvider: "made", defaultModel: "big" }, { projectTrusted: true }),
			resourceLoaderOptions: {
				noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
				additionalExtensionPaths: relay ? [RELAY] : [],
				extensionFactories: [(pi) => {
					bus = pi.events;
					pi.registerProvider("made", provider(requests));
					pi.registerTool({ name: "Agent", label: "Agent", description: "Starts a child", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [], details: {} }) });
					pi.on("session_start", async () => void (atStart = roles().length));
				}],
				// The packages of a host load in the order of their rows, with the one of the subagents ahead.
				extensionsOverride: (base) => ({ ...base, extensions: [...base.extensions].sort((a, b) => Number(a.path === RELAY) - Number(b.path === RELAY)) }),
			},
		});
		return { ...(await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent })), services, diagnostics: services.diagnostics };
	}, { cwd: project, agentDir, sessionManager: SessionManager.create(project, join(root, "sessions")) });
	const bind = () => runtime.session.bindExtensions({
		mode: "rpc",
		uiContext: { setStatus: (key, text) => (text === undefined ? footer.delete(key) : footer.set(key, text)), notify: (message) => notes.push(message) },
		onError: (error) => errors.push(error),
	});
	runtime.setRebindSession(bind);
	await bind();
	return {
		runtime, notes,
		/** What one prompt sends to the model, and what the session holds behind it. */
		async look() {
			await runtime.session.prompt("do the work");
			bus.emit("subagents:ended", { name: "parser", role: "focus", state: "done", model: "prov/worker", effort: "high", cwd: project, durationMs: 1, turns: 1, cost: 0 });
			assert.deepEqual(errors, []);
			return { sent: requests.splice(0), active: runtime.session.getActiveToolNames(), roles: [atStart, roles().length], footer: [...footer], log: existsSync(log), files: readdirSync(agentDir).filter((name) => name !== "relay.json") };
		},
	};
}
/** Whether the request holds the policy. A later system message replaces a section of the prompt, or takes it out with `null`. */
const hasPolicy = ({ sent }) => sent[0].reduce((text, { role, sections }) => (role === "system" && sections && "relay" in sections ? sections.relay : text), null)?.includes("Standing instruction from the operator") ?? false;

test("where the user's file does not turn the policy on, a session is the one that it is without the package", async () => {
	const without = await start({ relay: false });
	const expected = await without.look();
	assert.equal(expected.sent.length, 1);
	assert.ok(expected.sent[0][0].role === "system" && expected.active.includes("Agent"), "the request holds the system prompt and the tools");
	await without.runtime.dispose();
	for (const [name, text, project, notes] of [
		["absent", undefined, undefined, 0],
		["off", '{"mode":"off","policyPath":"git/github.com/ahrav/pi-relay/evals/policy/v2/policy.md"}', undefined, 0],
		["off, and the project says auto", '{"mode":"off"}', '{"mode":"auto"}', 0],
		["cut", '{"mode":"auto"', undefined, 1],
	]) {
		for (const path of [userFile, projectFile]) rmSync(path, { force: true });
		if (text) write(userFile, text);
		if (project) write(projectFile, project);
		const s = await start();
		assert.deepEqual([await s.look(), s.notes.length], [expected, notes], name);
		await s.runtime.dispose();
	}
	write(userFile, '{"mode":"auto"}');
	const on = await start();
	const seen = await on.look();
	assert.deepEqual([hasPolicy(seen), seen.roles, seen.footer, seen.log], [true, [1, 1], [["relay", "relay: auto → focus"]], true], "the same look tells a session that has the policy");
	await on.runtime.dispose();
});

test("the user's file counts as a session starts or loads again, and not in between", async () => {
	write(userFile, '{"mode":"off"}');
	const s = await start();
	const { runtime } = s;
	const on = async () => {
		const seen = await s.look();
		const all = [hasPolicy(seen), seen.roles[1] === 1, seen.footer.length === 1, seen.log];
		rmSync(join(agentDir, "relay"), { recursive: true, force: true });
		return all;
	};
	const OFF = [false, false, false, false];
	const ON = [true, true, true, true];
	assert.deepEqual(await on(), OFF);
	const first = runtime.session.sessionFile;
	write(userFile, '{"mode":"auto"}');
	assert.deepEqual(await on(), OFF, "the open session");
	await runtime.session.reload();
	assert.deepEqual(await on(), ON, "/reload");
	write(userFile, '{"mode":"off"}');
	assert.deepEqual(await on(), [false, true, false, true], "the open session loses the policy, and keeps the role and the log");
	await runtime.session.reload();
	assert.deepEqual(await on(), OFF, "/reload");
	write(userFile, '{"mode":"auto"}');
	await runtime.newSession();
	assert.deepEqual(await on(), ON, "/new");
	write(userFile, '{"mode":"off"}');
	await runtime.switchSession(first);
	assert.deepEqual(await on(), OFF, "/resume");
	await runtime.dispose();
});
