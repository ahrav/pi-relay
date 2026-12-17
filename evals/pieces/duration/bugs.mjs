export default [
	{
		id: "round-down",
		rule: "P10",
		find: "const magnitude = Math.round(total);",
		replace: "const magnitude = Math.floor(total);",
	},
	{
		id: "duplicate-unit",
		rule: "P8",
		find: "if (rank <= lastRank) throw",
		replace: "if (rank < lastRank) throw",
	},
	{
		id: "negative-zero",
		rule: "P11",
		find: "return value === 0 ? 0 : value;",
		replace: "return value;",
	},
	{
		id: "space-after-sign",
		rule: "P3",
		find: "\t\tif (count > 0) {\n\t\t\twhile (rest[position] === \" \" || rest[position] === \"\\t\") position++;\n\t\t}\n",
		replace: "\t\twhile (rest[position] === \" \" || rest[position] === \"\\t\") position++;\n",
	},
	{
		id: "format-negative-zero",
		rule: "F3",
		find: 'if (ms === 0) return "0ms";',
		replace: 'if (Object.is(ms, 0)) return "0ms";',
	},
];
