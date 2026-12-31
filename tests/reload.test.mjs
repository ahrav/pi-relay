import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "relay-reload-"));
const agentDir = join(root, "agent");
mkdirSync(agentDir);
process.env.PI_CODING_AGENT_DIR = agentDir;
delete process.env.PI_SUBAGENT_CHILD;
const { createAgentSession, createEventBus, DefaultResourceLoader, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
after(() => rmSync(root, { recursive: true, force: true }));

const RELAY = fileURLToPath(new URL("../extensions/relay/index.ts", import.meta.url));
const project = join(root, "project");
const userFile = join(agentDir, "relay.json");
const projectFile = join(project, ".pi", "relay.json");
const log = join(agentDir, "relay", "dispatch.jsonl");
beforeEach(() => {
	for (const path of [userFile, project, join(agentDir, "relay")]) rmSync(path, { recursive: true, force: true });
	mkdirSync(join(project, ".pi"), { recursive: true });
});

const ended = { name: "parser", role: "focus", state: "done", model: "prov/worker", effort: "high", cwd: project, durationMs: 1, turns: 1, cost: 0 };
/** The records of the dispatch log, each as the name of the child and the id of its session. */
const written = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).map((line) => [line.children[0].name, line.session]) : []);
const records = () => written().length;

/**
 * A session of real pi with a stand-in for the subagents package, which loads ahead of pi-relay and looks the role up in its own `session_start`.
 * `lookups` has the number of role directories of each lookup. With `names` false the stand-in is a version that names no session. `list` takes pi-relay
 * into the list of extensions or out of it, from the next reload on.
 */
async function start({ names = true, relay = true, trusted = false, eventBus, onStart = () => {} } = {}) {
	const lookups = [];
	const errors = [];
	const paths = relay ? [RELAY] : [];
	let bus;
	let context;
	const look = () => {
		const dirs = names ? Object.assign([], { ctx: context }) : [];
		bus.emit("subagents:roles", dirs);
		lookups.push(dirs.length);
	};
	const settingsManager = SettingsManager.inMemory({}, { projectTrusted: trusted });
	const resourceLoader = new DefaultResourceLoader({
		cwd: project, agentDir, settingsManager, eventBus, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
		additionalExtensionPaths: paths,
		extensionFactories: [(pi) => {
			bus = pi.events;
			pi.on("session_start", async (_event, ctx) => {
				context = ctx;
				look();
				await onStart({ look, end: (name) => bus.emit("subagents:ended", { ...ended, name }), select: () => session.extensionRunner.emit({ type: "model_select", source: "set" }), reload: () => session.reload() });
			});
		}],
		// The packages of a host load in the order of their rows, with the one of the subagents ahead.
		extensionsOverride: (base) => ({ ...base, extensions: [...base.extensions].sort((a, b) => Number(a.path === RELAY) - Number(b.path === RELAY)) }),
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd: project, agentDir, settingsManager, resourceLoader, sessionManager: SessionManager.inMemory(project) });
	await session.bindExtensions({ onError: (error) => errors.push(error) });
	assert.equal(resourceLoader.getExtensions().extensions.at(-1).path === RELAY, relay);
	return {
		session, look,
		list: (relay) => paths.splice(0, 1, ...(relay ? [RELAY] : [])),
		end: () => bus.emit("subagents:ended", ended),
		trust: (value) => settingsManager.setProjectTrusted(value),
		took: () => {
			assert.deepEqual(errors, []);
			return lookups.splice(0);
		},
	};
}

test("a session in which nothing turned the policy on gets no role, also over a reload", async () => {
	const s = await start();
	s.look();
	await s.session.reload();
	s.look();
	await s.session.prompt("/relay off");
	s.look();
	await s.session.reload();
	assert.deepEqual(s.took(), [0, 0, 0, 0, 0, 0]);
});

