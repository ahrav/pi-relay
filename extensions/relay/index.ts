import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir, hasTrustRequiringProjectResources, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { ConfigLoader, matchesModel, type RelayConfig, type RelayMode } from "./config.ts";
import { profileNote, readTemplate, renderPolicy } from "./policy.ts";

/**
 * pi-relay adds one section to the system prompt of a session whose model
 * matches the configured orchestrator patterns. The section authorizes
 * delegation through the `Agent` tool of the subagents package, states when to split a request, and
 * defines the brief each child receives. The session's model reads the
 * section and chooses which pieces to delegate. The extension makes no model
 * call.
 */

const SECTION = "relay";
const MODE_ENTRY = "relay-mode";
const MODES: readonly RelayMode[] = ["off", "auto", "always"];
const TOOL = "Agent";
/** The packaged role, and the session entry that says a child of that role was put in line. */
const ROLE = "focus";
const CHILD_ENTRY = "relay-child";
const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGED_TEMPLATE = join(HERE, "policy.md");
const AGENTS_DIR = join(HERE, "..", "..", "agents");

/** The directories of the `subagents:roles` event. `ctx` is the session that looks a role up, and comes ahead of this extension's own `session_start`. */
type RoleDirs = string[] & { readonly ctx?: ExtensionContext };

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
	/** Mode chosen with /relay in this session. It overrides the config's mode. */
	let sessionMode: RelayMode | undefined;
	/** Skill named by a `/skill:<name>` prompt, applied to the run that prompt starts. */
	let pendingSkill: string | undefined;

	/** The session of this copy, from its `session_start` or from a role lookup ahead of that. */
	let session: ExtensionContext | undefined;
	let sessionId = "";
	/** Whether pi had a reason to ask for trust in the project when the session began. Its yes is then a word of the user. */
	let asked = false;

	const loadConfig = (ctx: ExtensionContext): RelayConfig =>
		configs.load(agentDir, { cwd: ctx.cwd, trusted: ctx.isProjectTrusted(), approved: () => asked || new ProjectTrustStore(agentDir).get(ctx.cwd) === true });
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

	function restoreMode(ctx: ExtensionContext) {
		sessionMode = undefined;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "custom" || entry.customType !== MODE_ENTRY) continue;
			const mode = (entry.data as { mode?: RelayMode } | undefined)?.mode;
			if (mode && MODES.includes(mode)) sessionMode = mode;
		}
	}

	function begin(ctx: ExtensionContext) {
		session = ctx;
		sessionId = ctx.sessionManager.getSessionId();
		asked = hasTrustRequiringProjectResources(ctx.cwd);
		restoreMode(ctx);
	}

	/** Whether the session has a child of the packaged role, by this extension's entry or by the record that the subagents package keeps of each child. */
	const hasChild = (ctx: ExtensionContext): boolean =>
		ctx.sessionManager.getEntries().some((entry) => entry.type === "custom" && (entry.customType === CHILD_ENTRY || entry.customType === "subagents") && (entry.data as { role?: string } | undefined)?.role === ROLE);

	// The subagents package asks for role directories each time it looks up a role: for a new child, and again when a child leaves the line or goes on.
	// So with the mode at off the role stays in a session that has a child of that role, and is absent from any other.
	pi.events.on("subagents:roles", (data) => {
		const dirs = data as RoleDirs;
		if (!session && dirs.ctx) begin(dirs.ctx);
		if (session && effectiveMode(loadConfig(session)) === "off" && !hasChild(session)) return;
		dirs.push(AGENTS_DIR);
	});

	// A child in line has no record of the subagents package yet, and a reload can come before it starts.
	pi.events.on("subagents:begun", (data) => {
		if ((data as { role: string }).role === ROLE && session && !hasChild(session)) pi.appendEntry(CHILD_ENTRY, { role: ROLE });
	});

	pi.on("session_start", async (_event, ctx) => {
		begin(ctx);
		showStatus(ctx, loadConfig(ctx));
	});
	pi.on("session_tree", async (_event, ctx) => {
		restoreMode(ctx);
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
		if (inactiveReason(ctx, config)) {
			delete sections[SECTION];
			return;
		}
		const mode = effectiveMode(config) as Exclude<RelayMode, "off">;
		const templatePath = config.policyPath ? (isAbsolute(config.policyPath) ? config.policyPath : join(agentDir, config.policyPath)) : PACKAGED_TEMPLATE;
		let text: string;
		try {
			text = renderPolicy(readTemplate(templatePath), config, mode);
		} catch (error) {
			if (ctx.hasUI) ctx.ui.notify(`relay: ${error instanceof Error ? error.message : String(error)}`, "warning");
			delete sections[SECTION];
			return;
		}
		const profile = skill ? config.profiles[skill] : undefined;
		const section = profile && skill ? `${text}\n\n${profileNote(skill, profile, config)}` : text;
		sections[SECTION] = section;
		// The policy text names the `Agent` tool, so that tool is declared for this run.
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
		const path = (event.input as { path?: unknown } | undefined)?.path;
		// A `read` tool of another extension can take a list of paths.
		if (typeof path !== "string" || basename(path) !== "SKILL.md") return;
		const config = loadConfig(ctx);
		const skill = basename(dirname(path));
		const profile = config.profiles[skill];
		if (!profile || inactiveReason(ctx, config)) return;
		return { content: [...event.content, { type: "text", text: `\n\n${profileNote(skill, profile, config)}` }] };
	});

	// Each pass of a child that finishes while the mode is not off appends one record to the dispatch log.
	pi.events.on("subagents:ended", (data) => {
		if (session && effectiveMode(loadConfig(session)) === "off") return;
		const ended = data as Ended;
		const child = { name: ended.name, agent: ended.role, model: `${ended.model}:${ended.effort}`, exitCode: ended.state === "done" ? 0 : 1, turns: ended.turns, cost: ended.cost };
		const record = { time: new Date().toISOString(), session: sessionId, cwd: ended.cwd, durationMs: ended.durationMs, failed: ended.state !== "done", children: [child] };
		try {
			mkdirSync(join(agentDir, "relay"), { recursive: true });
			appendFileSync(join(agentDir, "relay", "dispatch.jsonl"), `${JSON.stringify(record)}\n`);
		} catch {
			// A failed log write leaves the session running.
		}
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
