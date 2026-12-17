import { existsSync, readFileSync, statSync } from "node:fs";
import type { RelayConfig, RelayMode, SkillProfile } from "./config.ts";

const WHEN: Record<Exclude<RelayMode, "off">, string> = {
	auto: "When a request holds two or more independent pieces of work and each piece is substantial, give each piece to its own child. Do a small request or a single-piece request yourself.",
	always: "Give every substantial piece of work to its own child, including a request that holds one piece. Do small edits and questions yourself.",
};

/**
 * Fills a policy template. `{{when}}` is the sentence for the mode, and
 * `{{worker}}`, `{{maxParallel}}`, and `{{briefDir}}` come from the config.
 */
export function renderPolicy(template: string, config: RelayConfig, mode: Exclude<RelayMode, "off">): string {
	const values: Record<string, string> = {
		when: WHEN[mode],
		worker: config.worker,
		maxParallel: String(config.maxParallel),
		briefDir: config.briefDir,
	};
	return template.replace(/\{\{(\w+)\}\}/g, (placeholder, name: string) => values[name] ?? placeholder).trim();
}

/** The line added to the policy while a profiled skill is in use. */
export function profileNote(skill: string, profile: SkillProfile, config: RelayConfig): string {
	return `Relay profile for the \`${skill}\` skill: run each lane of this skill as a \`${profile.agent ?? config.worker}\` child, at most ${profile.maxParallel ?? config.maxParallel} at a time.`;
}

/** Reads a template file and reads it again only when its modification time changes. */
export class TemplateCache {
	#path = "";
	#mtimeMs = -1;
	#text = "";

	read(path: string): string {
		if (!existsSync(path)) throw new Error(`relay policy template not found: ${path}`);
		const mtimeMs = statSync(path).mtimeMs;
		if (path !== this.#path || mtimeMs !== this.#mtimeMs) {
			this.#text = readFileSync(path, "utf8");
			this.#path = path;
			this.#mtimeMs = mtimeMs;
		}
		return this.#text;
	}
}
