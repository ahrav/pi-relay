export class CsvError extends Error {
	constructor(message, line) {
		super(`${message} (line ${line})`);
		this.name = "CsvError";
		this.line = line;
	}
}

function checkDelimiter(delimiter) {
	if (typeof delimiter !== "string" || delimiter.length !== 1 || delimiter === '"' || delimiter === "\r" || delimiter === "\n") {
		throw new RangeError("delimiter must be one character other than a quote or a line terminator");
	}
	return delimiter;
}

export function parseCsv(text, options = {}) {
	if (typeof text !== "string") throw new TypeError("text must be a string");
	const delimiter = checkDelimiter(options.delimiter ?? ",");
	const length = text.length;
	let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
	const records = [];
	const recordLines = [];
	let line = 1;
	let record = [];
	let recordLine = 1;
	while (index < length) {
		let field = "";
		if (text[index] === '"') {
			const openLine = line;
			index++;
			for (;;) {
				if (index >= length) throw new CsvError("quoted field is not closed", openLine);
				const char = text[index];
				if (char === '"') {
					if (text[index + 1] === '"') {
						field += '"';
						index += 2;
						continue;
					}
					index++;
					break;
				}
				if (char === "\r") {
					if (text[index + 1] === "\n") {
						field += "\r\n";
						index += 2;
					} else {
						field += "\r";
						index++;
					}
					line++;
					continue;
				}
				if (char === "\n") line++;
				field += char;
				index++;
			}
			if (index < length && text[index] !== delimiter && text[index] !== "\r" && text[index] !== "\n") {
				throw new CsvError("unexpected text after a closing quote", line);
			}
		} else {
			while (index < length && text[index] !== delimiter && text[index] !== "\r" && text[index] !== "\n") {
				if (text[index] === '"') throw new CsvError("quote inside an unquoted field", line);
				field += text[index];
				index++;
			}
		}
		record.push(field);
		if (text[index] === delimiter) {
			index++;
			if (index < length) continue;
			record.push("");
		}
		records.push(record);
		recordLines.push(recordLine);
		if (index >= length) break;
		index += text[index] === "\r" && text[index + 1] === "\n" ? 2 : 1;
		line++;
		record = [];
		recordLine = line;
	}
	if (options.header !== true) return records;
	if (records.length === 0) return [];
	const names = records[0];
	if (new Set(names).size !== names.length) throw new CsvError("duplicate name in the header", recordLines[0]);
	return records.slice(1).map((fields, position) => {
		if (fields.length !== names.length) throw new CsvError("record does not match the header", recordLines[position + 1]);
		return Object.fromEntries(names.map((name, column) => [name, fields[column]]));
	});
}

function fieldText(value) {
	if (value === null || value === undefined) return "";
	switch (typeof value) {
		case "string":
			return value;
		case "number":
		case "boolean":
		case "bigint":
			return String(value);
	}
	if (value instanceof Date) return value.toISOString();
	throw new TypeError("field cannot be converted to text");
}

function quote(text, delimiter) {
	const needsQuotes = text.includes(delimiter) || text.includes('"') || text.includes("\r") || text.includes("\n") || text.startsWith(" ") || text.endsWith(" ");
	return needsQuotes ? `"${text.replaceAll('"', '""')}"` : text;
}

export function stringifyCsv(rows, options = {}) {
	if (!Array.isArray(rows)) throw new TypeError("rows must be an array");
	const delimiter = checkDelimiter(options.delimiter ?? ",");
	const eol = options.eol ?? "\n";
	if (eol !== "\n" && eol !== "\r\n") throw new RangeError('eol must be "\\n" or "\\r\\n"');
	let out = "";
	for (const row of rows) {
		if (!Array.isArray(row)) throw new TypeError("each row must be an array");
		out += row.map((value) => quote(fieldText(value), delimiter)).join(delimiter) + eol;
	}
	return out;
}