test("a role that a session was given stays with it when the policy goes off, and over each reload", async () => {
	const s = await start();
	await s.session.prompt("/relay auto");
	s.look();
	await s.session.prompt("/relay off");
	s.look();
	await s.session.reload();
	s.look();
	await s.session.reload();
	assert.deepEqual(s.took(), [0, 1, 1, 1, 1, 1]);

	writeFileSync(userFile, '{"mode":"auto"}');
	const next = await start();
	writeFileSync(userFile, '{"mode":"off"}');
	await next.session.reload();
	next.look();
	assert.deepEqual(next.took(), [1, 1, 1], "on and off again by the file");
});

test("a role given ahead of session_start stays when the file changes ahead of it", async () => {
	for (const names of [true, false]) for (const chosen of [false, true]) {
		writeFileSync(userFile, '{"mode":"auto"}');
		const s = await start({
			names,
			onStart: async ({ look, select }) => {
				writeFileSync(userFile, '{"mode":"off"}');
				if (chosen) await select();
				look();
			},
		});
		s.look();
		assert.deepEqual(s.took(), [1, 1, 1], `names ${names}, a model chosen ahead of session_start ${chosen}`);
	}
});

test("passes that end ahead of session_start are recorded in their order, also where a model is chosen between them", async () => {
	for (const names of [true, false]) {
		rmSync(log, { force: true });
		writeFileSync(userFile, '{"mode":"auto"}');
		const s = await start({
			names,
			onStart: async ({ end, select }) => {
				end("first");
				await select();
				end("second");
			},
		});
		assert.deepEqual(written(), ["first", "second"].map((name) => [name, s.session.sessionManager.getSessionId()]), `names ${names}`);
	}
});

test("a pass that ends ahead of session_start goes by the mode of its end, where the lookup ahead of it named the session", async () => {
	for (const [at, later] of [["auto", "off"], ["off", "auto"]]) {
		rmSync(log, { force: true });
		writeFileSync(userFile, JSON.stringify({ mode: at }));
		await start({ onStart: ({ end }) => (end("early"), writeFileSync(userFile, JSON.stringify({ mode: later }))) });
		assert.equal(records(), at === "auto" ? 1 : 0, at);
	}
});

test("a reload that comes ahead of session_start loses neither the role nor a record", async () => {
	for (const names of [true, false]) for (const mode of ["auto", "off"]) {
		rmSync(log, { force: true });
		writeFileSync(userFile, '{"mode":"auto"}');
		let first = true;
		const s = await start({
			names,
			onStart: async ({ end, reload }) => {
				if (!first) return;
				first = false;
				end("first");
				writeFileSync(userFile, JSON.stringify({ mode }));
				await reload();
			},
		});
		s.look();
		// Where the lookup names no session, the user's file is the only word for the first one behind the reload.
		assert.deepEqual([s.took(), written()], [[1, names || mode === "auto" ? 1 : 0, 1], names || mode === "auto" ? [["first", s.session.sessionManager.getSessionId()]] : []], `names ${names}, ${mode} in the file at the reload`);
	}
});

test("the first lookup behind a reload goes by the file and the choice of that moment, with no lookup ahead of it", async () => {
	const s = await start();
	await s.session.prompt("/relay auto");
	await s.session.reload();
	assert.deepEqual(s.took(), [0, 1], "/relay auto");

	// A version that leaves no word for the next one, as the releases ahead of this one: pi-relay comes in by the reload.
	writeFileSync(userFile, '{"mode":"auto"}');
	const next = await start({ relay: false });
	next.list(true);
	await next.session.reload();
	assert.deepEqual(next.took(), [0, 1], "the user's file");
});

