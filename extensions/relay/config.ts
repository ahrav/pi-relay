import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export type RelayMode = "off" | "auto" | "always";

export interface SkillProfile {
	/** Agent that runs each lane of this skill. Defaults to the config's worker. */
	agent?: string;
	/** Largest number of lanes to run at once for this skill. */
	maxParallel?: number;
}

export interface RelayConfig {
	/** `off` until a config file or `/relay` turns the policy on, so a session that lacks the file of its user gets no policy. */
	mode: RelayMode;
	/** Patterns over `provider/model-id`, with `*` as a wildcard. The policy applies when the session model matches one. An empty list matches every model. */
	orchestrators: string[];
	/** Name of the role that does one piece of work. */
	worker: string;
	/** Largest number of children to run at once. */
	maxParallel: number;
	/** Directory, relative to the working directory, where the orchestrator writes one brief file per piece. */
	briefDir: string;
	/** Path of a policy template that replaces the packaged one. */
	policyPath?: string;
	/** Skill name to profile. */
	profiles: Record<string, SkillProfile>;
}

export const DEFAULT_CONFIG: RelayConfig = {
	mode: "off",
	orchestrators: [],
	worker: "focus",
	maxParallel: 8,
	briefDir: ".relay",
	profiles: {},
};

const MODES: readonly string[] = ["off", "auto", "always"];

