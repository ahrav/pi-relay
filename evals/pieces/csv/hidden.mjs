import assert from "node:assert/strict";

export default (check, m) => {
	const parse = (text, options) => m.parseCsv(text, options);
	const errorLine = (text, line, options) => {
		let thrown;
		try {
			m.parseCsv(text, options);
		} catch (error) {
			thrown = error;
		}
		assert.ok(thrown instanceof m.CsvError, `expected CsvError, got ${thrown}`);
		assert.equal(thrown.line, line);
	};

	check("o01-delimiter-empty", () => assert.throws(() => parse("a", { delimiter: "" }), RangeError));
	check("o01-delimiter-two-chars", () => assert.throws(() => parse("a", { delimiter: "::" }), RangeError));
	check("o01-delimiter-quote", () => assert.throws(() => parse("a", { delimiter: '"' }), RangeError));
	check("o01-delimiter-newline", () => assert.throws(() => m.stringifyCsv([], { delimiter: "\n" }), RangeError));
	check("o01-delimiter-not-string", () => assert.throws(() => parse("a", { delimiter: 1 }), RangeError));
	check("o01-tab-delimiter", () => assert.deepStrictEqual(parse("a\tb,c\n", { delimiter: "\t" }), [["a", "b,c"]]));
	check("o01-semicolon-quoted", () => assert.deepStrictEqual(parse('"a;b";c', { delimiter: ";" }), [["a;b", "c"]]));
	check("o02-eol-crlf", () => assert.equal(m.stringifyCsv([["a"], ["b"]], { eol: "\r\n" }), "a\r\nb\r\n"));
	check("o02-eol-invalid", () => assert.throws(() => m.stringifyCsv([["a"]], { eol: "\r" }), RangeError));

	check("p01-type", () => assert.throws(() => parse(null), TypeError));
	check("p02-bom", () => assert.deepStrictEqual(parse("\uFEFFa,b\n"), [["a", "b"]]));
	check("p02-bom-before-quote", () => assert.deepStrictEqual(parse('\uFEFF"a",b'), [["a", "b"]]));
	check("p02-bom-only", () => assert.deepStrictEqual(parse("\uFEFF"), []));
	check("p02-bom-only-at-start", () => assert.deepStrictEqual(parse("a,\uFEFFb"), [["a", "\uFEFFb"]]));
	check("p03-mixed-terminators", () => assert.deepStrictEqual(parse("a\r\nb\rc\nd"), [["a"], ["b"], ["c"], ["d"]]));
	check("p03-cr-then-crlf", () => assert.deepStrictEqual(parse("a\r\r\nb"), [["a"], [""], ["b"]]));
	check("p04-empty-text", () => assert.deepStrictEqual(parse(""), []));
	check("p04-final-terminator", () => assert.deepStrictEqual(parse("a,b\r\n"), [["a", "b"]]));
	check("p04-no-final-terminator", () => assert.deepStrictEqual(parse("a,b"), [["a", "b"]]));
	check("p04-empty-line-middle", () => assert.deepStrictEqual(parse("a\n\nb"), [["a"], [""], ["b"]]));
	check("p04-empty-line-before-end", () => assert.deepStrictEqual(parse("a\n\n"), [["a"], [""]]));
	check("p04-single-terminator", () => assert.deepStrictEqual(parse("\n"), [[""]]));
	check("p04-single-lone-cr", () => assert.deepStrictEqual(parse("\r"), [[""]]));
	check("p05-trailing-delimiter", () => assert.deepStrictEqual(parse("a,"), [["a", ""]]));
	check("p05-trailing-delimiter-then-terminator", () => assert.deepStrictEqual(parse("a,\nb,\n"), [["a", ""], ["b", ""]]));
	check("p05-only-delimiters", () => assert.deepStrictEqual(parse(",,"), [["", "", ""]]));
	check("p05-empty-fields", () => assert.deepStrictEqual(parse("a,,b"), [["a", "", "b"]]));
	check("p06-spaces-kept", () => assert.deepStrictEqual(parse(" a , b "), [[" a ", " b "]]));
	check("p06-quote-inside-unquoted", () => errorLine('ab"c', 1));
	check("p06-quote-after-space", () => errorLine('a, "b"', 1));
	check("p06-quote-inside-line", () => errorLine('a\nb\nc,d"', 3));
	check("p07-escaped-quote", () => assert.deepStrictEqual(parse('"a""b",""""'), [['a"b', '"']]));
	check("p07-empty-quoted", () => assert.deepStrictEqual(parse('"",a'), [["", "a"]]));
	check("p07-delimiter-inside", () => assert.deepStrictEqual(parse('"a,b",c'), [["a,b", "c"]]));
	check("p07-lf-inside", () => assert.deepStrictEqual(parse('"a\nb",c\nd'), [["a\nb", "c"], ["d"]]));
	check("p07-crlf-inside-kept", () => assert.deepStrictEqual(parse('"a\r\nb"'), [["a\r\nb"]]));
	check("p07-lone-cr-inside-kept", () => assert.deepStrictEqual(parse('"a\rb"\n'), [["a\rb"]]));
	check("p07-quoted-at-end-of-text", () => assert.deepStrictEqual(parse('a,"b"'), [["a", "b"]]));
	check("p07-quoted-then-terminator", () => assert.deepStrictEqual(parse('"a"\r\n"b"\r\n'), [["a"], ["b"]]));
	check("p07-spaces-inside-quotes", () => assert.deepStrictEqual(parse('" a "'), [[" a "]]));
	check("p07-text-after-quote", () => errorLine('"a"b', 1));
	check("p07-space-after-quote", () => errorLine('"a" ,b', 1));
	check("p07-unterminated", () => errorLine('"abc', 1));
	check("p07-unterminated-escaped-end", () => errorLine('"abc""', 1));
	check("p08-error-shape", () => {
		try {
			parse('a"');
			assert.fail("expected an error");
		} catch (error) {
			assert.ok(error instanceof Error);
			assert.equal(error.name, "CsvError");
			assert.equal(typeof error.line, "number");
		}
	});
	check("p08-line-counts-crlf-once", () => errorLine('a\r\nb\r\nc"', 3));
	check("p08-line-counts-lone-cr", () => errorLine('a\rb\rc"', 3));
	check("p08-line-counts-quoted-lf", () => errorLine('"a\nb\nc",x\ny"', 4));
	check("p08-line-counts-quoted-crlf", () => errorLine('"a\r\nb",x\r\ny"', 3));
	check("p08-line-counts-quoted-lone-cr", () => errorLine('"a\rb",x\ny"', 3));
	check("p08-text-after-quote-line", () => errorLine('a\n"b\nc"d', 3));
	check("p08-unterminated-line-is-opening", () => errorLine('a\nb,"c\nd\ne', 2));
	check("p08-unterminated-after-quoted-lines", () => errorLine('"a\nb"\n"c\nd', 3));
	check("p09-ragged", () => assert.deepStrictEqual(parse("a\nb,c,d\ne,f"), [["a"], ["b", "c", "d"], ["e", "f"]]));
	check("p10-header", () => assert.deepStrictEqual(parse("id,name\n1,Ada\n2,Bob\n", { header: true }), [{ id: "1", name: "Ada" }, { id: "2", name: "Bob" }]));
	check("p10-header-empty-text", () => assert.deepStrictEqual(parse("", { header: true }), []));
	check("p10-header-only", () => assert.deepStrictEqual(parse("id,name\n", { header: true }), []));
	check("p10-header-quoted-names", () => assert.deepStrictEqual(parse('"a,b",c\n1,2', { header: true }), [{ "a,b": "1", c: "2" }]));
	check("p11-duplicate-header", () => errorLine("id,id\n1,2", 1, { header: true }));
	check("p11-short-record", () => errorLine("a,b\n1,2\n3\n4,5", 3, { header: true }));
	check("p11-long-record", () => errorLine("a,b\n1,2,3", 2, { header: true }));
	check("p11-record-line-after-quoted-lines", () => errorLine('a,b\n"x\ny",2\n3', 4, { header: true }));
	check("p11-empty-line-record", () => errorLine("a,b\n\n1,2", 2, { header: true }));
	check("p11-single-column-empty-line", () => assert.deepStrictEqual(parse("a\n\n1", { header: true }), [{ a: "" }, { a: "1" }]));

	check("s01-rows-type", () => assert.throws(() => m.stringifyCsv("a,b"), TypeError));
	check("s01-row-type", () => assert.throws(() => m.stringifyCsv([["a"], "b"]), TypeError));
	check("s02-conversions", () => assert.equal(m.stringifyCsv([[1, true, 10n, null, undefined, "x", -0.5]]), "1,true,10,,,x,-0.5\n"));
	check("s02-date", () => assert.equal(m.stringifyCsv([[new Date("2024-03-05T09:30:00Z")]]), "2024-03-05T09:30:00.000Z\n"));
	check("s02-object", () => assert.throws(() => m.stringifyCsv([[{}]]), TypeError));
	check("s02-array-field", () => assert.throws(() => m.stringifyCsv([[["a"]]]), TypeError));
	check("s02-symbol", () => assert.throws(() => m.stringifyCsv([[Symbol("a")]]), TypeError));
	check("s03-quote-delimiter", () => assert.equal(m.stringifyCsv([["a,b", "c"]]), '"a,b",c\n'));
	check("s03-quote-quote", () => assert.equal(m.stringifyCsv([['say "hi"']]), '"say ""hi"""\n'));
	check("s03-quote-newlines", () => assert.equal(m.stringifyCsv([["a\nb", "c\rd"]]), '"a\nb","c\rd"\n'));
	check("s03-quote-leading-space", () => assert.equal(m.stringifyCsv([[" a", "b"]]), '" a",b\n'));
	check("s03-quote-trailing-space", () => assert.equal(m.stringifyCsv([["a ", "b c"]]), '"a ",b c\n'));
	check("s03-no-quote-for-empty", () => assert.equal(m.stringifyCsv([["", "a"]]), ",a\n"));
	check("s03-custom-delimiter", () => assert.equal(m.stringifyCsv([["a;b", "c,d"]], { delimiter: ";" }), '"a;b";c,d\n'));
	check("s03-number-with-delimiter", () => assert.equal(m.stringifyCsv([[1.5]], { delimiter: "." }), '"1.5"\n'));
	check("s04-empty-rows", () => assert.equal(m.stringifyCsv([]), ""));
	check("s04-last-row-terminated", () => assert.equal(m.stringifyCsv([["a"], ["b"]]), "a\nb\n"));
	check("s04-empty-row", () => assert.equal(m.stringifyCsv([["a"], [], ["b"]]), "a\n\nb\n"));
	check("s05-round-trip", () => {
		const rows = [["plain", "", " lead", "trail ", 'q"uote'], ["multi\nline", "cr\rlf\r\n", ",", '""', "\uFEFF"], [""], ["x"]];
		assert.deepStrictEqual(m.parseCsv(m.stringifyCsv(rows)), rows);
		assert.deepStrictEqual(m.parseCsv(m.stringifyCsv(rows, { eol: "\r\n", delimiter: "\t" }), { delimiter: "\t" }), rows);
	});
};
