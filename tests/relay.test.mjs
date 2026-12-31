import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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

beforeEach(() => {
	const root = mkdtempSync(join(workRoot, "relay-"));
	agentDir = join(root, "agent");
	projectDir = join(root, "project");
	mkdirSync(agentDir);
	mkdirSync(join(projectDir, ".pi"), { recursive: true });
	process.env.PI_CODING_AGENT_DIR = agentDir;
	delete process.env.PI_SUBAGENT_CHILD;
	writeConfig(agentDir, {});
});
after(() => rmSync(workRoot, { recursive: true, force: true }));

async function load(options) {
	const fake = createFakePi(options);
	const module = await import(`../extensions/relay/index.ts?load=${loads++}`);
	module.default(fake.pi);
	return fake;
}
/** The policy is on in these files unless a test names another mode. */
const writeConfig = (dir, config) => writeFileSync(join(dir, "relay.json"), JSON.stringify({ mode: "auto", ...config }));
/** Everything that a run of the extension can change in a session, behind each event that it hears. */
async function traces(fake, ctx) {
	await fake.fire("session_start", { type: "session_start", reason: "startup" }, ctx);
	await fake.fire("model_select", { type: "model_select" }, ctx);
	await fake.fire("input", { text: "/skill:triage TICKET-1", source: "interactive" }, ctx);
	const event = startEvent();
	const results = [await fake.fire("before_agent_start", event, ctx), await fake.fire("tool_result", { toolName: "read", isError: false, input: { path: "/skills/triage/SKILL.md" }, content: [] }, ctx)];
	const dirs = [];
	fake.pi.events.emit("subagents:roles", dirs);
	fake.pi.events.emit("subagents:ended", { name: "a", role: "worker", state: "done", model: "m", effort: "high", cwd: ctx.cwd, durationMs: 1, turns: 1, cost: 0 });
	return { results, prompt: event.systemPrompt, sections: event.systemPromptOptions.sections, tools: fake.activeTools(), dirs, log: existsSync(join(agentDir, "relay")), statusCalls: ctx.statusCalls };
}
const untouched = { results: [undefined, undefined], prompt: "base prompt", sections: {}, tools: ["read"], dirs: [], log: false, statusCalls: 0 };

test("leaves the session as it is while the mode is off, and without a config file", async () => {
	for (const config of [{ mode: "off", profiles: { triage: { agent: "lane" } } }, undefined]) {
		if (config) writeConfig(agentDir, config);
		else rmSync(join(agentDir, "relay.json"));
		const ctx = createContext({ cwd: projectDir });
		assert.deepEqual(await traces(await load({ tools: ["read", "Agent"], active: ["read"] }), ctx), untouched);
		assert.equal(ctx.notifications.length, 0);
	}
});

test("a config file that does not read turns the policy off and says so", async () => {
	for (const dir of [agentDir, join(projectDir, ".pi")]) {
		writeConfig(agentDir, {});
		writeFileSync(join(dir, "relay.json"), '{"mode": "off", ');
		const ctx = createContext({ cwd: projectDir });
		assert.deepEqual(await traces(await load({ tools: ["read", "Agent"], active: ["read"] }), ctx), untouched);
		assert.equal(ctx.notifications.length, 1);
		assert.match(ctx.notifications[0].message, /relay\.json.*The mode is off until this file reads\./s);
	}
});

