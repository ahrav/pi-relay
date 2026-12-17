import assert from "node:assert/strict";
import { test } from "node:test";
import { IntervalSet } from "../src/interval-set.mjs";

test("merges overlapping intervals", () => {
	const set = new IntervalSet().add(1, 5).add(3, 8);
	assert.deepEqual(set.toArray(), [[1, 8]]);
});

test("removes a range", () => {
	const set = new IntervalSet([[0, 10]]).remove(0, 4);
	assert.deepEqual(set.toArray(), [[4, 10]]);
	assert.equal(set.has(4), true);
	assert.equal(set.has(3), false);
});

test("counts integers", () => {
	assert.equal(new IntervalSet([[0, 10], [20, 25]]).size, 15);
});
