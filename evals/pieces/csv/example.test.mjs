import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv, stringifyCsv } from "../src/csv.mjs";

test("parses records", () => {
	assert.deepEqual(parseCsv("a,b\nc,d\n"), [
		["a", "b"],
		["c", "d"],
	]);
});

test("parses a quoted field", () => {
	assert.deepEqual(parseCsv('"x,y",z'), [["x,y", "z"]]);
});

test("writes records", () => {
	assert.equal(stringifyCsv([["a", "b,c"]]), 'a,"b,c"\n');
});
