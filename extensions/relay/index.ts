import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { ConfigLoader, matchesModel, type RelayConfig, type RelayMode } from "./config.ts";
import { profileNote, renderPolicy, TemplateCache } from "./policy.ts";

/**
 * pi-relay adds one section to the system prompt of a session whose model
 * matches the configured orchestrator patterns. The section authorizes
 * delegation through the `Agent` tool of the subagents package, states when to split a request, and
 * defines the brief each child receives. The session's model reads the
 * section and chooses which pieces to delegate. The extension makes no model
 * call. Where nothing turned the policy on in a session, it changes nothing there:
 * the prompt, the tools, the roles and the footer stay as they are, and no record
 * is written.
 */

const SECTION = "relay";
const MODE_ENTRY = "relay-mode";
const MODES: readonly RelayMode[] = ["off", "auto", "always"];
const TOOL = "Agent";
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGED_TEMPLATE = join(HERE, "policy.md");
const AGENTS_DIR = join(HERE, "..", "..", "agents");

/** Where the copy of this extension that a reload ends leaves a word for the next one. */
const GIVEN = Symbol.for("pi-relay.given");
const slots = globalThis as { [GIVEN]?: string };

/** What the config of a session depends on. The events of the subagents package carry no context, so the last one is kept. */
interface Place {
	cwd: string;
	trusted: boolean;
	sessions: ExtensionContext["sessionManager"];
}

/** The mode that `/relay` chose last on the current branch of the session. */
function chosenMode(sessions: Place["sessions"]): RelayMode | undefined {
	let chosen: RelayMode | undefined;
	for (const entry of sessions.getBranch()) {
		if (entry.type !== "custom" || entry.customType !== MODE_ENTRY) continue;
		const mode = (entry.data as { mode?: RelayMode } | undefined)?.mode;
		if (mode && MODES.includes(mode)) chosen = mode;
	}
	return chosen;
}

/** The fields this extension reads from the subagents package's `subagents:ended` event. */
interface Ended {
	name: string;
	role: string;
	state: "done" | "failed" | "stopped";
	model: string;
	effort: string;
	cwd: string;
	durationMs: number;
	turns: number;
	cost: number;
}

