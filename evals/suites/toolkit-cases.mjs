// The cases of the phase 0 suite. A case is an ordered list of pieces that one
// run receives in a single request. The same piece appears alone and inside
// bundles of four and eight, so its score can be compared across bundle sizes.
// The two eight-piece cases list the pieces in opposite orders.

export const ORDER = ["csv", "semver", "cache", "http-range", "json-patch", "cron", "duration", "interval-set"];

export const CASES = [
	...ORDER.map((piece) => ({ id: `one-${piece}`, pieces: [piece] })),
	{ id: "four-a", pieces: ORDER.slice(0, 4) },
	{ id: "four-b", pieces: ORDER.slice(4) },
	{ id: "eight-a", pieces: ORDER },
	{ id: "eight-b", pieces: [...ORDER].reverse() },
];

const INTRO = "This repository is a small utility library. Each module has a specification in `specs/` and a source file in `src/`.";
const CLOSING =
	"Keep each module's exported names and file path. Use only Node.js built-ins. The work is done when every module follows every rule of its specification.";

function moduleList(pieces) {
	return pieces.map((piece) => `- \`src/${piece}.mjs\` (specification: \`specs/${piece}.md\`)`).join("\n");
}

export function prompt(pieces, mode) {
	if (mode === "build") {
		return [
			INTRO,
			`Implement ${pieces.length === 1 ? "this module" : "these modules"}:\n\n${moduleList(pieces)}`,
			`Each source file is a stub. Each specification is normative: implement every rule in it exactly. The tests in \`test/\` are small examples and cover only a fraction of the rules. ${CLOSING}`,
		].join("\n\n");
	}
	if (mode === "tests") {
		return [
			INTRO,
			`Write a test suite for ${pieces.length === 1 ? "this module" : "each of these modules"}:\n\n${moduleList(pieces)}`,
			`Each specification is normative, and each source file implements it correctly. Leave the source files unchanged. Put the suite for \`src/NAME.mjs\` in \`test/NAME.test.mjs\`, replacing the example tests there, and use \`node:test\` and \`node:assert\`. A suite is complete when it fails for any implementation that breaks any rule of the specification. Every suite must pass against the current source. Use only Node.js built-ins. The work is done when every module has a complete suite.`,
		].join("\n\n");
	}
	return [
		INTRO,
		`Audit ${pieces.length === 1 ? "this module" : "these modules"} against ${pieces.length === 1 ? "its specification" : "their specifications"} and fix every defect:\n\n${moduleList(pieces)}`,
		`Each specification is normative. Each source file is a full implementation that passes the example tests in \`test/\` and breaks some rules of its specification. The example tests cover only a fraction of the rules. Find every place where a module's behavior differs from its specification and fix it. ${CLOSING}`,
	].join("\n\n");
}
