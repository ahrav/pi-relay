export default [
	{
		id: "numeric-above-alpha",
		rule: "O4",
		find: "if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;",
		replace: "if (xNumeric !== yNumeric) return xNumeric ? 1 : -1;",
	},
	{
		id: "caret-zero-zero",
		rule: "R8",
		find: "return version(0, 0, patch + 1);",
		replace: "return version(0, 1, 0);",
	},
	{
		id: "prerelease-tuple",
		rule: "R10",
		find: "return a.major === b.major && a.minor === b.minor && a.patch === b.patch;",
		replace: "return a.major === b.major && a.minor === b.minor;",
	},
	{
		id: "lte-partial",
		rule: "R6",
		find: 'return partial.full ? [{ operator: "<=", version: partial.version }] : [{ operator: "<", version: ceiling(partial) }];',
		replace: 'return [{ operator: "<=", version: partial.full ? partial.version : floor(partial) }];',
	},
	{
		id: "numeric-leading-zero",
		rule: "V3",
		find: '\t\tif (identifier.length > 1 && identifier[0] === "0") throw new SyntaxError(`invalid version: ${version}`);\n',
		replace: "",
	},
];
