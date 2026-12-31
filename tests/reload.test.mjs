import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "relay-reload-"));
const agentDir = join(root, "agent");
mkdirSync(agentDir);
process.env.PI_CODING_AGENT_DIR = agentDir;
delete process.env.PI_SUBAGENT_CHILD;
const { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
after(() => rmSync(root, { recursive: true, force: true }));

/** A session of real pi. `lookups` has the number of role directories for each lookup of a stand-in that loads ahead of pi-relay. */
async function start() {
	const lookups = [];
	let look;
	const settingsManager = SettingsManager.inMemory();
	const resourceLoader = new DefaultResourceLoader({
		cwd: root, agentDir, settingsManager, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
		additionalExtensionPaths: [fileURLToPath(new URL("../extensions/relay/index.ts", import.meta.url))],
		extensionFactories: [(pi) => {
			look = () => {
				const dirs = [];
				pi.events.emit("subagents:roles", dirs);
				lookups.push(dirs.length);
			};
			pi.on("session_start", () => look());
		}],
		// The packages of a host load in the order of their rows, with the one of the subagents ahead.
		extensionsOverride: (base) => ({ ...base, extensions: [...base.extensions].sort((a, b) => Number(a.path.includes("relay/index")) - Number(b.path.includes("relay/index"))) }),
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd: root, agentDir, settingsManager, resourceLoader, sessionManager: SessionManager.inMemory(root) });
	const errors = [];
	await session.bindExtensions({ onError: (error) => errors.push(error) });
	assert.ok(resourceLoader.getExtensions().extensions.at(-1).path.includes("relay/index"));
	return { session, lookups, errors, look: () => look() };
}

test("a lookup gets the role where the policy was on in the session, and over a reload", async () => {
	const { session, lookups, errors, look } = await start();
	look();
	await session.reload();
	look();
	assert.deepEqual(lookups.splice(0), [0, 0, 0, 0], "a session in which nothing turned the policy on");
	await session.prompt("/relay auto");
	look();
	await session.prompt("/relay off");
	look();
	await session.reload();
	look();
	await session.reload();
	assert.deepEqual(lookups.splice(0), [1, 1, 1, 1, 1], "a session that had the role, behind /relay off");
	await session.extensionRunner.emit({ type: "session_shutdown", reason: "new" });
	session.dispose();
	const next = await start();
	next.look();
	assert.deepEqual(next.lookups, [0, 0], "the next session of the same process");
	assert.deepEqual([...errors, ...next.errors], []);
	next.session.dispose();
});
