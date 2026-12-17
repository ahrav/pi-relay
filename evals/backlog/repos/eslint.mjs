// ESLint rules. Each rule is one source file with one test file, and the
// project fixes rule bugs in small commits that add test cases.

import { linkNodeModules } from "../provision.mjs";

export default {
	name: "eslint",
	description: "ESLint, the JavaScript linter",
	url: "https://github.com/eslint/eslint.git",
	github: "eslint/eslint",
	pin: "9eb40102eb8a7facf35e79e03ae9cf61c1de2396",
	since: "2023-01-01",
	/** Commands that install dependencies, run in the clone. */
	install: () => [["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"]],
	/** Gives a workspace its dependencies as links into the fixture's installed packages. */
	provision: (workspace, fixture) => linkNodeModules(workspace, `${fixture}/clone/node_modules`),
	/** Paths inside the fixture that a run may read. */
	readablePaths: (fixture) => [`${fixture}/clone/node_modules`],
	/** Paths that describe fixes made after the fact. They are removed from every workspace. */
	releaseNotes: ["CHANGELOG.md"],
	subjectPattern: /^fix/i,
	sourceRoot: "lib",
	isSource: (path) => path.startsWith("lib/"),
	/** The unit a changed source file belongs to, or null when the file is shared code. */
	unit(path) {
		const match = /^lib\/rules\/([a-z0-9-]+)\.js$/.exec(path);
		return match ? { id: match[1], label: `rule \`${match[1]}\``, testFile: `tests/lib/rules/${match[1]}.js` } : null;
	},
	testNote: "Dependencies are installed; run one test file with `npx mocha <file>`.",
	testCommand: (testFile) => ["node_modules/.bin/mocha", testFile, "--reporter", "json"],
	/** Parses the test command's stdout into one boolean per test, in run order. */
	parseResults(stdout) {
		const start = stdout.indexOf("{");
		if (start === -1) return null;
		try {
			const report = JSON.parse(stdout.slice(start));
			return report.tests.map((test) => ({ title: test.fullTitle, ok: !test.err || Object.keys(test.err).length === 0 }));
		} catch {
			return null;
		}
	},
};
