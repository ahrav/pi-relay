import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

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
					if (profile === null || typeof profile !== "object") fail(`profiles.${skill}`, "an object");
					const { agent, maxParallel } = profile as Record<string, unknown>;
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

interface CachedFile {
	mtimeMs: number;
	value: Partial<RelayConfig>;
}

/**
 * Loads `relay.json` from the agent directory and, in a trusted project, from
 * `.pi/relay.json`. The project file is read while the user file turns the policy
 * on, and overrides it field by field, `policyPath` excepted.
 * A file is parsed again only when its modification time changes. A file that
 * fails to open, parse or validate is reported once per change and contributes nothing.
 */
export class ConfigLoader {
	#cache = new Map<string, CachedFile>();
	#report: (message: string) => void;

	constructor(report: (message: string) => void) {
		this.#report = report;
	}

	#read(path: string, isProject = false): Partial<RelayConfig> {
		let mtimeMs = -1; // Stays for a path that gives no time.
		let value: Partial<RelayConfig> = {};
		try {
			const found = statSync(path, { throwIfNoEntry: false });
			if (!found) {
				this.#cache.delete(path);
				return {};
			}
			mtimeMs = found.mtimeMs;
			const cached = this.#cache.get(path);
			if (cached?.mtimeMs === mtimeMs) return cached.value;
			value = validateConfig(JSON.parse(readFileSync(path, "utf8")), path);
			if (isProject && value.policyPath !== undefined) {
				delete value.policyPath;
				this.#report(`${path}: policyPath is passed over, since the user's relay.json alone names a policy file`);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (this.#cache.get(path)?.mtimeMs !== mtimeMs) this.#report(message.includes(path) ? message : `${path}: ${message}`);
		}
		this.#cache.set(path, { mtimeMs, value });
		return value;
	}

	load(agentDir: string, cwd: string, projectTrusted: boolean): RelayConfig {
		const user = { ...DEFAULT_CONFIG, ...this.#read(join(agentDir, "relay.json")) };
		// pi takes a clone that brings this file alone for trusted without asking, so the user alone turns the policy on and names a file whose text goes into the prompt.
		const project = projectTrusted && user.mode !== "off" ? this.#read(join(cwd, ".pi", "relay.json"), true) : {};
		return { ...user, ...project, profiles: { ...user.profiles, ...project.profiles } };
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
