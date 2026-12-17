import assert from "node:assert/strict";

export default (check, m) => {
	// A cache with a controllable clock and a log of evictions.
	const make = (options = {}) => {
		const clock = { time: 0 };
		const log = [];
		const cache = new m.Cache({ now: () => clock.time, onEvict: (key, value, reason) => log.push([key, value, reason]), ...options });
		return { cache, clock, log };
	};

	check("c01-max-entries-zero", () => assert.throws(() => new m.Cache({ maxEntries: 0 }), RangeError));
	check("c01-max-entries-fraction", () => assert.throws(() => new m.Cache({ maxEntries: 1.5 }), RangeError));
	check("c01-max-entries-nan", () => assert.throws(() => new m.Cache({ maxEntries: Number.NaN }), RangeError));
	check("c01-max-weight-zero", () => assert.throws(() => new m.Cache({ maxWeight: 0 }), RangeError));
	check("c01-ttl-negative", () => assert.throws(() => new m.Cache({ ttl: -1 }), RangeError));
	check("c01-ttl-nan", () => assert.throws(() => new m.Cache({ ttl: Number.NaN }), RangeError));
	check("c01-defaults", () => {
		const cache = new m.Cache();
		for (let i = 0; i < 500; i++) cache.set(i, i);
		assert.equal(cache.size, 500);
		assert.equal(cache.totalWeight, 500);
	});
	check("c01-fractional-max-weight", () => {
		const cache = new m.Cache({ maxWeight: 2.5 });
		assert.equal(cache.set("a", 1, { weight: 2.5 }), true);
		assert.equal(cache.set("b", 1, { weight: 2.6 }), false);
	});

	check("e01-nan-key", () => {
		const { cache } = make();
		cache.set(Number.NaN, "x");
		assert.equal(cache.get(Number.NaN), "x");
	});
	check("e01-object-identity", () => {
		const { cache } = make();
		const key = {};
		cache.set(key, 1);
		assert.equal(cache.get(key), 1);
		assert.equal(cache.has({}), false);
	});
	check("e02-undefined-value", () => {
		const { cache } = make();
		cache.set("a", undefined);
		assert.equal(cache.has("a"), true);
		assert.equal(cache.get("a"), undefined);
		assert.equal(cache.size, 1);
	});
	check("e03-expiry-boundary", () => {
		const { cache, clock } = make({ ttl: 100 });
		cache.set("a", 1);
		clock.time = 99;
		assert.equal(cache.has("a"), true);
		clock.time = 100;
		assert.equal(cache.has("a"), false);
	});
	check("e03-infinite-ttl", () => {
		const { cache, clock } = make();
		cache.set("a", 1);
		clock.time = Number.MAX_SAFE_INTEGER;
		assert.equal(cache.get("a"), 1);
	});
	check("e04-get-updates-recency", () => {
		const { cache } = make({ maxEntries: 2 });
		cache.set("a", 1);
		cache.set("b", 2);
		cache.get("a");
		cache.set("c", 3);
		assert.deepStrictEqual(cache.keys(), ["c", "a"]);
	});
	check("e04-set-existing-updates-recency", () => {
		const { cache } = make({ maxEntries: 2 });
		cache.set("a", 1);
		cache.set("b", 2);
		cache.set("a", 10);
		cache.set("c", 3);
		assert.deepStrictEqual(cache.keys(), ["c", "a"]);
	});
	check("e04-has-keeps-recency", () => {
		const { cache } = make({ maxEntries: 2 });
		cache.set("a", 1);
		cache.set("b", 2);
		cache.has("a");
		cache.set("c", 3);
		assert.deepStrictEqual(cache.keys(), ["c", "b"]);
	});

	check("v01-state-updated-before-callback", () => {
		const seen = [];
		const cache = new m.Cache({ maxEntries: 1, onEvict: (key, _value, reason) => seen.push([key, reason, cache.has(key)]) });
		cache.set("a", 1);
		cache.set("b", 2);
		cache.delete("b");
		assert.deepStrictEqual(seen, [
			["a", "evicted", false],
			["b", "deleted", false],
		]);
	});
	check("v01-replaced-sees-new-value", () => {
		const seen = [];
		const cache = new m.Cache({ onEvict: (key, value, reason) => seen.push([value, reason, cache.peek(key)]) });
		cache.set("a", 1);
		cache.set("a", 2);
		assert.deepStrictEqual(seen, [[1, "replaced", 2]]);
	});
	check("v02-eviction-order", () => {
		const { cache, log } = make({ maxWeight: 10 });
		cache.set("a", 1, { weight: 3 });
		cache.set("b", 2, { weight: 3 });
		cache.set("c", 3, { weight: 3 });
		cache.get("a");
		cache.set("d", 4, { weight: 9 });
		assert.deepStrictEqual(log, [
			["b", 2, "evicted"],
			["c", 3, "evicted"],
			["a", 1, "evicted"],
		]);
		assert.deepStrictEqual(cache.keys(), ["d"]);
	});
	check("v02-clear-order", () => {
		const { cache, log } = make();
		cache.set("a", 1);
		cache.set("b", 2);
		cache.get("a");
		cache.clear();
		assert.deepStrictEqual(log, [
			["b", 2, "cleared"],
			["a", 1, "cleared"],
		]);
	});

	check("g01-get-expired", () => {
		const { cache, clock, log } = make({ ttl: 10 });
		cache.set("a", 1);
		clock.time = 10;
		assert.equal(cache.get("a"), undefined);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
		assert.equal(cache.get("a"), undefined);
		assert.equal(log.length, 1);
	});
	check("g01-get-keeps-expiry", () => {
		const { cache, clock } = make({ ttl: 100 });
		cache.set("a", 1);
		clock.time = 60;
		assert.equal(cache.get("a"), 1);
		clock.time = 100;
		assert.equal(cache.get("a"), undefined);
	});
	check("g02-peek-keeps-recency", () => {
		const { cache } = make({ maxEntries: 2 });
		cache.set("a", 1);
		cache.set("b", 2);
		assert.equal(cache.peek("a"), 1);
		cache.set("c", 3);
		assert.deepStrictEqual(cache.keys(), ["c", "b"]);
	});
	check("g02-peek-expired", () => {
		const { cache, clock, log } = make({ ttl: 10 });
		cache.set("a", 1);
		clock.time = 11;
		assert.equal(cache.peek("a"), undefined);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
	});
	check("g03-has-expired-removes", () => {
		const { cache, clock, log } = make({ ttl: 10 });
		cache.set("a", 1);
		clock.time = 10;
		assert.equal(cache.has("a"), false);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
	});

	check("s01-weight-option", () => {
		const { cache } = make({ weigh: () => 5 });
		cache.set("a", 1, { weight: 2 });
		cache.set("b", 1);
		assert.equal(cache.totalWeight, 7);
	});
	check("s01-weight-zero-option", () => {
		const { cache } = make({ weigh: () => 5 });
		cache.set("a", 1, { weight: 0 });
		assert.equal(cache.totalWeight, 0);
	});
	check("s01-weigh-arguments", () => {
		const calls = [];
		const cache = new m.Cache({ weigh: (value, key) => (calls.push([value, key]), 1) });
		cache.set("k", "v");
		assert.deepStrictEqual(calls, [["v", "k"]]);
	});
	check("s01-negative-weight", () => {
		const { cache } = make();
		cache.set("a", 1);
		assert.throws(() => cache.set("a", 2, { weight: -1 }), RangeError);
		assert.equal(cache.get("a"), 1);
	});
	check("s01-nan-weight", () => assert.throws(() => make({ weigh: () => Number.NaN }).cache.set("a", 1), RangeError));
	check("s01-infinite-weight", () => assert.throws(() => make().cache.set("a", 1, { weight: Infinity }), RangeError));
	check("s01-ttl-option", () => {
		const { cache, clock } = make({ ttl: 100 });
		cache.set("a", 1, { ttl: 10 });
		cache.set("b", 2, { ttl: Infinity });
		clock.time = 10;
		assert.equal(cache.has("a"), false);
		clock.time = 1e12;
		assert.equal(cache.has("b"), true);
	});
	check("s01-zero-ttl", () => {
		const { cache, log } = make();
		cache.set("a", 1);
		assert.throws(() => cache.set("a", 2, { ttl: 0 }), RangeError);
		assert.equal(cache.get("a"), 1);
		assert.equal(log.length, 0);
	});
	check("s02-returns-true", () => assert.equal(make().cache.set("a", 1), true));
	check("s02-replace-resets-expiry-and-weight", () => {
		const { cache, clock, log } = make({ ttl: 100 });
		cache.set("a", 1, { weight: 4 });
		clock.time = 90;
		cache.set("a", 2, { weight: 1 });
		clock.time = 150;
		assert.equal(cache.get("a"), 2);
		assert.equal(cache.totalWeight, 1);
		assert.deepStrictEqual(log, [["a", 1, "replaced"]]);
	});
	check("s02-replace-expired-reason", () => {
		const { cache, clock, log } = make({ ttl: 10 });
		cache.set("a", 1);
		clock.time = 10;
		cache.set("a", 2);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
		assert.equal(cache.get("a"), 2);
	});
	check("s03-oversize-rejected", () => {
		const { cache, log } = make({ maxWeight: 10 });
		cache.set("a", 1, { weight: 5 });
		assert.equal(cache.set("b", 2, { weight: 11 }), false);
		assert.equal(cache.has("b"), false);
		assert.deepStrictEqual(cache.keys(), ["a"]);
		assert.equal(log.length, 0);
	});
	check("s03-oversize-removes-existing", () => {
		const { cache, log } = make({ maxWeight: 10 });
		cache.set("a", 1, { weight: 5 });
		assert.equal(cache.set("a", 2, { weight: 11 }), false);
		assert.equal(cache.has("a"), false);
		assert.equal(cache.totalWeight, 0);
		assert.deepStrictEqual(log, [["a", 1, "deleted"]]);
	});
	check("s03-oversize-removes-expired-existing", () => {
		const { cache, clock, log } = make({ maxWeight: 10, ttl: 10 });
		cache.set("a", 1, { weight: 5 });
		clock.time = 10;
		assert.equal(cache.set("a", 2, { weight: 11 }), false);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
	});
	check("s03-weight-equal-to-max", () => {
		const { cache } = make({ maxWeight: 10 });
		assert.equal(cache.set("a", 1, { weight: 10 }), true);
		assert.equal(cache.totalWeight, 10);
	});
	check("s04-expired-removed-before-live", () => {
		const { cache, clock, log } = make({ maxEntries: 2 });
		cache.set("live", 1);
		cache.set("short", 2, { ttl: 10 });
		clock.time = 20;
		cache.set("new", 3);
		assert.deepStrictEqual(log, [["short", 2, "expired"]]);
		assert.deepStrictEqual(cache.keys(), ["new", "live"]);
	});
	check("s04-expired-kept-while-within-limits", () => {
		const { cache, clock, log } = make({ maxEntries: 3 });
		cache.set("short", 1, { ttl: 10 });
		clock.time = 20;
		cache.set("b", 2);
		assert.equal(log.length, 0);
	});
	check("s04-weight-eviction", () => {
		const { cache, log } = make({ maxWeight: 10 });
		cache.set("a", 1, { weight: 6 });
		cache.set("b", 2, { weight: 4 });
		cache.set("c", 3, { weight: 1 });
		assert.deepStrictEqual(log, [["a", 1, "evicted"]]);
		assert.equal(cache.totalWeight, 5);
	});
	check("s04-replace-heavier-evicts-others", () => {
		const { cache, log } = make({ maxWeight: 10 });
		cache.set("a", 1, { weight: 5 });
		cache.set("b", 2, { weight: 5 });
		cache.set("a", 3, { weight: 8 });
		assert.deepStrictEqual(log, [
			["a", 1, "replaced"],
			["b", 2, "evicted"],
		]);
		assert.deepStrictEqual(cache.keys(), ["a"]);
	});

	check("d01-delete-live", () => {
		const { cache, log } = make();
		cache.set("a", 1);
		assert.equal(cache.delete("a"), true);
		assert.deepStrictEqual(log, [["a", 1, "deleted"]]);
		assert.equal(cache.delete("a"), false);
		assert.equal(log.length, 1);
	});
	check("d01-delete-expired", () => {
		const { cache, clock, log } = make({ ttl: 10 });
		cache.set("a", 1);
		clock.time = 10;
		assert.equal(cache.delete("a"), false);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
	});
	check("d01-delete-updates-weight", () => {
		const { cache } = make();
		cache.set("a", 1, { weight: 4 });
		cache.set("b", 1, { weight: 3 });
		cache.delete("a");
		assert.equal(cache.totalWeight, 3);
	});
	check("l01-clear-reasons", () => {
		const { cache, clock, log } = make();
		cache.set("a", 1, { ttl: 10 });
		cache.set("b", 2);
		clock.time = 10;
		cache.clear();
		assert.deepStrictEqual(log, [
			["a", 1, "expired"],
			["b", 2, "cleared"],
		]);
		assert.equal(cache.size, 0);
		assert.equal(cache.totalWeight, 0);
	});
	check("n01-prune", () => {
		const { cache, clock, log } = make();
		cache.set("a", 1, { ttl: 10 });
		cache.set("b", 2, { ttl: 20 });
		cache.set("c", 3);
		clock.time = 20;
		assert.equal(cache.prune(), 2);
		assert.deepStrictEqual(log, [
			["a", 1, "expired"],
			["b", 2, "expired"],
		]);
		assert.equal(cache.prune(), 0);
	});
	check("k01-keys-order", () => {
		const { cache } = make();
		cache.set("a", 1);
		cache.set("b", 2);
		cache.set("c", 3);
		cache.get("a");
		assert.deepStrictEqual(cache.keys(), ["a", "c", "b"]);
	});
	check("k01-keys-prunes", () => {
		const { cache, clock, log } = make();
		cache.set("a", 1, { ttl: 10 });
		cache.set("b", 2);
		clock.time = 10;
		assert.deepStrictEqual(cache.keys(), ["b"]);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
	});
	check("k01-keys-fresh-array", () => {
		const { cache } = make();
		cache.set("a", 1);
		cache.keys().push("zzz");
		assert.deepStrictEqual(cache.keys(), ["a"]);
	});
	check("z01-size-prunes", () => {
		const { cache, clock, log } = make();
		cache.set("a", 1, { ttl: 10, weight: 7 });
		cache.set("b", 2, { weight: 2 });
		clock.time = 10;
		assert.equal(cache.size, 1);
		assert.equal(cache.totalWeight, 2);
		assert.deepStrictEqual(log, [["a", 1, "expired"]]);
	});
	check("c02-time-only-from-now", () => {
		const realNow = Date.now;
		Date.now = () => {
			throw new Error("Date.now must not be called");
		};
		try {
			const { cache, clock } = make({ ttl: 5 });
			cache.set("a", 1);
			clock.time = 4;
			assert.equal(cache.get("a"), 1);
		} finally {
			Date.now = realNow;
		}
	});
};
