// Gives a workspace its dependencies without copying them. Copying an
// installed package tree writes tens of thousands of files per run; linking
// writes one entry per top-level package.

import { mkdirSync, readdirSync, readlinkSync, symlinkSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/**
 * Builds `<workspace>/node_modules` as a directory of links into a shared,
 * installed `node_modules`. A package that the shared directory links to a
 * path inside the repository (an npm workspace package, or the repository's
 * own name) keeps its relative link, so in the workspace it points at the
 * workspace's copy of that code.
 */
export function linkNodeModules(workspace, shared) {
	const link = (sharedDir, localDir) => {
		mkdirSync(localDir, { recursive: true });
		for (const entry of readdirSync(sharedDir, { withFileTypes: true })) {
			const from = join(sharedDir, entry.name);
			const to = join(localDir, entry.name);
			if (entry.isSymbolicLink()) {
				const target = readlinkSync(from);
				symlinkSync(isAbsolute(target) ? from : target, to);
			} else if (entry.isDirectory() && entry.name.startsWith("@")) {
				link(from, to);
			} else {
				symlinkSync(from, to);
			}
		}
	};
	link(shared, join(workspace, "node_modules"));
}

/** Links `<workspace>/.venv` to a shared Python virtual environment. */
export function linkVenv(workspace, venv) {
	symlinkSync(venv, join(workspace, ".venv"));
}
