import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration, parseDuration } from "../src/duration.mjs";

test("parses a single segment", () => {
	assert.equal(parseDuration("90s"), 90000);
});

test("parses several segments", () => {
	assert.equal(parseDuration("1h30m"), 5400000);
});

test("formats a duration", () => {
	assert.equal(formatDuration(5400000), "1h30m");
});
