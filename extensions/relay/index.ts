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
 * call. While the mode is `off`, the default, the session keeps its prompt and
 * its tools, and no record is written.
 */

const SECTION = "relay";
const MODE_ENTRY = "relay-mode";
/** Marks in the session that this extension activated the `Agent` tool, or took it out again. */
const TOOL_ENTRY = "relay-tool";
const MODES: readonly RelayMode[] = ["off", "auto", "always"];
const TOOL = "Agent";
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGED_TEMPLATE = join(HERE, "policy.md");
const AGENTS_DIR = join(HERE, "..", "..", "agents");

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
	/** Mode chosen with /relay in this session. It overrides the config's mode. */
	let sessionMode: RelayMode | undefined;
	/** Skill named by a `/skill:<name>` prompt, applied to the run that prompt starts. */
	let pendingSkill: string | undefined;

	/** Whether this extension activated the `Agent` tool in this session. */
	let activated = false;

	const loadConfig = (ctx: ExtensionContext): RelayConfig => configs.load(agentDir, ctx.cwd, ctx.isProjectTrusted());
	const effectiveMode = (config: RelayConfig): RelayMode => sessionMode ?? config.mode;
	const modelName = (ctx: ExtensionContext): string => (ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "");
	const hasAgentTool = (): boolean => pi.getAllTools().some((tool) => tool.name === TOOL);

	/** Why the policy is inactive, or undefined when it applies to this session. */
	function inactiveReason(ctx: ExtensionContext, config: RelayConfig): string | undefined {
		if (effectiveMode(config) === "off") return "off";
		if (!hasAgentTool()) return "subagents is not loaded";
		if (!matchesModel(config.orchestrators, modelName(ctx))) return "model is not an orchestrator";
		return undefined;
	}

	function showStatus(ctx: ExtensionContext, config: RelayConfig) {
		if (!ctx.hasUI) return;
		const reason = inactiveReason(ctx, config);
		ctx.ui.setStatus(SECTION, reason === "off" ? undefined : reason ? `relay: ${reason}` : `relay: ${effectiveMode(config)} → ${config.worker}`);
	}

	function restore(ctx: ExtensionContext) {
		sessionMode = undefined;
		activated = false;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "custom") continue;
			if (entry.customType === TOOL_ENTRY) activated = (entry.data as { activated?: boolean } | undefined)?.activated === true;
			if (entry.customType !== MODE_ENTRY) continue;
			const mode = (entry.data as { mode?: RelayMode } | undefined)?.mode;
			if (mode && MODES.includes(mode)) sessionMode = mode;
		}
	}

	// The subagents package asks for role directories each time it looks up a role.
	pi.events.on("subagents:roles", (dirs) => {
		(dirs as string[]).push(AGENTS_DIR);
	});

	/** The context of this session. The events of the subagents package carry none. */
	let session: ExtensionContext | undefined;
	/** Passes that ended ahead of `session_start`: the subagents package tells of them in its own handler of that event. */
	const early: Ended[] = [];
	pi.on("session_start", async (_event, ctx) => {
		session = ctx;
		restore(ctx);
		for (const ended of early.splice(0)) record(ended, ctx);
		showStatus(ctx, loadConfig(ctx));
	});
	pi.on("session_tree", async (_event, ctx) => {
		restore(ctx);
		showStatus(ctx, loadConfig(ctx));
	});
	pi.on("model_select", async (_event, ctx) => showStatus(ctx, loadConfig(ctx)));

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
		if (inactiveReason(ctx, config)) return release();
		const mode = effectiveMode(config) as Exclude<RelayMode, "off">;
		const templatePath = config.policyPath ? (isAbsolute(config.policyPath) ? config.policyPath : join(agentDir, config.policyPath)) : PACKAGED_TEMPLATE;
		let text: string;
		try {
			text = renderPolicy(templates.read(templatePath), config, mode);
		} catch (error) {
			if (ctx.hasUI) ctx.ui.notify(`relay: ${error instanceof Error ? error.message : String(error)}`, "warning");
			return release();
		}
		const profile = skill ? config.profiles[skill] : undefined;
		const section = profile && skill ? `${text}\n\n${profileNote(skill, profile, config)}` : text;
		sections[SECTION] = section;
		// The policy text names the `Agent` tool, so that tool is declared while the policy is on.
		const active = pi.getActiveTools();
		if (!active.includes(TOOL)) {
			pi.setActiveTools([...active, TOOL]);
			pi.appendEntry(TOOL_ENTRY, { activated: (activated = true) });
		}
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

	/** Takes the `Agent` tool out again where this extension activated it. */
	function release() {
		if (!activated) return;
		pi.setActiveTools(pi.getActiveTools().filter((name) => name !== TOOL));
		pi.appendEntry(TOOL_ENTRY, { activated: (activated = false) });
	}

	/** While the policy is on, each finished pass of a child appends one record to the dispatch log. */
	function record(ended: Ended, ctx: ExtensionContext) {
		if (effectiveMode(loadConfig(ctx)) === "off") return;
		const child = { name: ended.name, agent: ended.role, model: `${ended.model}:${ended.effort}`, exitCode: ended.state === "done" ? 0 : 1, turns: ended.turns, cost: ended.cost };
		const line = { time: new Date().toISOString(), session: ctx.sessionManager.getSessionId(), cwd: ended.cwd, durationMs: ended.durationMs, failed: ended.state !== "done", children: [child] };
		try {
			mkdirSync(join(agentDir, "relay"), { recursive: true });
			appendFileSync(join(agentDir, "relay", "dispatch.jsonl"), `${JSON.stringify(line)}\n`);
		} catch {
			// A failed log write leaves the session running.
		}
	}
	pi.events.on("subagents:ended", (data) => {
		if (session) record(data as Ended, session);
		else early.push(data as Ended);
	});

	pi.registerCommand("relay", {
		description: "Set or show the relay mode: off, auto, always, status",
		getArgumentCompletions: (prefix: string) => {
			const items = [...MODES, "status"].filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const choice = args.trim();
			const config = loadConfig(ctx);
			if (MODES.includes(choice as RelayMode)) {
				sessionMode = choice as RelayMode;
				pi.appendEntry(MODE_ENTRY, { mode: sessionMode });
			} else if (choice !== "" && choice !== "status") {
				ctx.ui.notify("usage: /relay off | auto | always | status", "warning");
				return;
			}
			showStatus(ctx, config);
			const reason = inactiveReason(ctx, config);
			ctx.ui.notify(`relay mode ${effectiveMode(config)}, worker ${config.worker}, ${reason ? `inactive: ${reason}` : `active for ${modelName(ctx)}`}`, "info");
		},
	});
}
