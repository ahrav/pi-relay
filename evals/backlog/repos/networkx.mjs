// NetworkX. Each module has a test module named test_<module>.py in the tests
// directory beside it. The fixture keeps one virtual environment with the
// test dependencies. The environment holds no copy of the package's source and
// no path to the clone, so a run imports the package from its own checkout.

import { cpSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { linkVenv } from "../provision.mjs";

const venvPython = (fixture) => `${fixture}/venv/bin/python`;

export default {
	name: "networkx",
	description: "NetworkX, the Python graph library",
	url: "https://github.com/networkx/networkx.git",
	github: "networkx/networkx",
	pin: "09a2bf00d4a8f1c1fc468751acce84eeafd60a83",
	since: "2022-01-01",
	install: (fixture) => [
		["uv", "venv", "--python", "3.12", `${fixture}/venv`],
		["uv", "pip", "install", "--python", venvPython(fixture), "pytest", "numpy", "scipy", "pandas", "matplotlib"],
		// The package's test configuration requires its entry points. An editable
		// install writes them as package metadata; the metadata is kept and the
		// install is removed, so the environment holds no path to the clone.
		["uv", "pip", "install", "--python", venvPython(fixture), "--no-deps", "-e", "."],
		["/bin/sh", "-c", `mkdir -p "${fixture}/dist-info" && cp -R "${fixture}"/venv/lib/python*/site-packages/networkx-*.dist-info "${fixture}/dist-info/" && rm -f "${fixture}"/dist-info/*/direct_url.json "${fixture}"/dist-info/*/RECORD "${fixture}"/dist-info/*/uv_*.json`],
		["uv", "pip", "uninstall", "--python", venvPython(fixture), "networkx"],
	],
	provision(workspace, fixture) {
		linkVenv(workspace, `${fixture}/venv`);
		// Python finds package metadata in the working directory, so the entry points resolve to the workspace's own code.
		cpSync(`${fixture}/dist-info`, workspace, { recursive: true });
	},
	/** The environment and the interpreter installation it links to. */
	readablePaths: (fixture) => [`${fixture}/venv`, dirname(dirname(realpathSync(venvPython(fixture))))],
	/** Paths that describe fixes made after the fact. They are removed from every workspace. */
	releaseNotes: ["doc/release"],
	subjectPattern: /fix|bug/i,
	sourceRoot: "networkx",
	isSource: (path) => path.startsWith("networkx/") && path.endsWith(".py") && !path.includes("/tests/") && !path.endsWith("conftest.py"),
	unit(path) {
		const match = /^(networkx(?:\/[a-z_0-9]+)*)\/([a-z_0-9]+)\.py$/.exec(path);
		if (!match || match[2] === "__init__") return null;
		return { id: match[2].replaceAll("_", "-"), label: `\`${path}\``, testFile: `${match[1]}/tests/test_${match[2]}.py` };
	},
	testNote: "Dependencies are installed in `.venv`; run one test file with `.venv/bin/python -m pytest <file>`.",
	testCommand: (testFile, fixture) => [venvPython(fixture), "-m", "pytest", testFile, "-q", "--tb=no", "-rA", "--no-header", "-p", "no:cacheprovider"],
	/** Reads pytest's short summary: one line per test with its outcome. Tests are ordered by id. */
	parseResults(stdout) {
		const tests = [];
		for (const line of stdout.split("\n")) {
			const match = /^(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\s+(\S+?::[^\n]*?)(?: - .*)?$/.exec(line);
			if (match) tests.push({ title: match[2].trim(), ok: match[1] !== "FAILED" && match[1] !== "ERROR" });
		}
		return tests.length ? tests.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)) : null;
	},
};