export default function relay(pi: ExtensionAPI) {
	// A child session runs one piece and receives no policy section.
	if (process.env.PI_SUBAGENT_CHILD === "1") return;

	const agentDir = getAgentDir();
	const notices: string[] = [];
	const configs = new ConfigLoader((message) => notices.push(message));
	const templates = new TemplateCache();
	/** Skill named by a `/skill:<name>` prompt, applied to the run that prompt starts. */
	let pendingSkill: string | undefined;

	let place: Place | undefined;
	/** Whether the footer holds a line of this extension. */
	let shown = false;

	/** The config files, with the mode that `/relay` chose in the session ahead of theirs. */
	function readConfig({ cwd, trusted, sessions }: Place): RelayConfig {
		const config = configs.load(agentDir, cwd, trusted);
		return { ...config, mode: chosenMode(sessions) ?? config.mode };
	}
	const loadConfig = (ctx: ExtensionContext): RelayConfig => readConfig((place = { cwd: ctx.cwd, trusted: ctx.isProjectTrusted(), sessions: ctx.sessionManager }));
	const modelName = (ctx: ExtensionContext): string => (ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "");
	const hasAgentTool = (): boolean => pi.getAllTools().some((tool) => tool.name === TOOL);

	/** Why the policy is inactive, or undefined when it applies to this session. */
	function inactiveReason(ctx: ExtensionContext, config: RelayConfig): string | undefined {
		if (config.mode === "off") return "off";
		if (!hasAgentTool()) return "subagents is not loaded";
		if (!matchesModel(config.orchestrators, modelName(ctx))) return "model is not an orchestrator";
		return undefined;
	}

	function showStatus(ctx: ExtensionContext, config: RelayConfig) {
		if (!ctx.hasUI) return;
		const reason = inactiveReason(ctx, config);
		if (reason === "off" && !shown) return;
		shown = reason !== "off";
		ctx.ui.setStatus(SECTION, reason === "off" ? undefined : reason ? `relay: ${reason}` : `relay: ${config.mode} → ${config.worker}`);
	}

	/**
	 * The session in which the policy was on when a lookup asked for the role. The subagents package looks a role up again when a pass that waited starts
	 * and when a child goes on, so the role stays while pi has that session open. A reload hands the word on, since the waiting passes outlive it too, and
	 * that package can start them in its own `session_start`, ahead of the one below.
	 */
	let given = slots[GIVEN];
	delete slots[GIVEN];
	pi.events.on("subagents:roles", (dirs) => {
		const id = place?.sessions.getSessionId();
		if (place && readConfig(place).mode !== "off") given = id;
		if (given !== undefined && (id === undefined || id === given)) (dirs as string[]).push(AGENTS_DIR);
	});

	/** Passes that ended ahead of `session_start`: the subagents package tells of them in its own handler of that event. */
	const early: Ended[] = [];
	pi.on("session_start", async (_event, ctx) => {
		showStatus(ctx, loadConfig(ctx));
		for (const ended of early.splice(0)) record(ended);
	});
	pi.on("session_tree", async (_event, ctx) => showStatus(ctx, loadConfig(ctx)));
	pi.on("model_select", async (_event, ctx) => showStatus(ctx, loadConfig(ctx)));
	// A client can keep the footer of a session for the next one.
	pi.on("session_shutdown", async (event, ctx) => {
		if (event.reason === "reload" && given !== undefined) slots[GIVEN] = given;
		if (shown) ctx.ui.setStatus(SECTION, undefined);
		shown = false;
	});

	pi.on("input", async (event) => {
		pendingSkill = /^\/skill:([\w.-]+)/.exec(event.text)?.[1];
		return { action: "continue" };
	});

	pi.on("before_agent_start", async (event, ctx) => {
		const config = loadConfig(ctx);
		const skill = pendingSkill;
		pendingSkill = undefined;
		for (const notice of notices.splice(0)) if (ctx.hasUI) ctx.ui.notify(`relay: ${notice}`, "warning");
		showStatus(ctx, config);
		const sections = event.systemPromptOptions.sections;
		// pi begins each run with sections of its own, so the one of an earlier run is gone by itself.
		if (inactiveReason(ctx, config)) return;
		const mode = config.mode as Exclude<RelayMode, "off">;
		const templatePath = config.policyPath ? (isAbsolute(config.policyPath) ? config.policyPath : join(agentDir, config.policyPath)) : PACKAGED_TEMPLATE;
		let text: string;
		try {
			text = renderPolicy(templates.read(templatePath), config, mode);
		} catch (error) {
			if (ctx.hasUI) ctx.ui.notify(`relay: ${error instanceof Error ? error.message : String(error)}`, "warning");
			return;
		}
		const profile = skill ? config.profiles[skill] : undefined;
		const section = profile && skill ? `${text}\n\n${profileNote(skill, profile, config)}` : text;
		sections[SECTION] = section;
		// The policy text names the `Agent` tool, so that tool is declared from this run on.
		const active = pi.getActiveTools();
		if (!active.includes(TOOL)) pi.setActiveTools([...active, TOOL]);
		// Appending the section to event.systemPrompt preserves an earlier handler's replacement text.
		if (!event.systemPrompt.includes(section)) {
			return { systemPrompt: `${event.systemPrompt}\n\n<${SECTION}>\n${section}\n</${SECTION}>` };
		}
	});

	// When the model reads the SKILL.md of a profiled skill, the profile note is appended to that tool result.
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read" || event.isError) return;
		const path = (event.input as { path?: string } | undefined)?.path;
		if (!path || basename(path) !== "SKILL.md") return;
		const config = loadConfig(ctx);
		const skill = basename(dirname(path));
		const profile = config.profiles[skill];
		if (!profile || inactiveReason(ctx, config)) return;
		return { content: [...event.content, { type: "text", text: `\n\n${profileNote(skill, profile, config)}` }] };
	});

	/** While the policy is on, each finished pass of a child appends one record to the dispatch log. */
	function record(ended: Ended) {
		if (!place) {
			early.push(ended);
			return;
		}
		if (readConfig(place).mode === "off") return;
		const child = { name: ended.name, agent: ended.role, model: `${ended.model}:${ended.effort}`, exitCode: ended.state === "done" ? 0 : 1, turns: ended.turns, cost: ended.cost };
		const line = { time: new Date().toISOString(), session: place.sessions.getSessionId(), cwd: ended.cwd, durationMs: ended.durationMs, failed: ended.state !== "done", children: [child] };
		try {
			mkdirSync(join(agentDir, "relay"), { recursive: true });
			appendFileSync(join(agentDir, "relay", "dispatch.jsonl"), `${JSON.stringify(line)}\n`);
		} catch {
			// A failed log write leaves the session running.
		}
	}
	pi.events.on("subagents:ended", (data) => record(data as Ended));

	pi.registerCommand("relay", {
		description: "Set or show the relay mode: off, auto, always, status",
		getArgumentCompletions: (prefix: string) => {
			const items = [...MODES, "status"].filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const choice = args.trim();
			if (MODES.includes(choice as RelayMode)) pi.appendEntry(MODE_ENTRY, { mode: choice });
			else if (choice !== "" && choice !== "status") {
				ctx.ui.notify("usage: /relay off | auto | always | status", "warning");
				return;
			}
			const config = loadConfig(ctx);
			showStatus(ctx, config);
			const reason = inactiveReason(ctx, config);
			ctx.ui.notify(`relay mode ${config.mode}, worker ${config.worker}, ${reason ? `inactive: ${reason}` : `active for ${modelName(ctx)}`}`, "info");
		},
	});
}
