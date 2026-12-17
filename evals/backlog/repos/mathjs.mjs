// mathjs. Each function, type, and expression node is one source file with one
// unit test file at the mirrored path.

import { linkNodeModules } from "../provision.mjs";

export default {
	name: "mathjs",
	description: "mathjs, a math library for JavaScript",
	url: "https://github.com/josdejong/mathjs.git",
	github: "josdejong/mathjs",
	pin: "b4e83bebb5411630b2278fb9e4737f1999e693ae",
	since: "2022-01-01",
	// Every piece of this repository is in the test split, so the final check includes a repository no tuning run saw.
	split: "test",
	install: () => [["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]],
	/** Gives a workspace its dependencies as links into the fixture's installed packages. */
	provision: (workspace, fixture) => linkNodeModules(workspace, `${fixture}/clone/node_modules`),
	/** Paths inside the fixture that a run may read. */
	readablePaths: (fixture) => [`${fixture}/clone/node_modules`],
	/** Paths that describe fixes made after the fact. They are removed from every workspace. */
	releaseNotes: ["HISTORY.md"],
	subjectPattern: /^fix/i,
	sourceRoot: "src",
	isSource: (path) => path.startsWith("src/"),
	unit(path) {
		const match = /^src\/(.+)\/([A-Za-z0-9_.]+)\.js$/.exec(path);
		if (!match) return null;
		return { id: match[2].replaceAll(".", "-"), label: `\`${path}\``, testFile: `test/unit-tests/${match[1]}/${match[2]}.test.js` };
	},
	testNote: "Dependencies are installed; run one test file with `npx mocha <file>`.",
	testCommand: (testFile) => ["node_modules/.bin/mocha", testFile, "--reporter", "json"],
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
