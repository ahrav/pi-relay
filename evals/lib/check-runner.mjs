// Runs one piece's hidden checks against one implementation file and prints one
// JSON record per line: the check ids, then each check's result as it finishes.
// The grader runs this file in a child process with a wall-clock limit, so a
// check that never returns fails itself and every check after it.
//
//   node check-runner.mjs <implementation.mjs> <hidden.mjs>

import { pathToFileURL } from "node:url";

const [implPath, hiddenPath] = process.argv.slice(2);
const emit = (record) => process.stdout.write(`${JSON.stringify(record)}\n`);

const implementation = {};
const checks = [];
const define = (await import(pathToFileURL(hiddenPath).href)).default;
define((id, fn) => checks.push({ id, fn }), implementation);
emit({ ids: checks.map((check) => check.id) });

try {
	Object.assign(implementation, await import(pathToFileURL(implPath).href));
} catch (error) {
	emit({ fatal: String(error?.message ?? error).slice(0, 300) });
	process.exit(0);
}

for (const { id, fn } of checks) {
	try {
		await fn();
		emit({ id, ok: true });
	} catch (error) {
		emit({ id, ok: false, err: String(error?.message ?? error).slice(0, 300) });
	}
}