/** Checks one config file's content and returns the fields it sets. Throws with the field name on a wrong type. */
export function validateConfig(value: unknown, source: string): Partial<RelayConfig> {
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${source}: the config must be a JSON object`);
	const input = value as Record<string, unknown>;
	const out: Partial<RelayConfig> = {};
	const fail = (field: string, expected: string): never => {
		throw new Error(`${source}: ${field} must be ${expected}`);
	};
	for (const [field, entry] of Object.entries(input)) {
		switch (field) {
			case "mode":
				if (typeof entry !== "string" || !MODES.includes(entry)) fail(field, "off, auto, or always");
				out.mode = entry as RelayMode;
				break;
			case "orchestrators":
				if (!Array.isArray(entry) || entry.some((item) => typeof item !== "string")) fail(field, "an array of strings");
				out.orchestrators = entry as string[];
				break;
			case "worker":
			case "briefDir":
			case "policyPath":
				if (typeof entry !== "string" || entry === "") fail(field, "a non-empty string");
				out[field] = entry as string;
				break;
			case "maxParallel":
				if (!Number.isInteger(entry) || (entry as number) < 1) fail(field, "a positive integer");
				out.maxParallel = entry as number;
				break;
			case "profiles": {
				if (entry === null || typeof entry !== "object" || Array.isArray(entry)) fail(field, "an object");
				const profiles: Record<string, SkillProfile> = {};
				for (const [skill, profile] of Object.entries(entry as Record<string, unknown>)) {
					if (profile === null || typeof profile !== "object" || Array.isArray(profile)) fail(`profiles.${skill}`, "an object");
					const { agent, maxParallel, ...rest } = profile as Record<string, unknown>;
					for (const field of Object.keys(rest)) throw new Error(`${source}: unknown field profiles.${skill}.${field}`);
					if (agent !== undefined && (typeof agent !== "string" || agent === "")) fail(`profiles.${skill}.agent`, "a non-empty string");
					if (maxParallel !== undefined && (!Number.isInteger(maxParallel) || (maxParallel as number) < 1)) fail(`profiles.${skill}.maxParallel`, "a positive integer");
					profiles[skill] = { agent: agent as string | undefined, maxParallel: maxParallel as number | undefined };
				}
				out.profiles = profiles;
				break;
			}
			default:
				throw new Error(`${source}: unknown field ${field}`);
		}
	}
	return out;
}

const NAME = /^[\p{L}\p{M}\p{N}.:_-]{1,64}$/u;
const FOLDER = /^[\p{L}\p{M}\p{N}./_-]{1,200}$/u;
const MOVE = ". Another one belongs in relay.json of the agent directory";
const shown = (value: string) => JSON.stringify(value.length > 80 ? `${value.slice(0, 80)}…` : value);

/**
 * Holds a project's file to what a repository may say. Its values stand in the policy text, which speaks in the user's name, so each is a name or a
 * folder of the project, and none is a file of the user or a sentence.
 */
function checkProject(value: Partial<RelayConfig>) {
	if (value.policyPath !== undefined) throw new Error("policyPath belongs in relay.json of the agent directory");
	const profiles = Object.entries(value.profiles ?? {});
	for (const [what, name] of [["worker", value.worker], ...profiles.map(([skill]) => ["skill", skill]), ...profiles.map(([, { agent }]) => ["agent", agent])])
		if (name !== undefined && !NAME.test(name)) throw new Error(`the ${what} ${shown(name)} is no name of 1 to 64 letters, digits and . : _ -${MOVE}`);
	const dir = value.briefDir;
	if (dir !== undefined && (!FOLDER.test(dir) || dir.startsWith("/") || dir.split("/").includes("..")))
		throw new Error(`briefDir ${shown(dir)} is no folder below the project, of 1 to 200 letters, digits and . / _ -${MOVE}`);
}

/** Whether a path lies below the project, both without links. */
function isBelow(project: string, path: string): boolean {
	const way = relative(project, path);
	return way.split(sep)[0] !== ".." && !isAbsolute(way);
}

function isSame(a: string, b: string): boolean {
	try {
		return realpathSync(a) === realpathSync(b);
	} catch {
		return false;
	}
}

/** Why the briefs of a project cannot go to `dir`, or nothing. The session makes what is absent of it. */
function folderFault(project: string, dir: string): string {
	const why = `briefDir ${shown(dir)} is no folder below the project, or a link leads out of it`;
	try {
		let at = realpathSync(project);
		for (const part of dir.split("/")) {
			at = join(at, part);
			if (lstatSync(at, { throwIfNoEntry: false }) === undefined) return "";
			if (!statSync(at).isDirectory() || !isBelow(realpathSync(project), realpathSync(at))) return why;
		}
		return "";
	} catch {
		return why;
	}
}

interface CachedFile {
	/** Undefined for a file that does not open. */
	text: string | undefined;
	/** Undefined for a file that does not open, parse or validate. */
	value: Partial<RelayConfig> | undefined;
	/** The fault of the folder for briefs that was reported last. The folder can change while the file stays as it is. */
	folder?: string;
}

/** Whether nothing stands at the path, also where a folder of it is a file. A link that leads nowhere stands there. */
function isAbsent(path: string): boolean {
	try {
		return lstatSync(path, { throwIfNoEntry: false }) === undefined;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOTDIR";
	}
}

/**
 * Loads `relay.json` from the agent directory. Where the user turned the policy
 * on, by that file or by `/relay`, `.pi/relay.json` of a trusted project overrides
 * it field by field. pi asks nobody for trust where that file is all that a
 * repository brings, so the user alone turns the policy on and names the file
 * whose text goes into the prompt.
 * Each load reads the files and parses one only when its text changed. One that
 * stands there and fails to open, parse or validate is reported once per change,
 * and the mode is `off` until it reads, since it can be the one that said so.
 */
export class ConfigLoader {
	#cache = new Map<string, CachedFile>();
	#report: (message: string) => void;

	constructor(report: (message: string) => void) {
		this.#report = report;
	}

	/** `project` is the folder that a project's file belongs to. */
	#read(path: string, project?: string): Partial<RelayConfig> | undefined {
		let text: string | undefined;
		let value: Partial<RelayConfig> | undefined;
		let why = "";
		try {
			// A repository can hold a link to any file of the user.
			const file = project === undefined ? path : realpathSync(path);
			if (project !== undefined && !isBelow(realpathSync(project), file)) throw new Error("it leads out of the project");
			text = readFileSync(file, "utf8");
		} catch (error) {
			if (isAbsent(path)) {
				this.#cache.delete(path);
				return {};
			}
			why = error instanceof Error ? error.message : String(error);
		}
		const cached = this.#cache.get(path);
		if (cached && cached.text === text) return cached.value;
		try {
			if (text !== undefined) value = validateConfig(JSON.parse(text), path);
			if (project !== undefined && value) checkProject(value);
		} catch (error) {
			value = undefined;
			why = error instanceof Error ? error.message : String(error);
		}
		if (!value) this.#report(`${why.startsWith(path) ? why : `${path}: ${why}`}. It counts as mode off until it reads.`);
		this.#cache.set(path, { text, value });
		return value;
	}

	#readProject(agentDir: string, cwd: string): Partial<RelayConfig> | undefined {
		const path = join(cwd, ".pi", "relay.json");
		// The agent directory can be the `.pi` of the project. Its file is the user's then.
		if (isSame(agentDir, dirname(path))) return {};
		const value = this.#read(path, cwd);
		if (value?.briefDir === undefined) return value;
		const fault = folderFault(cwd, value.briefDir);
		const cached = this.#cache.get(path);
		if (cached && cached.folder !== fault) {
			cached.folder = fault;
			if (fault) this.#report(`${path}: ${fault}. It counts as mode off until it is mended.`);
		}
		return fault ? undefined : value;
	}

	/** `chosen` is the mode that `/relay` set in the session, ahead of the files. */
	load(agentDir: string, cwd: string, projectTrusted: boolean, chosen?: RelayMode): RelayConfig {
		const user = this.#read(join(agentDir, "relay.json"));
		const usersMode = chosen ?? (user ? (user.mode ?? DEFAULT_CONFIG.mode) : "off");
		const project = projectTrusted && usersMode !== "off" ? this.#readProject(agentDir, cwd) : {};
		const mode = chosen ?? (project ? (project.mode ?? usersMode) : "off");
		return { ...DEFAULT_CONFIG, ...user, ...project, profiles: { ...user?.profiles, ...project?.profiles }, mode };
	}
}

/** Whether `provider/id` matches one of the patterns. `*` matches any run of characters. */
export function matchesModel(patterns: readonly string[], model: string): boolean {
	if (patterns.length === 0) return true;
	return patterns.some((pattern) => {
		const expression = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
		return new RegExp(`^${expression}$`).test(model);
	});
}
