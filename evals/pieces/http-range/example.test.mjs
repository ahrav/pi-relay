import assert from "node:assert/strict";
import { test } from "node:test";
import { contentRange, parseRange } from "../src/http-range.mjs";

test("resolves a simple range", () => {
	assert.deepEqual(parseRange("bytes=0-99", 1000), { type: "ranges", ranges: [{ start: 0, end: 99 }] });
});

test("resolves an open-ended range", () => {
	assert.deepEqual(parseRange("bytes=900-", 1000), { type: "ranges", ranges: [{ start: 900, end: 999 }] });
});

test("formats Content-Range", () => {
	assert.equal(contentRange({ start: 0, end: 99 }, 1000), "bytes 0-99/1000");
});
