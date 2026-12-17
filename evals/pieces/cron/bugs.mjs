export default [
	{
		id: "day-fields-and",
		rule: "X10",
		find: "return schedule.bothDaysRestricted ? dayOfMonth || dayOfWeek : dayOfMonth && dayOfWeek;",
		replace: "return dayOfMonth && dayOfWeek;",
	},
	{
		id: "seven-not-sunday",
		rule: "X8",
		find: "\tif (daysOfWeek.has(7)) {\n\t\tdaysOfWeek.delete(7);\n\t\tdaysOfWeek.add(0);\n\t}\n",
		replace: "",
	},
	{
		id: "not-strictly-after",
		rule: "N2",
		find: "let time = Math.floor(after.getTime() / MINUTE) * MINUTE + MINUTE;",
		replace: "let time = Math.ceil(after.getTime() / MINUTE) * MINUTE;",
	},
	{
		id: "value-step-single",
		rule: "X4",
		find: "\t\t\telse if (stepText === undefined) end = start;\n",
		replace: "\t\t\telse end = start;\n",
	},
	{
		id: "name-case",
		rule: "X6",
		find: "field.names.indexOf(text.toUpperCase())",
		replace: "field.names.indexOf(text)",
	},
];
