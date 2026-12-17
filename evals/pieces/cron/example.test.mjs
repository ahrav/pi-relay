import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, nextRun } from "../src/cron.mjs";

test("matches a daily time", () => {
	assert.equal(matches("30 9 * * *", new Date("2024-03-05T09:30:00Z")), true);
	assert.equal(matches("30 9 * * *", new Date("2024-03-05T09:31:00Z")), false);
});

test("finds the next run", () => {
	assert.equal(nextRun("0 12 * * *", new Date("2024-03-05T09:30:00Z")).toISOString(), "2024-03-05T12:00:00.000Z");
});

test("rejects a bad expression", () => {
	assert.throws(() => matches("* * * *", new Date()), SyntaxError);
});
