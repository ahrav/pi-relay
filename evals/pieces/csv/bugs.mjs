export default [
	{
		id: "lone-cr-line-count",
		rule: "P8",
		find: '\t\t\t\t\t\tfield += "\\r\\n";\n\t\t\t\t\t\tindex += 2;\n\t\t\t\t\t} else {\n\t\t\t\t\t\tfield += "\\r";\n\t\t\t\t\t\tindex++;\n\t\t\t\t\t}\n\t\t\t\t\tline++;\n',
		replace: '\t\t\t\t\t\tfield += "\\r\\n";\n\t\t\t\t\t\tindex += 2;\n\t\t\t\t\t\tline++;\n\t\t\t\t\t} else {\n\t\t\t\t\t\tfield += "\\r";\n\t\t\t\t\t\tindex++;\n\t\t\t\t\t}\n',
	},
	{
		id: "unterminated-line",
		rule: "P8",
		find: 'throw new CsvError("quoted field is not closed", openLine);',
		replace: 'throw new CsvError("quoted field is not closed", line);',
	},
	{
		id: "edge-space-not-quoted",
		rule: "S3",
		find: ' || text.startsWith(" ") || text.endsWith(" ");',
		replace: ";",
	},
	{
		id: "bom-kept",
		rule: "P2",
		find: "let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;",
		replace: "let index = 0;",
	},
	{
		id: "short-record-accepted",
		rule: "P11",
		find: "if (fields.length !== names.length) throw new CsvError",
		replace: "if (fields.length > names.length) throw new CsvError",
	},
];
