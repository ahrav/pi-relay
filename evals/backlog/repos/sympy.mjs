// SymPy. Each module has a test module named test_<module>.py in the tests
// directory beside it. Units whose tests take longer than the time limit are
// left out, so grading a piece stays fast.

import { realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { linkVenv } from "../provision.mjs";

const venvPython = (fixture) => `${fixture}/venv/bin/python`;

export default {
	name: "sympy",
	description: "SymPy, the Python library for symbolic mathematics",
	url: "https://github.com/sympy/sympy.git",
	github: "sympy/sympy",
	pin: "1fb1f67cb261e70711552e47d2377568d0808d09",
	since: "2024-01-01",
	maxTestSeconds: 90,
	install: (fixture) => [
		["uv", "venv", "--python", "3.12", `${fixture}/venv`],
		["uv", "pip", "install", "--python", venvPython(fixture), "pytest", "mpmath", "hypothesis"],
	],
	provision(workspace, fixture) {
		linkVenv(workspace, `${fixture}/venv`);
		// SymPy reads its version from Git tags or from this generated module. A
		// workspace has neither the tags nor a build, so the module is written here.
		writeFileSync(`${workspace}/sympy/_version.py`, '__version__ = "0+workspace"\n__commit_id__ = None\n');
	},
	/** The environment and the interpreter installation it links to. */
	readablePaths: (fixture) => [`${fixture}/venv`, dirname(dirname(realpathSync(venvPython(fixture))))],
	/** Paths that describe fixes made after the fact. They are removed from every workspace. */
	releaseNotes: [],
	subjectPattern: /fix|bug/i,
	sourceRoot: "sympy",
	isSource: (path) => path.startsWith("sympy/") && path.endsWith(".py") && !path.includes("/tests/") && !path.endsWith("conftest.py"),
	unit(path) {
		const match = /^(sympy(?:\/[a-z_0-9]+)*)\/([a-z_0-9]+)\.py$/.exec(path);
		if (!match || match[2] === "__init__") return null;
		return { id: `${match[1].split("/").slice(1).join("-")}-${match[2]}`.replaceAll("_", "-").replace(/^-/, ""), label: `\`${path}\``, testFile: `${match[1]}/tests/test_${match[2]}.py` };
	},
	testNote: "Dependencies are installed in `.venv`; run one test file with `.venv/bin/python -m pytest <file>`.",
	testCommand: (testFile, fixture) => [venvPython(fixture), "-m", "pytest", testFile, "-q", "--tb=no", "-rA", "--no-header", "-p", "no:cacheprovider"],
	parseResults(stdout) {
		const tests = [];
		for (const line of stdout.split("\n")) {
			const match = /^(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\s+(\S+?::[^\n]*?)(?: - .*)?$/.exec(line);
			if (match) tests.push({ title: match[2].trim(), ok: match[1] !== "FAILED" && match[1] !== "ERROR" });
		}
		return tests.length ? tests.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)) : null;
	},
};