test("no other session gets the role that one was given", async () => {
	const first = await start();
	await first.session.prompt("/relay auto");
	first.look();
	await first.session.prompt("/relay off");
	first.list(false);
	await first.session.reload();
	assert.deepEqual(first.took(), [0, 1, 0], "pi-relay is out of the list");

	const second = await start({ relay: false });
	second.list(true);
	await second.session.reload();
	second.look();
	assert.deepEqual(second.took(), [0, 0, 0], "another session, whose reload brings pi-relay back");

	first.session.sessionManager.newSession();
	first.list(true);
	await first.session.reload();
	assert.deepEqual(first.took(), [0], "another session in the same manager");
});

test("sessions that share an event bus each get their own answer", async () => {
	const eventBus = createEventBus();
	const on = await start({ eventBus });
	const off = await start({ eventBus });
	await on.session.prompt("/relay auto");
	on.look();
	off.look();
	assert.deepEqual([on.took(), off.took()], [[0, 1], [0, 0]]);
	off.list(false);
	await off.session.prompt("/relay always");
	await off.session.reload();
	assert.deepEqual(off.took(), [0], "pi-relay is out of its list");
});

test("a session in which an older version of pi-relay left a choice keeps the role, and an entry of another form is no word", async () => {
	for (const [data, count] of [[{ mode: "off" }, 1], [{ mode: "off", from: "auto" }, 1], [{ mode: "off", from: "off" }, 0], [{ mode: "off", from: "typo" }, 0], [{ mode: "typo" }, 0], [{}, 0], [undefined, 0]]) {
		const s = await start({ relay: false });
		s.session.sessionManager.appendCustomEntry("relay-mode", data);
		s.list(true);
		await s.session.reload();
		assert.deepEqual(s.took(), [0, count], JSON.stringify(data));
	}
});

test("a lookup of another session on the same event bus, while this one reloads, leaves that session no word", async () => {
	writeFileSync(userFile, '{"mode":"auto"}');
	const eventBus = createEventBus();
	const other = await start({ eventBus, relay: false });
	const s = await start({ eventBus, onStart: () => other.look() });
	assert.deepEqual(other.took(), [0, 1], "without a bus of its own it gets the role for that moment");
	rmSync(userFile);
	s.list(false);
	await s.session.reload();
	other.took();
	other.list(true);
	await other.session.reload();
	assert.deepEqual(other.took(), [0]);
});

test("the trust of a project counts from the moment in which it changes", async () => {
	writeFileSync(userFile, '{"mode":"auto"}');
	writeFileSync(projectFile, '{"mode":"off"}');
	const s = await start({ trusted: true });
	s.look();
	s.end();
	assert.deepEqual([s.took(), records()], [[0, 0], 0], "the project says off");
	s.trust(false);
	s.look();
	s.end();
	assert.deepEqual([s.took(), records()], [[1], 1], "the project has no word");
	s.trust(true);
	s.end();
	assert.equal(records(), 1, "it has its word again");
});

test("a project turns the policy on nowhere", async () => {
	for (const user of [undefined, '{"mode":"off"}']) {
		if (user) writeFileSync(userFile, user);
		writeFileSync(projectFile, '{"mode":"always"}');
		const s = await start({ trusted: true });
		s.look();
		s.end();
		await s.session.reload();
		assert.deepEqual([s.took(), records()], [[0, 0, 0], 0], user);
	}
});

test("a version of the subagents package that names no session leaves the user's file as the word for the first lookup", async () => {
	for (const [text, count] of [[undefined, 0], ['{"mode":"off"}', 0], ['{"mode":', 0], ['{"mode":"auto"}', 1]]) {
		rmSync(userFile, { force: true });
		if (text !== undefined) writeFileSync(userFile, text);
		const s = await start({ names: false });
		s.look();
		await s.session.reload();
		assert.deepEqual(s.took(), [count, count, count], text);
	}
	// The role that it got at the first lookup stays, although no lookup behind session_start asked for it.
	const s = await start({ names: false });
	writeFileSync(userFile, '{"mode":"off"}');
	s.look();
	assert.deepEqual(s.took(), [1, 1]);
});
