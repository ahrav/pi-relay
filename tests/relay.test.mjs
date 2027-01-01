import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, createFakePi, startEvent } from "./support/fake-pi.mjs";

// The extension reads its agent directory once per load, so each test gets a
// fresh directory through the environment and a fresh copy of the module.
const workRoot = join(dirname(fileURLToPath(import.meta.url)), "..", ".test-work");
mkdirSync(workRoot, { recursive: true });
let agentDir;
let projectDir;
let loads = 0;
let writes = 0;

beforeEach(() => {
	const root = mkdtempSync(join(workRoot, "relay-"));
	agentDir = join(root, "agent");
	projectDir = join(root, "project");
	mkdirSync(agentDir);
	mkdirSync(join(projectDir, ".pi"), { recursive: true });
	writeConfig(agentDir, { mode: "auto" });
	process.env.PI_CODING_AGENT_DIR = agentDir;
	delete process.env.PI_SUBAGENT_CHILD;
});
after(() => rmSync(workRoot, { recursive: true, force: true }));

async function load(options) {
	const fake = createFakePi(options);
	const module = await import(`../extensions/relay/index.ts?load=${loads++}`);
	module.default(fake.pi);
	return fake;
}
/** Writes a config, or a text as it is, at a modification time that no earlier write has. */
function writeConfig(dir, config) {
	const path = join(dir, "relay.json");
	writeFileSync(path, typeof config === "string" ? config : JSON.stringify(config));
	utimesSync(path, new Date(), new Date(Date.now() + ++writes * 1000));
}
/** The policy section of the next run, or undefined. */
async function sectionOf(fake, ctx) {
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	return event.systemPromptOptions.sections.relay;
}
const ended = (name, state = "done") => ({ name, role: "focus", state, model: "prov/worker", effort: "high", cwd: projectDir, durationMs: 1234, turns: 4, cost: 0.5 });

