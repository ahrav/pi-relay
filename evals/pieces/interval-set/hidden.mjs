import assert from "node:assert/strict";

export default (check, m) => {
	const set = (...pairs) => new m.IntervalSet(pairs);
	const arr = (s) => s.toArray();

	check("i01-half-open", () => {
		const s = set([2, 5]);
		assert.equal(s.has(2), true);
		assert.equal(s.has(4), true);
		assert.equal(s.has(5), false);
		assert.equal(s.has(1), false);
	});
	check("i02-type", () => {
		assert.throws(() => set().add("1", 2), TypeError);
		assert.throws(() => set().add(1, null), TypeError);
		assert.throws(() => set().has("1"), TypeError);
		assert.throws(() => set().remove(undefined, 2), TypeError);
	});
	check("i02-not-integer", () => {
		assert.throws(() => set().add(1.5, 2), RangeError);
		assert.throws(() => set().add(0, Number.POSITIVE_INFINITY), RangeError);
		assert.throws(() => set().has(Number.NaN), RangeError);
		assert.throws(() => set().add(0, 2 ** 53), RangeError);
	});
	check("i02-reversed", () => {
		assert.throws(() => set().add(5, 4), RangeError);
		assert.throws(() => set().remove(5, 4), RangeError);
		assert.throws(() => set().intersects(5, 4), RangeError);
		assert.throws(() => set().contains(5, 4), RangeError);
		assert.throws(() => set().complement(5, 4), RangeError);
	});
	check("i02-constructor-validates", () => {
		assert.throws(() => set([1, 2], [5, 4]), RangeError);
		assert.throws(() => set(["a", 2]), TypeError);
	});
	check("i02-failed-add-leaves-set", () => {
		const s = set([1, 3]);
		assert.throws(() => s.add(5, 4), RangeError);
		assert.deepStrictEqual(arr(s), [[1, 3]]);
	});
	check("i03-empty-add-remove", () => {
		const s = set([1, 5]);
		s.add(9, 9).remove(3, 3);
		assert.deepStrictEqual(arr(s), [[1, 5]]);
	});
	check("i03-empty-intersects", () => {
		assert.equal(set([1, 5]).intersects(3, 3), false);
		assert.equal(set().intersects(0, 0), false);
	});
	check("i03-empty-contains", () => {
		assert.equal(set([1, 5]).contains(3, 3), true);
		assert.equal(set([1, 5]).contains(9, 9), true);
		assert.equal(set().contains(0, 0), true);
	});

	check("n01-merge-touching-after", () => assert.deepStrictEqual(arr(set([1, 3]).add(3, 5)), [[1, 5]]));
	check("n01-merge-touching-before", () => assert.deepStrictEqual(arr(set([3, 5]).add(1, 3)), [[1, 5]]));
	check("n01-merge-bridges-two", () => assert.deepStrictEqual(arr(set([1, 3], [5, 7]).add(3, 5)), [[1, 7]]));
	check("n01-merge-many", () => assert.deepStrictEqual(arr(set([1, 2], [4, 5], [7, 8], [20, 30]).add(0, 10)), [[0, 10], [20, 30]]));
	check("n01-sorted", () => assert.deepStrictEqual(arr(set([10, 12], [1, 2], [5, 6])), [[1, 2], [5, 6], [10, 12]]));
	check("n01-gap-of-one-kept", () => assert.deepStrictEqual(arr(set([1, 3], [4, 6])), [[1, 3], [4, 6]]));
	check("n01-contained-add", () => assert.deepStrictEqual(arr(set([1, 10]).add(3, 5)), [[1, 10]]));
	check("n01-negative-values", () => assert.deepStrictEqual(arr(set([-5, -2], [-2, 0], [3, 4])), [[-5, 0], [3, 4]]));
	check("n02-no-empty-interval-stored", () => {
		assert.deepStrictEqual(arr(set([4, 4])), []);
		assert.deepStrictEqual(arr(set([1, 5]).remove(1, 5)), []);
	});

	check("m01-no-argument", () => assert.deepStrictEqual(arr(new m.IntervalSet()), []));
	check("m01-iterable", () => {
		const pairs = new Set([[5, 6], [1, 2]]);
		assert.deepStrictEqual(arr(new m.IntervalSet(pairs)), [[1, 2], [5, 6]]);
	});
	check("m02-add-returns-this", () => {
		const s = set();
		assert.equal(s.add(1, 2), s);
		assert.equal(s.add(3, 3), s);
	});
	check("m03-remove-returns-this", () => {
		const s = set([1, 5]);
		assert.equal(s.remove(1, 2), s);
		assert.equal(s.remove(9, 9), s);
	});
	check("m03-remove-splits", () => assert.deepStrictEqual(arr(set([1, 10]).remove(3, 5)), [[1, 3], [5, 10]]));
	check("m03-remove-across-intervals", () => assert.deepStrictEqual(arr(set([1, 5], [7, 9], [12, 20]).remove(3, 15)), [[1, 3], [15, 20]]));
	check("m03-remove-absent", () => assert.deepStrictEqual(arr(set([1, 5]).remove(5, 9).remove(-3, 1)), [[1, 5]]));
	check("m03-remove-edges", () => assert.deepStrictEqual(arr(set([1, 5]).remove(1, 2).remove(4, 5)), [[2, 4]]));
	check("m03-remove-single-integer", () => assert.deepStrictEqual(arr(set([1, 4]).remove(2, 3)), [[1, 2], [3, 4]]));
	check("m04-has-boundaries", () => {
		const s = set([1, 3], [5, 7]);
		assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7].map((n) => s.has(n)), [false, true, true, false, false, true, true, false]);
	});
	check("m05-intersects", () => {
		const s = set([5, 10]);
		assert.equal(s.intersects(0, 5), false);
		assert.equal(s.intersects(0, 6), true);
		assert.equal(s.intersects(9, 20), true);
		assert.equal(s.intersects(10, 20), false);
		assert.equal(s.intersects(6, 7), true);
		assert.equal(s.intersects(0, 100), true);
	});
	check("m06-contains", () => {
		const s = set([5, 10], [11, 15]);
		assert.equal(s.contains(5, 10), true);
		assert.equal(s.contains(6, 9), true);
		assert.equal(s.contains(5, 11), false);
		assert.equal(s.contains(9, 12), false);
		assert.equal(s.contains(4, 6), false);
		assert.equal(s.contains(11, 15), true);
	});
	check("m06-contains-across-merged", () => assert.equal(set([1, 5]).add(5, 9).contains(3, 7), true));
	check("m07-to-array-fresh", () => {
		const s = set([1, 5]);
		const out = arr(s);
		out[0][1] = 99;
		out.push([200, 300]);
		assert.deepStrictEqual(arr(s), [[1, 5]]);
		assert.equal(s.has(50), false);
	});
	check("m07-constructor-input-not-aliased", () => {
		const pair = [1, 5];
		const s = new m.IntervalSet([pair]);
		pair[1] = 99;
		assert.deepStrictEqual(arr(s), [[1, 5]]);
	});
	check("m08-iterator", () => {
		const s = set([5, 6], [1, 2]);
		assert.deepStrictEqual([...s], [[1, 2], [5, 6]]);
		const [first] = s;
		first[0] = -100;
		assert.deepStrictEqual(arr(s), [[1, 2], [5, 6]]);
	});
	check("m09-size", () => {
		assert.equal(set().size, 0);
		assert.equal(set([1, 5], [10, 11]).size, 5);
		assert.equal(set([-3, 3]).size, 6);
		assert.equal(set([0, Number.MAX_SAFE_INTEGER]).size, Number.MAX_SAFE_INTEGER);
	});
	check("m09-is-empty", () => {
		assert.equal(set().isEmpty, true);
		assert.equal(set([1, 2]).isEmpty, false);
		assert.equal(set([1, 2]).remove(0, 5).isEmpty, true);
	});
	check("m10-union", () => {
		const a = set([1, 3], [8, 10]);
		const b = set([3, 5], [20, 21]);
		assert.deepStrictEqual(arr(a.union(b)), [[1, 5], [8, 10], [20, 21]]);
		assert.deepStrictEqual(arr(a), [[1, 3], [8, 10]]);
		assert.deepStrictEqual(arr(b), [[3, 5], [20, 21]]);
	});
	check("m10-intersection", () => {
		const a = set([1, 10], [20, 30]);
		const b = set([5, 25]);
		assert.deepStrictEqual(arr(a.intersection(b)), [[5, 10], [20, 25]]);
		assert.deepStrictEqual(arr(a), [[1, 10], [20, 30]]);
	});
	check("m10-intersection-touching-is-empty", () => {
		const out = set([1, 5]).intersection(set([5, 9]));
		assert.deepStrictEqual(arr(out), []);
		assert.equal(out.isEmpty, true);
		assert.equal(out.size, 0);
	});
	check("m10-intersection-many", () => assert.deepStrictEqual(arr(set([0, 3], [4, 7], [8, 11]).intersection(set([2, 5], [6, 9]))), [[2, 3], [4, 5], [6, 7], [8, 9]]));
	check("m10-difference", () => {
		const a = set([1, 10]);
		const b = set([3, 5], [7, 20]);
		assert.deepStrictEqual(arr(a.difference(b)), [[1, 3], [5, 7]]);
		assert.deepStrictEqual(arr(a), [[1, 10]]);
		assert.deepStrictEqual(arr(b), [[3, 5], [7, 20]]);
	});
	check("m10-new-set", () => {
		const a = set([1, 3]);
		const u = a.union(set());
		assert.notEqual(u, a);
		u.add(10, 20);
		assert.deepStrictEqual(arr(a), [[1, 3]]);
	});
	check("m10-type", () => {
		assert.throws(() => set().union([[1, 2]]), TypeError);
		assert.throws(() => set().intersection(null), TypeError);
		assert.throws(() => set().difference({}), TypeError);
	});
	check("m11-complement", () => {
		const s = set([3, 5], [8, 10]);
		assert.deepStrictEqual(arr(s.complement(0, 12)), [[0, 3], [5, 8], [10, 12]]);
		assert.deepStrictEqual(arr(s.complement(4, 9)), [[5, 8]]);
		assert.deepStrictEqual(arr(s.complement(3, 5)), []);
		assert.deepStrictEqual(arr(set().complement(1, 4)), [[1, 4]]);
		assert.deepStrictEqual(arr(s), [[3, 5], [8, 10]]);
	});
	check("m12-equals", () => {
		assert.equal(set([1, 3], [3, 5]).equals(set([1, 5])), true);
		assert.equal(set([1, 5]).equals(set([1, 4])), false);
		assert.equal(set([1, 5]).equals(set([1, 5], [7, 8])), false);
		assert.equal(set().equals(set()), true);
	});
	check("m12-equals-other-types", () => {
		assert.equal(set([1, 5]).equals([[1, 5]]), false);
		assert.equal(set().equals(null), false);
		assert.equal(set().equals(undefined), false);
	});
	check("n01-normal-form-after-mixed-operations", () => {
		const s = set();
		for (let i = 0; i < 40; i += 2) s.add(i, i + 1);
		for (let i = 1; i < 40; i += 4) s.add(i, i + 1);
		s.remove(10, 20);
		const out = arr(s);
		for (let i = 0; i + 1 < out.length; i++) assert.ok(out[i][1] < out[i + 1][0], "intervals must not touch or overlap");
		assert.deepStrictEqual(out.slice(0, 3), [[0, 3], [4, 7], [8, 10]]);
		assert.equal(s.size, 23);
	});
};
