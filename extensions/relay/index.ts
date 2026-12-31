import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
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

/** A session, as a context shows it. Each read of a context answers for that moment, so the trust of the project and the branch are read when they count. */
type Session = Pick<ExtensionContext, "cwd" | "isProjectTrusted" | "sessionManager">;

/** What the event `subagents:roles` carries: the directories with role files, and the session that asks for a role. */
type RoleDirs = string[] & { readonly ctx?: Session };

/** The id of each session that was given the role, by its manager. It lies outside this file's copy, since a reload brings a new copy to the same session. */
const GIVEN = Symbol.for("pi-relay.sessions-with-the-role");
const slots = globalThis as { [GIVEN]?: WeakMap<Session["sessionManager"], string> };
const given = (slots[GIVEN] ??= new WeakMap());

/** What `/relay` leaves in the session. `from` is the mode that held until then, and an entry of a version ahead of this one has none. */
interface Choice {
	mode?: RelayMode;
	from?: RelayMode;
}

/** The mode that `/relay` chose last on the current branch of the session. */
function chosenMode({ sessionManager }: Session): RelayMode | undefined {
	let chosen: RelayMode | undefined;
	for (const entry of sessionManager.getBranch()) {
		if (entry.type !== "custom" || entry.customType !== MODE_ENTRY) continue;
		const mode = (entry.data as Choice | undefined)?.mode;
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

	// A program can name the directory by a relative path and change its own working directory later.
	const agentDir = resolve(getAgentDir());
	const notices: string[] = [];
	const configs = new ConfigLoader((message) => notices.push(message));
	const templates = new TemplateCache();
	/** Skill named by a `/skill:<name>` prompt, applied to the run that prompt starts. */
	let pendingSkill: string | undefined;

	/** The session of this copy, for the events of the subagents package that name none. A lookup that names its session tells it ahead of the first handler. */
	let session: Session | undefined;
	/** Whether a handler told it. Until then a lookup can be one of another session, on an event bus that both use. */
	let sure = false;
	/** The user interface whose footer holds a line of this extension. A program can give a session another one. */
	let shownOn: ExtensionContext["ui"] | undefined;
	/** Whether the session of this copy ends. A later handler of that event can still choose a model. */
	let closed = false;

	/** The config files, with the mode that `/relay` chose in the session ahead of theirs. */
	const readConfig = (from: Session): RelayConfig => configs.load(agentDir, from.cwd, from.isProjectTrusted(), chosenMode(from));
	/** Tells this copy its session, at the begin of each handler. What came ahead of the first one goes over to that session, in its order. */
	function know(ctx: ExtensionContext) {
		session = ctx;
		if (sure) return;
		sure = true;
		if (unnamed || has(early, ctx)) give(given, ctx);
		for (const ended of waiting.splice(0)) record(ended);
	}
	function loadConfig(ctx: ExtensionContext): RelayConfig {
		know(ctx);
		return readConfig(ctx);
	}
	const modelName = (ctx: ExtensionContext): string => (ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "");
	const hasAgentTool = (): boolean => pi.getAllTools().some((tool) => tool.name === TOOL);

	/** Why the policy is inactive, or undefined when it applies to this session. */
	function inactiveReason(ctx: ExtensionContext, config: RelayConfig): string | undefined {
		if (config.mode === "off") return "off";
		if (!hasAgentTool()) return "subagents is not loaded";
		if (!matchesModel(config.orchestrators, modelName(ctx))) return "model is not an orchestrator";
		return undefined;
	}

	function clearStatus() {
		shownOn?.setStatus(SECTION, undefined);
		shownOn = undefined;
	}

	function showStatus(ctx: ExtensionContext, config: RelayConfig) {
		const reason = inactiveReason(ctx, config);
		if (reason === "off" || shownOn !== ctx.ui) clearStatus();
		if (!ctx.hasUI || closed || reason === "off") return;
		shownOn = ctx.ui;
		ctx.ui.setStatus(SECTION, reason ? `relay: ${reason}` : `relay: ${config.mode} → ${config.worker}`);
	}

	/**
	 * The sessions whose lookups got the role while this copy is not sure of its own session yet. Its own one goes over to `given` in `know`. So a lookup of
	 * another session on the same event bus leaves that session no word.
	 */
	const early = new WeakMap<Session["sessionManager"], string>();
	const has = (words: WeakMap<Session["sessionManager"], string>, { sessionManager }: Session) => words.get(sessionManager) === sessionManager.getSessionId();
	const give = (words: WeakMap<Session["sessionManager"], string>, { sessionManager }: Session) => void words.set(sessionManager, sessionManager.getSessionId());
	/**
	 * Whether the role stays with a session where the policy is off now. The subagents package looks a role up when a pass is asked for, and again when a
	 * pass that waited starts and when a child goes on. So a session that got the role keeps it, and so does one whose entries say that the policy was on,
	 * or can have been: a version ahead of this one gave the role in each mode and left no other word of it.
	 */
	const keeps = (from: Session): boolean =>
		has(given, from) || (!sure && has(early, from)) ||
		from.sessionManager.getEntries().some((entry) => {
			if (entry.type !== "custom" || entry.customType !== MODE_ENTRY) return false;
			const { mode, from } = (entry.data as Choice | undefined) ?? {};
			if (!mode || !MODES.includes(mode)) return false;
			return from === undefined || [mode, from].some((each) => each === "auto" || each === "always");
		});

	/** Whether a lookup that named no session, ahead of `session_start`, got the role by the word of the user's file. */
	let unnamed = false;
	// The first lookup comes in the `session_start` of the subagents package, ahead of the one below, and a pass that waited over a reload can start there.
	// A version of that package that names no session leaves the user's file as the only word at that moment.
	pi.events.on("subagents:roles", (data) => {
		const dirs = data as RoleDirs;
		if (!sure && dirs.ctx) session = dirs.ctx;
		const asking = dirs.ctx ?? session;
		// Sessions of one process can share an event bus. Each copy of this extension answers for its own.
		if (sure && asking?.sessionManager !== session?.sessionManager) return;
		if (asking) {
			if (readConfig(asking).mode !== "off") give(sure ? given : early, asking);
			if (keeps(asking)) dirs.push(AGENTS_DIR);
		} else if ((unnamed ||= configs.load(agentDir, process.cwd(), false).mode !== "off")) dirs.push(AGENTS_DIR);
	});

	/** Passes that ended ahead of each word of the session: an older version of the subagents package tells of them in its own `session_start`. */
	const waiting: Ended[] = [];
	pi.on("session_start", async (_event, ctx) => showStatus(ctx, loadConfig(ctx)));
	pi.on("session_tree", async (_event, ctx) => showStatus(ctx, loadConfig(ctx)));
	pi.on("model_select", async (_event, ctx) => showStatus(ctx, loadConfig(ctx)));
	// A reload can come ahead of `session_start`, so this can be the first handler too. A client can keep the footer of a session for the next one.
	pi.on("session_shutdown", async (_event, ctx) => {
		know(ctx);
		closed = true;
		clearStatus();
	});

	pi.on("input", async (event, ctx) => {
		know(ctx);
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
		know(ctx);
		if (event.toolName !== "read" || event.isError) return;
		// Another extension can replace `read` by a tool with a path of another form.
		const path = (event.input as { path?: unknown } | undefined)?.path;
		if (typeof path !== "string" || basename(path) !== "SKILL.md") return;
		const config = loadConfig(ctx);
		const skill = basename(dirname(path));
		const profile = config.profiles[skill];
		if (!profile || inactiveReason(ctx, config)) return;
		return { content: [...event.content, { type: "text", text: `\n\n${profileNote(skill, profile, config)}` }] };
	});

	/** While the policy is on, each finished pass of a child appends one record to the dispatch log. */
	function record(ended: Ended) {
		if (!session) {
			waiting.push(ended);
			return;
		}
		if (readConfig(session).mode === "off") return;
		const child = { name: ended.name, agent: ended.role, model: `${ended.model}:${ended.effort}`, exitCode: ended.state === "done" ? 0 : 1, turns: ended.turns, cost: ended.cost };
		const line = { time: new Date().toISOString(), session: session.sessionManager.getSessionId(), cwd: ended.cwd, durationMs: ended.durationMs, failed: ended.state !== "done", children: [child] };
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
			know(ctx);
			const choice = args.trim();
			if (MODES.includes(choice as RelayMode)) pi.appendEntry(MODE_ENTRY, { mode: choice, from: loadConfig(ctx).mode });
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
