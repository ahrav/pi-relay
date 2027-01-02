import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, relative, sep } from "node:path";

export type RelayMode = "off" | "auto" | "always";

export interface SkillProfile {
	/** Agent that runs each lane of this skill. Defaults to the config's worker. */
	agent?: string;
	/** Largest number of lanes to run at once for this skill. */
	maxParallel?: number;
}

export interface RelayConfig {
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
	mode: "auto",
	orchestrators: [],
	worker: "focus",
	maxParallel: 8,
	briefDir: ".relay",
	profiles: {},
};

const MODES: readonly string[] = ["off", "auto", "always"];

/**
 * Checks one config file's content and returns the fields it sets. Throws with the field name on a wrong type.
 * `strict` also throws on a profile that is an array or has an unknown field.
 */
export function validateConfig(value: unknown, source: string, strict = false): Partial<RelayConfig> {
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
					if (profile === null || typeof profile !== "object") fail(`profiles.${skill}`, "an object");
					const { agent, maxParallel, ...rest } = profile as Record<string, unknown>;
					if (strict && Array.isArray(profile)) fail(`profiles.${skill}`, "an object");
					if (strict && Object.keys(rest).length > 0) throw new Error(`${source}: unknown field profiles.${skill}.${Object.keys(rest)[0]}`);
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

/** A role or a skill: up to 64 letters of any script, digits, and `. _ : -`. */
const NAME = /^[\p{L}\p{M}\p{N}._:-]{1,64}$/u;
/** A folder: the same characters without the colon, `/` between its parts, and at most two single spaces. */
const FOLDER = /^(?=.{1,100}$)[\p{L}\p{M}\p{N}._/-]+(?: [\p{L}\p{M}\p{N}._/-]+){0,2}$/u;

/** Throws unless each value of a project's file that can enter the prompt is a plain name. */
function checkNames({ worker, briefDir, policyPath, profiles = {} }: Partial<RelayConfig>) {
	const need = (ok: boolean, what: string, rule: string) => {
		if (!ok) throw new Error(`${what} ${rule}. Save your trust in this project with /trust and restart pi, or set it in relay.json of the agent directory`);
	};
	const name = (what: string, value: string | undefined) => need(value === undefined || NAME.test(value), what, "is not a plain name (up to 64 letters, digits, and . _ : -)");
	need(policyPath === undefined, "policyPath", "names a text for the prompt");
	name("worker", worker);
	for (const [skill, { agent }] of Object.entries(profiles)) {
		name("a skill in profiles", skill);
		name(`profiles.${skill}.agent`, agent);
	}
	need(briefDir === undefined || FOLDER.test(briefDir), "briefDir", "is not a plain folder name (up to 100 letters, digits, and . _ / -, with at most two spaces)");
}

/** Whether `path` is `root` or lies below it. Both are free of links. */
function isInside(root: string, path: string): boolean {
	const way = relative(root, path);
	return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** Throws unless each part of `dir` that exists is a folder inside the project. The session can create the rest. */
function checkFolder(cwd: string, dir: string) {
	const fault = new Error("briefDir must be a folder inside the project, and each part of it that exists must be one too");
	if (isAbsolute(dir) || dir.startsWith("~") || dir.split(/[\\/]/).includes("..")) throw fault;
	const root = realpathSync(cwd);
	let at = root;
	for (const part of normalize(dir).split(sep)) {
		at = join(at, part);
		const found = lstatSync(at, { throwIfNoEntry: false });
		if (!found) return;
		if (found.isSymbolicLink()) at = realpathSync(at);
		if (!isInside(root, at) || !statSync(at).isDirectory()) throw fault;
	}
}

/**
 * The text of a project's file. The file is opened once: the open file is compared with the one that stands inside the project, and the text comes from
 * it. A file that another one replaced in between is opened again.
 */
function readInside(cwd: string, path: string): string {
	for (let tries = 0; tries < 5; tries++) {
		// Without O_NONBLOCK the open of a named pipe waits for a writer.
		const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
		try {
			const opened = fstatSync(file);
			if (!opened.isFile()) throw new Error("it is not a regular file");
			const place = realpathSync(path);
			if (!isInside(realpathSync(cwd), place)) throw new Error("it is a link that leads out of the project");
			const found = lstatSync(place);
			if (found.dev === opened.dev && found.ino === opened.ino) return readFileSync(file, "utf8");
		} finally {
			closeSync(file);
		}
	}
	throw new Error("it changes while it is read");
}

/** Whether nothing stands at `path`. A link that leads nowhere stands there, and a folder that cannot be searched can hold the file. */
function isAbsent(path: string): boolean {
	try {
		return lstatSync(path, { throwIfNoEntry: false }) === undefined;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOTDIR";
	}
}

/** Whether both paths lead to one file, as where the agent directory is the project's `.pi`. */
function isSameFile(a: string, b: string): boolean {
	try {
		return realpathSync(a) === realpathSync(b);
	} catch {
		return false;
	}
}

interface CachedFile {
	/** The file's text, or undefined when the read failed. */
	text: string | undefined;
	/** The read's error message, empty when the read succeeded. */
	failure: string;
	value: Partial<RelayConfig>;
}

/** What the session says of its project. */
export interface Project {
	cwd: string;
	/** pi's answer, which is yes without a question where `relay.json` is all that a project brings. */
	trusted: boolean;
	/** Whether the user trusts the project by a word of their own. Asked only where the file needs it. */
	approved: () => boolean;
}

/**
 * Loads `relay.json` from the agent directory and, in a trusted project, from
 * `.pi/relay.json`. The project file overrides the user file field by field.
 * Each load reads the files. A file that fails to read, parse, or validate is
 * reported once per change. The user file then contributes nothing, and the
 * project file sets the mode `off`, since it can be the one that said so.
 */
export class ConfigLoader {
	#cache = new Map<string, CachedFile>();
	#report: (message: string) => void;
	/** The fault of the project file that was reported last, with the file's text. */
	#fault = "";

	constructor(report: (message: string) => void) {
		this.#report = report;
	}

	#readUser(path: string): Partial<RelayConfig> {
		if (!existsSync(path)) {
			this.#cache.delete(path);
			return {};
		}
		let text: string | undefined;
		let failure = "";
		try {
			text = readFileSync(path, "utf8");
		} catch (error) {
			failure = (error as Error).message;
		}
		const cached = this.#cache.get(path);
		if (cached && cached.text === text && cached.failure === failure) return cached.value;
		let value: Partial<RelayConfig> = {};
		try {
			if (text === undefined) throw new Error(failure);
			value = validateConfig(JSON.parse(text), path);
		} catch (error) {
			this.#report(error instanceof Error ? error.message : String(error));
		}
		this.#cache.set(path, { text, failure, value });
		return value;
	}

	#readProject({ cwd, approved }: Project, userFile: string): Partial<RelayConfig> {
		const path = join(cwd, ".pi", "relay.json");
		let text = "";
		try {
			if (isAbsent(path) || isSameFile(path, userFile)) {
				this.#fault = "";
				return {};
			}
			text = readInside(cwd, path);
			const value = validateConfig(JSON.parse(text), path, true);
			if (value.briefDir !== undefined) checkFolder(cwd, value.briefDir);
			try {
				checkNames(value);
			} catch (error) {
				if (!approved()) throw error;
			}
			this.#fault = "";
			return value;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const fault = `${message}\n${text}`;
			if (fault !== this.#fault) this.#report(`${message.startsWith(path) ? message : `${path}: ${message}`}. The mode is off in this project until that is mended.`);
			this.#fault = fault;
			return { mode: "off" };
		}
	}

	load(agentDir: string, project: Project): RelayConfig {
		const userFile = join(agentDir, "relay.json");
		const user = this.#readUser(userFile);
		const own = project.trusted ? this.#readProject(project, userFile) : {};
		return { ...DEFAULT_CONFIG, ...user, ...own, profiles: { ...user.profiles, ...own.profiles } };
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
