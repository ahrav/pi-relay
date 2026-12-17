import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { ConfigLoader, matchesModel, type RelayConfig, type RelayMode } from "./config.ts";
import { profileNote, renderPolicy, TemplateCache } from "./policy.ts";

/**
 * pi-relay adds one section to the system prompt of a session whose model
 * matches the configured orchestrator patterns. The section authorizes
 * delegation through the `subagent` tool, states when to split a request, and
 * defines the brief each child receives. The session's model reads the
 * section and chooses which pieces to delegate. The extension makes no model
 * call.
 */

const SECTION = "relay";
const MODE_ENTRY = "relay-mode";
const MODES: readonly RelayMode[] = ["off", "auto", "always"];
const PACKAGED_TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "policy.md");

interface ChildRecord {
	agent?: string;
	model?: string;
	exitCode?: number;
	turns?: number;
	cost?: number;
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

	const loadConfig = (ctx: ExtensionContext): RelayConfig => configs.load(agentDir, ctx.cwd, ctx.isProjectTrusted());
	const effectiveMode = (config: RelayConfig): RelayMode => sessionMode ?? config.mode;
	const modelName = (ctx: ExtensionContext): string => (ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "");
	const hasSubagentTool = (): boolean => pi.getAllTools().some((tool) => tool.name === "subagent");

	/** Why the policy is inactive, or undefined when it applies to this session. */
	function inactiveReason(ctx: ExtensionContext, config: RelayConfig): string | undefined {
		if (effectiveMode(config) === "off") return "off";
		if (!hasSubagentTool()) return "pi-subagents is not loaded";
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

	pi.on("session_start", async (_event, ctx) => {
		restoreMode(ctx);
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
			text = renderPolicy(templates.read(templatePath), config, mode);
		} catch (error) {
			if (ctx.hasUI) ctx.ui.notify(`relay: ${error instanceof Error ? error.message : String(error)}`, "warning");
			delete sections[SECTION];
			return;
		}
		const profile = skill ? config.profiles[skill] : undefined;
		const section = profile && skill ? `${text}\n\n${profileNote(skill, profile, config)}` : text;
		sections[SECTION] = section;
		// The policy text names the `subagent` tool, so that tool is declared for this run.
		const active = pi.getActiveTools();
		if (!active.includes("subagent")) pi.setActiveTools([...active, "subagent"]);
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

	// Each finished `subagent` call that reports children appends one record to the dispatch log.
	pi.on("tool_execution_end", async (event, ctx) => {
		if (event.toolName !== "subagent") return;
		const results = (event.result?.details?.results ?? []) as Array<{ agent?: string; model?: string; exitCode?: number; usage?: { turns?: number; cost?: number } }>;
		if (results.length === 0) return;
		const children: ChildRecord[] = results.map((child) => ({ agent: child.agent, model: child.model, exitCode: child.exitCode, turns: child.usage?.turns, cost: child.usage?.cost }));
		const record = { time: new Date().toISOString(), session: ctx.sessionManager.getSessionId(), cwd: ctx.cwd, durationMs: event.durationMs, failed: event.isError, children };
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
