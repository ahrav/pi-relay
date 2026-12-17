export default [
	{
		id: "suffix-zero",
		rule: "R10",
		find: "if (suffix === 0 || size === 0) continue;",
		replace: "if (size === 0) continue;",
	},
	{
		id: "adjacent-not-merged",
		rule: "R14",
		find: "if (next.start <= current.end + 1) current.end",
		replace: "if (next.start <= current.end) current.end",
	},
	{
		id: "reversed-spec-dropped",
		rule: "R8",
		find: "if (end < start) return { type: IGNORE };",
		replace: "if (end < start) continue;",
	},
	{
		id: "unit-case",
		rule: "R4",
		find: 'if (text.slice(0, equals).toLowerCase() !== "bytes")',
		replace: 'if (text.slice(0, equals) !== "bytes")',
	},
	{
		id: "max-ranges-off-by-one",
		rule: "R6",
		find: "specs.length > maxRanges",
		replace: "specs.length >= maxRanges",
	},
];
