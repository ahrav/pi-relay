import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("every eval piece has a valid grader", { timeout: 600_000 }, () => {
	const run = spawnSync(process.execPath, ["evals/validate.mjs"], { cwd: root, encoding: "utf8" });
	assert.equal(run.status, 0, run.stdout.slice(-2000));
});