test("/relay auto and /relay off turn the role, the records and the footer on and off", async () => {
	writeConfig(agentDir, { mode: "off" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	await fake.fire("session_start", { type: "session_start", reason: "startup" }, ctx);
	const seen = () => {
		const dirs = [];
		fake.pi.events.emit("subagents:roles", dirs);
		fake.pi.events.emit("subagents:ended", { name: "a", role: "focus", state: "done", model: "m", effort: "high", cwd: projectDir, durationMs: 1, turns: 1, cost: 0 });
		const log = join(agentDir, "relay", "dispatch.jsonl");
		return [dirs.length, existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0, ctx.status.get("relay")];
	};
	assert.deepEqual(seen(), [0, 0, undefined]);
	await fake.commands.get("relay").handler("auto", ctx);
	assert.deepEqual(seen(), [1, 1, "relay: auto → focus"]);
	await fake.commands.get("relay").handler("off", ctx);
	assert.deepEqual(seen(), [0, 1, undefined]);
});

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

test("adds no section when the Agent tool is missing", async () => {
	const fake = await load({ tools: ["read", "bash"], active: ["read", "bash"] });
	const ctx = createContext({ cwd: projectDir });
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.equal(event.systemPromptOptions.sections.relay, undefined);
	assert.equal(ctx.status.get("relay"), "relay: subagents is not loaded");
});

test("declares the Agent tool while the policy is on, and takes back only what it declared", async () => {
	for (const active of [["read", "extra"], ["read", "extra", "Agent"]]) {
		writeConfig(agentDir, {});
		const fake = await load({ tools: ["read", "Agent", "extra"], active });
		const ctx = createContext({ cwd: projectDir });
		await fake.fire("before_agent_start", startEvent(), ctx);
		assert.deepEqual(fake.activeTools(), ["read", "extra", "Agent"]);
		await fake.commands.get("relay").handler("off", ctx);
		await fake.fire("before_agent_start", startEvent(), ctx);
		assert.deepEqual(fake.activeTools(), active);
	}
});

test("applies the policy only to models that match the orchestrator patterns", async () => {
	writeConfig(agentDir, { orchestrators: ["prov/big-*", "other/*"] });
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
	writeConfig(agentDir, { mode: "off" });
	const fake = await load();
	const event = startEvent();
	event.systemPromptOptions.sections.relay = "stale";
	await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	assert.equal("relay" in event.systemPromptOptions.sections, false);
});

test("/relay sets the session mode, records it, and restores it from the branch", async () => {
	writeConfig(agentDir, { mode: "off" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	await fake.commands.get("relay").handler("always", ctx);
	assert.deepEqual(fake.entries, [{ type: "custom", customType: "relay-mode", data: { mode: "always" } }]);
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.match(event.systemPromptOptions.sections.relay, /including a request that holds one piece/);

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
	writeConfig(agentDir, { worker: "user-worker", maxParallel: 3 });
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

test("reports an invalid config once and adds no section", async () => {
	writeConfig(agentDir, { mode: "sometimes" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.equal(event.systemPromptOptions.sections.relay, undefined);
	assert.equal(ctx.notifications.length, 1);
	assert.match(ctx.notifications[0].message, /mode must be off, auto, or always/);
	await fake.fire("before_agent_start", startEvent(), ctx);
	assert.equal(ctx.notifications.length, 1);
});

test("picks up a config change without a reload", async () => {
	writeConfig(agentDir, { worker: "first" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const before = startEvent();
	await fake.fire("before_agent_start", before, ctx);
	assert.match(before.systemPromptOptions.sections.relay, /`subagent_type: "first"`/);
	writeConfig(agentDir, { worker: "second" });
	utimesSync(join(agentDir, "relay.json"), new Date(), new Date(Date.now() + 5000));
	const afterChange = startEvent();
	await fake.fire("before_agent_start", afterChange, ctx);
	assert.match(afterChange.systemPromptOptions.sections.relay, /`subagent_type: "second"`/);
});

test("uses a policy template from policyPath, relative to the agent directory", async () => {
	writeFileSync(join(agentDir, "my-policy.md"), "Custom policy for {{worker}}, {{maxParallel}} wide, briefs in {{briefDir}}. {{when}}\n");
	writeConfig(agentDir, { policyPath: "my-policy.md", briefDir: "notes/briefs" });
	const fake = await load();
	const event = startEvent();
	await fake.fire("before_agent_start", event, createContext({ cwd: projectDir }));
	assert.match(event.systemPromptOptions.sections.relay, /^Custom policy for focus, 8 wide, briefs in notes\/briefs\. When a request holds two or more/);
});

test("warns and adds no section when the policy template is missing", async () => {
	writeConfig(agentDir, { policyPath: "missing.md" });
	const fake = await load();
	const ctx = createContext({ cwd: projectDir });
	const event = startEvent();
	await fake.fire("before_agent_start", event, ctx);
	assert.equal(event.systemPromptOptions.sections.relay, undefined);
	assert.match(ctx.notifications[0].message, /policy template not found/);
});

test("adds a skill profile note to the run a /skill prompt starts", async () => {
	writeConfig(agentDir, { profiles: { triage: { agent: "lane", maxParallel: 12 } } });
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
	writeConfig(agentDir, { profiles: { triage: { agent: "lane" } } });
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
	await fake.fire("session_start", { type: "session_start", reason: "startup" }, createContext({ cwd: projectDir }));
	fake.pi.events.emit("subagents:roles", dirs);
	assert.equal(dirs.length, 1);
	assert.match(readFileSync(join(dirs[0], "focus.md"), "utf8"), /^---\nname: focus\n/);
});

test("writes one dispatch record for each finished pass of a child", async () => {
	const fake = await load();
	await fake.fire("session_start", { type: "session_start", reason: "startup" }, createContext({ cwd: projectDir }));
	const ended = { name: "parser", role: "focus", state: "done", model: "prov/worker", effort: "high", cwd: projectDir, durationMs: 1234, turns: 4, cost: 0.5 };
	fake.pi.events.emit("subagents:ended", ended);
	fake.pi.events.emit("subagents:ended", { ...ended, name: "lexer", state: "failed" });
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
