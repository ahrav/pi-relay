import assert from "node:assert/strict";
import { test } from "node:test";
import { Cache } from "../src/cache.mjs";

test("stores and reads a value", () => {
	const cache = new Cache();
	cache.set("a", 1);
	assert.equal(cache.get("a"), 1);
});

test("evicts the least recently used entry", () => {
	const cache = new Cache({ maxEntries: 2 });
	cache.set("a", 1);
	cache.set("b", 2);
	cache.set("c", 3);
	assert.equal(cache.has("a"), false);
	assert.equal(cache.size, 2);
});

test("expires an entry", () => {
	let time = 0;
	const cache = new Cache({ ttl: 100, now: () => time });
	cache.set("a", 1);
	time = 500;
	assert.equal(cache.get("a"), undefined);
});