test("adds the policy section for a session with the Agent tool", async () => {
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	const section = event.systemPromptOptions.sections.relay;
	assert.match(section, /Standing instruction from the operator/);
	assert.match(section, /two or more independent pieces/);
	assert.match(section, /each with `subagent_type: "focus"`/);
	assert.match(section, /at most 8 at a time/);
	assert.doesNotMatch(section, /\{\{/);
	assert.equal(ctx.status.get("relay"), "relay: auto → focus");
});

test("returns nothing when pi renders the section map", async () => {
	const fake = await load();
	const event = startEvent();
	assert.equal(await fake.fire("before_agent_start", event, createContext({ cwd: projectDir })), undefined);
	assert.match(event.systemPrompt, /<relay>\nStanding instruction/);
});

test("appends the section when an earlier handler replaced the whole prompt", async () => {
	const fake = await load();
	const event = startEvent("do the work", "prompt replaced by another extension");
	const result = await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	assert.match(result.systemPrompt, /^prompt replaced by another extension\n\n<relay>\nStanding instruction[\s\S]*<\/relay>$/);
	const off = await load();
	writeConfig(agentDir, { mode: "off" });
	assert.equal(await off.fire("before_agent_start", startEvent("x", "replaced"), createContext({ cwd: projectDir })), undefined);
});

test("keeps the packaged policy within its size budget", async () => {
	const fake = await load();
	const event = startEvent();
	await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	assert.ok(event.systemPromptOptions.sections.relay.length < 1800, `section is ${event.systemPromptOptions.sections.relay.length} characters`);
});

test("registers nothing inside a child session", async () => {
	process.env.PI_SUBAGENT_CHILD = "1";
	const fake = await load();
	assert.equal(fake.handlers.size, 0);
	assert.equal(fake.commands.size, 0);
	assert.equal(fake.listeners.size, 0);
});

const HOST = { mode: "off", policyPath: "git/github.com/ahrav/pi-relay/evals/policy/v2/policy.md" };
for (const [name, user, project] of [
	["is absent", undefined],
	["names no mode", {}],
	["is the one of a factory host", HOST],
	["says off and a trusted project says auto", HOST, { mode: "auto", worker: "project-worker" }],
]) {
	test(`registers the command alone where the user's file ${name}`, async () => {
		if (user) writeConfig(agentDir, user);
		else rmSync(join(agentDir, "relay.json"));
		if (project) writeConfig(join(projectDir, ".pi"), project);
		const fake = await load({ active: ["read"] });
		assert.deepEqual([[...fake.handlers.keys()], [...fake.listeners.keys()], [...fake.commands.keys()]], [[], [], ["relay"]]);
		const ctx = createContext({ cwd: projectDir });
		for (const args of ["auto", "always", "status", ""]) await fake.commands.get("relay").handler(args, ctx);
		assert.deepEqual([fake.entries, fake.activeTools(), ctx.status.size], [[], ["read"], 0]);
		assert.deepEqual(readdirSync(agentDir), user ? ["relay.json"] : []);
		assert.equal(ctx.notifications.length, 4);
		for (const { message } of ctx.notifications) assert.ok(message.startsWith("relay mode off, worker focus, inactive: off.") && message.includes(join(agentDir, "relay.json")), message);
	});
}

test("registers one warning beside the command where the user's file does not read", async () => {
	const path = join(agentDir, "relay.json");
	for (const [name, lay] of [
		["cut", () => writeConfig(agentDir, '{"mode":"auto"')],
		["an unknown mode", () => writeConfig(agentDir, { mode: "on" })],
		["an unknown field", () => writeConfig(agentDir, { mode: "auto", modle: "x" })],
		["a folder", () => mkdirSync(path)],
		["a link in a circle", () => symlinkSync(path, path)],
	]) {
		rmSync(path, { recursive: true, force: true });
		lay();
		const fake = await load();
		assert.deepEqual([[...fake.handlers.keys()], [...fake.listeners.keys()], [...fake.commands.keys()]], [["session_start"], [], ["relay"]], name);
		const ctx = createContext({ cwd: projectDir });
		await fake.fire("session_start", { type: "session_start", reason: "startup" }, ctx);
		assert.deepEqual([ctx.notifications.map(({ level }) => level), ctx.status.size], [["warning"], 0], name);
		assert.ok(ctx.notifications[0].message.startsWith("relay: ") && ctx.notifications[0].message.includes(path), ctx.notifications[0].message);
	}
});

test("adds no section when the Agent tool is missing", async () => {
	const fake = await load({ tools: ["read", "bash"], active: ["read", "bash"] });
	const ctx = createContext({ cwd: projectDir });
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.equal(event.systemPromptOptions.sections.relay, undefined);
	assert.equal(ctx.status.get("relay"), "relay: subagents is not loaded");
});

test("declares the Agent tool when it is registered and inactive", async () => {
	const fake = await load({ tools: ["read", "Agent", "extra"], active: ["read", "extra"] });
	await fake.fire("before_agent_start", startEvent(), createContext({ cwd: projectDir }));
	assert.deepEqual(fake.activeTools(), ["read", "extra", "Agent"]);
});

test("applies the policy only to models that match the orchestrator patterns", async () => {
	writeConfig(agentDir, { mode: "auto", orchestrators: ["prov/big-*", "other/*"] });
	const fake = await load();
	const matching = startEvent();
	await fake.fire("before_agent_start", matching, createContext({ cwd: projectDir }));
	assert.ok(matching.systemPromptOptions.sections.relay);
	const other = startEvent();
	const ctx = createContext({ cwd: projectDir, model: { provider: "prov", id: "small-model" } });
	await fake.fire("before_agent_start", other, ctx);
	assert.equal(other.systemPromptOptions.sections.relay, undefined);
	assert.equal(ctx.status.get("relay"), "relay: model is not an orchestrator");
});

test("removes a section left by an earlier run when the policy turns off", async () => {
	const fake = await load();
	writeConfig(agentDir, { mode: "off" });
	const event = startEvent();
	event.systemPromptOptions.sections.relay = "stale";
	await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	assert.equal("relay" in event.systemPromptOptions.sections, false);
});

test("/relay sets the session mode, records it, and restores it from the branch", async () => {
	const fake = await load();
	writeConfig(agentDir, { mode: "off" });
	const ctx = createContext({ cwd: projectDir });
	await fake.commands.get("relay").handler("always", ctx);
	assert.deepEqual(fake.entries, [{ type: "custom", customType: "relay-mode", data: { mode: "always" } }]);
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.match(event.systemPromptOptions.sections.relay, /including a request that holds one piece/);

	writeConfig(agentDir, { mode: "always" });
	const resumed = await load();
	const resumedCtx = createContext({ cwd: projectDir, branch: [...fake.entries, { type: "custom", customType: "relay-mode", data: { mode: "auto" } }] });
	await resumed.fire("session_start", { type: "session_start", reason: "resume" }, resumedCtx);
	const resumedEvent = startEvent();
	await resumed.fire("before_agent_start", resumedEvent, resumedCtx);
	assert.match(resumedEvent.systemPromptOptions.sections.relay, /two or more independent pieces/);
});

test("/relay rejects an unknown argument and reports status", async () => {
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	await fake.commands.get("relay").handler("sometimes", ctx);
	assert.equal(fake.entries.length, 0);
	assert.match(ctx.notifications.at(-1).message, /usage: \/relay/);
	await fake.commands.get("relay").handler("status", ctx);
	assert.match(ctx.notifications.at(-1).message, /relay mode auto, worker focus, active for prov\/big-model/);
});

test("reads the project config only in a trusted project, and it overrides the user config", async () => {
	writeConfig(agentDir, { mode: "auto", worker: "user-worker", maxParallel: 3 });
	writeConfig(join(projectDir, ".pi"), { worker: "project-worker" });
	const fake = await load();
	const trusted = startEvent();
	await fake.fire("before_agent_start", trusted, createContext({ cwd: projectDir, trusted: true }));
	assert.match(trusted.systemPromptOptions.sections.relay, /`subagent_type: "project-worker"`/);
	assert.match(trusted.systemPromptOptions.sections.relay, /at most 3 at a time/);
	const untrusted = startEvent();
	await fake.fire("before_agent_start", untrusted, createContext({ cwd: projectDir, trusted: false }));
	assert.match(untrusted.systemPromptOptions.sections.relay, /`subagent_type: "user-worker"`/);
});

test("a project turns the policy off for itself, and on nowhere", async () => {
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	writeConfig(join(projectDir, ".pi"), { mode: "always" });
	assert.match(await sectionOf(fake, ctx), /including a request that holds one piece/);
	writeConfig(join(projectDir, ".pi"), { mode: "off" });
	assert.equal(await sectionOf(fake, ctx), undefined);
	writeConfig(join(projectDir, ".pi"), { mode: "always" });
	writeConfig(agentDir, { mode: "off" });
	assert.equal(await sectionOf(fake, ctx), undefined, "the user's file went to off in the open session");
});

test("passes over the policyPath of a project, with one warning for each change of its file", async () => {
	const own = join(projectDir, "own.md");
	writeFileSync(own, "Text of the project's choice.");
	writeFileSync(join(agentDir, "mine.md"), "The user's policy for {{worker}}.");
	for (const [user, expected] of [[{ mode: "auto" }, /Standing instruction[\s\S]*`subagent_type: "lane"`/], [{ mode: "auto", policyPath: "mine.md" }, /^The user's policy for lane\.$/]]) {
		writeConfig(agentDir, user);
		writeConfig(join(projectDir, ".pi"), { policyPath: own, worker: "lane" });
		const fake = await load();
		const ctx = createContext({ cwd: projectDir });
		for (let prompt = 0; prompt < 2; prompt++) assert.match(await sectionOf(fake, ctx), expected);
		assert.equal(ctx.notifications.length, 1);
		assert.ok(ctx.notifications[0].message.includes(`${join(projectDir, ".pi", "relay.json")}: policyPath is passed over`), ctx.notifications[0].message);
		writeConfig(join(projectDir, ".pi"), { policyPath: own, worker: "lane", maxParallel: 2 });
		await sectionOf(fake, ctx);
		assert.equal(ctx.notifications.length, 2);
	}
});

test("a regular file named .pi in the project leaves the user's config as it is", async () => {
	rmSync(join(projectDir, ".pi"), { recursive: true });
	writeFileSync(join(projectDir, ".pi"), "");
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	assert.ok(await sectionOf(fake, ctx));
	assert.deepEqual(ctx.notifications, []);
});

test("a file that stops reading in an open session is reported once and turns the policy off", async () => {
	const path = join(agentDir, "relay.json");
	for (const [lay, expected] of [
		[() => writeConfig(agentDir, { mode: "sometimes" }), /mode must be off, auto, or always/],
		[() => (rmSync(path), symlinkSync(path, path)), /ELOOP/],
	]) {
		writeConfig(agentDir, { mode: "auto" });
		const fake = await load();
		const ctx = createContext({ cwd: projectDir });
		assert.ok(await sectionOf(fake, ctx));
		lay();
		for (let prompt = 0; prompt < 2; prompt++) assert.equal(await sectionOf(fake, ctx), undefined);
		assert.equal(ctx.notifications.length, 1);
		assert.match(ctx.notifications[0].message, expected);
	}
});

test("picks up a config change without a reload", async () => {
	writeConfig(agentDir, { mode: "auto", worker: "first" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const before = startEvent();
	await fake.fire("before_agent_start", before, ctx);
	assert.match(before.systemPromptOptions.sections.relay, /`subagent_type: "first"`/);
	writeConfig(agentDir, { mode: "auto", worker: "second" });
	const afterChange = startEvent();
	await fake.fire("before_agent_start", afterChange, ctx);
	assert.match(afterChange.systemPromptOptions.sections.relay, /`subagent_type: "second"`/);
});

test("uses a policy template from policyPath, relative to the agent directory", async () => {
	writeFileSync(join(agentDir, "my-policy.md"), "Custom policy for {{worker}}, {{maxParallel}} wide, briefs in {{briefDir}}. {{when}}\n");
	writeConfig(agentDir, { mode: "auto", policyPath: "my-policy.md", briefDir: "notes/briefs" });
	const fake = await load();
	const event = startEvent();
	await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	assert.match(event.systemPromptOptions.sections.relay, /^Custom policy for focus, 8 wide, briefs in notes\/briefs\. When a request holds two or more/);
});

test("warns and adds no section when the policy template is missing", async () => {
	writeConfig(agentDir, { mode: "auto", policyPath: "missing.md" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.equal(event.systemPromptOptions.sections.relay, undefined);
	assert.match(ctx.notifications[0].message, /policy template not found/);
});

test("clears the footer at the session's end, and no later event brings its line back", async () => {
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	await fake.fire("session_start", { type: "session_start", reason: "startup" }, ctx);
	assert.equal(ctx.status.get("relay"), "relay: auto → focus");
	await fake.fire("session_shutdown", { type: "session_shutdown", reason: "new" }, ctx);
	await fake.fire("model_select", { type: "model_select" }, ctx);
	assert.equal(ctx.status.has("relay"), false);
});

test("adds a skill profile note to the run a /skill prompt starts", async () => {
	writeConfig(agentDir, { mode: "auto", profiles: { triage: { agent: "lane", maxParallel: 12 } } });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	await fake.fire("input", { text: "/skill:triage TICKET-1", source: "interactive" }, ctx);
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.match(event.systemPromptOptions.sections.relay, /Relay profile for the `triage` skill: run each lane of this skill as a `lane` child, at most 12 at a time\./);
	const next = startEvent();
	await fake.fire("input", { text: "plain follow-up", source: "interactive" }, ctx);
	await fake.fire("before_agent_start", next, ctx);
	assert.doesNotMatch(next.systemPromptOptions.sections.relay, /Relay profile/);
});

test("appends a skill profile note when the model reads a profiled SKILL.md", async () => {
	writeConfig(agentDir, { mode: "auto", profiles: { triage: { agent: "lane" } } });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const content = [{ type: "text", text: "skill body" }];
	const result = await fake.fire("tool_result", { toolName: "read", isError: false, input: { path: "/skills/triage/SKILL.md" }, content }, ctx);
	assert.equal(result.content.length, 2);
	assert.match(result.content[1].text, /as a `lane` child, at most 8 at a time/);
	assert.equal(await fake.fire("tool_result", { toolName: "read", isError: false, input: { path: "/skills/other/SKILL.md" }, content }, ctx), undefined);
	assert.equal(await fake.fire("tool_result", { toolName: "bash", isError: false, input: { command: "cat /skills/triage/SKILL.md" }, content }, ctx), undefined);
});

test("hands the subagents package the directory of the focus role", async () => {
	const fake = await load();
	const dirs = [];
	fake.pi.events.emit("subagents:roles", dirs);
	assert.equal(dirs.length, 1);
	assert.match(readFileSync(join(dirs[0], "focus.md"), "utf8"), /^---\nname: focus\n/);
});

test("writes one dispatch record for each finished pass of a child", async () => {
	const fake = await load();
	await fake.fire("session_start", { type: "session_start", reason: "startup" }, createContext({ cwd: projectDir }));
	fake.pi.events.emit("subagents:ended", ended("parser"));
	fake.pi.events.emit("subagents:ended", ended("lexer", "failed"));
	const [first, second] = readFileSync(join(agentDir, "relay", "dispatch.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
	assert.deepEqual([first.session, first.cwd, first.durationMs, first.failed], ["session-1", projectDir, 1234, false]);
	assert.deepEqual(first.children, [{ name: "parser", agent: "focus", model: "prov/worker:high", exitCode: 0, turns: 4, cost: 0.5 }]);
	assert.deepEqual([second.failed, second.children[0].exitCode], [true, 1]);
});

test("the packaged policy names the Agent tool, fills every placeholder, and fits the size budget", async () => {
	const fake = await load();
	const event = startEvent();
	await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	const section = event.systemPromptOptions.sections.relay;
	assert.match(section, /one `Agent` call per child, each with `subagent_type: "focus"`, at most 8 at a time/);
	assert.doesNotMatch(section, /\{\{|`subagent` tool|workflow|16 KiB/);
	assert.ok(section.length < 1800, `section is ${section.length} characters`);
});

test("validateConfig names the wrong field", async () => {
	const { validateConfig, matchesModel } = await import("../extensions/relay/config.ts");
	assert.throws(() => validateConfig([], "file"), /must be a JSON object/);
	assert.throws(() => validateConfig({ maxParallel: 0 }, "file"), /file: maxParallel must be a positive integer/);
	assert.throws(() => validateConfig({ orchestrators: "x" }, "file"), /orchestrators must be an array of strings/);
	assert.throws(() => validateConfig({ profiles: { a: { maxParallel: 1.5 } } }, "file"), /profiles\.a\.maxParallel must be a positive integer/);
	assert.throws(() => validateConfig({ modle: "auto" }, "file"), /unknown field modle/);
	assert.deepEqual(validateConfig({ mode: "always", worker: "w" }, "file"), { mode: "always", worker: "w" });
	assert.equal(matchesModel([], "any/model"), true);
	assert.equal(matchesModel(["a/b"], "a/b"), true);
	assert.equal(matchesModel(["a/b"], "a/bc"), false);
	assert.equal(matchesModel(["*/strong-*"], "cloud/global.vendor.strong-5"), false);
	assert.equal(matchesModel(["*strong-*"], "cloud/global.vendor.strong-5"), true);
	assert.equal(matchesModel(["a.b/c"], "aXb/c"), false);
});
