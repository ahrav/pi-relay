import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, maxSatisfying, satisfies } from "../src/semver.mjs";

test("compares versions", () => {
	assert.equal(compare("1.2.3", "1.10.0"), -1);
});

test("matches a caret range", () => {
	assert.equal(satisfies("1.4.0", "^1.2.3"), true);
	assert.equal(satisfies("2.0.0", "^1.2.3"), false);
});

test("finds the highest match", () => {
	assert.equal(maxSatisfying(["1.0.0", "1.5.0", "2.0.0"], "1.x"), "1.5.0");
});
