import assert from "node:assert/strict";

export default (check, m) => {
	const apply = (document, ...patch) => m.applyPatch(document, patch);
	const fails = (document, patch, index, operation) => {
		let thrown;
		try {
			m.applyPatch(document, patch);
		} catch (error) {
			thrown = error;
		}
		assert.ok(thrown instanceof m.PatchError, `expected PatchError, got ${thrown}`);
		if (index !== undefined) assert.equal(thrown.index, index);
		if (operation !== undefined) assert.equal(thrown.operation, operation);
	};

	check("j01-input-unchanged", () => {
		const document = { a: { b: [1, 2] } };
		const snapshot = JSON.stringify(document);
		apply(document, { op: "add", path: "/a/b/0", value: 0 }, { op: "remove", path: "/a/b/2" }, { op: "replace", path: "/a", value: 5 });
		assert.equal(JSON.stringify(document), snapshot);
	});
	check("j01-input-unchanged-on-failure", () => {
		const document = { a: [1] };
		try {
			apply(document, { op: "add", path: "/a/-", value: 2 }, { op: "remove", path: "/zzz" });
		} catch {}
		assert.deepStrictEqual(document, { a: [1] });
	});
	check("j02-result-independent-of-document", () => {
		const document = { keep: { n: 1 } };
		const result = apply(document, { op: "add", path: "/x", value: 1 });
		result.keep.n = 99;
		assert.equal(document.keep.n, 1);
	});
	check("j02-result-independent-of-patch-value", () => {
		const value = { n: [1] };
		const result = apply({}, { op: "add", path: "/x", value });
		value.n.push(2);
		assert.deepStrictEqual(result, { x: { n: [1] } });
	});
	check("j02-replace-root-independent", () => {
		const value = { n: 1 };
		const result = apply({}, { op: "replace", path: "", value });
		result.n = 2;
		assert.equal(value.n, 1);
	});
	check("j03-patch-not-array", () => assert.throws(() => m.applyPatch({}, { op: "add", path: "/a", value: 1 }), TypeError));
	check("j03-empty-patch-copies", () => {
		const document = { a: [1] };
		const result = m.applyPatch(document, []);
		assert.deepStrictEqual(result, document);
		assert.notEqual(result, document);
		assert.notEqual(result.a, document.a);
	});
	check("j04-sequential", () =>
		assert.deepStrictEqual(apply({}, { op: "add", path: "/a", value: [] }, { op: "add", path: "/a/-", value: 1 }, { op: "copy", from: "/a/0", path: "/b" }), { a: [1], b: 1 }));
	check("j05-index-and-operation", () => fails({ a: 1 }, [{ op: "test", path: "/a", value: 1 }, { op: "remove", path: "/missing" }], 1, "remove"));
	check("j05-error-shape", () => {
		try {
			apply({}, { op: "remove", path: "/a" });
			assert.fail("expected a failure");
		} catch (error) {
			assert.ok(error instanceof Error);
			assert.equal(error.name, "PatchError");
			assert.equal(error.index, 0);
		}
	});
	check("j05-operation-undefined", () => {
		try {
			apply({}, { op: 5, path: "/a" });
			assert.fail("expected a failure");
		} catch (error) {
			assert.ok(error instanceof m.PatchError);
			assert.equal(error.operation, undefined);
			assert.equal(error.index, 0);
		}
	});
	check("j06-null-operation", () => fails({}, [null], 0));
	check("j06-array-operation", () => fails({}, [[]], 0));
	check("j06-unknown-op", () => fails({}, [{ op: "merge", path: "/a", value: 1 }], 0, "merge"));
	check("j06-missing-path", () => fails({}, [{ op: "add", value: 1 }], 0, "add"));
	check("j06-op-case", () => fails({}, [{ op: "ADD", path: "/a", value: 1 }], 0));
	check("j07-missing-value", () => fails({}, [{ op: "add", path: "/a" }], 0, "add"));
	check("j07-null-value", () => assert.deepStrictEqual(apply({}, { op: "add", path: "/a", value: null }), { a: null }));
	check("j07-test-missing-value", () => fails({ a: 1 }, [{ op: "test", path: "/a" }], 0, "test"));
	check("j07-missing-from", () => fails({ a: 1 }, [{ op: "move", path: "/b" }], 0, "move"));
	check("j07-from-not-string", () => fails({ a: 1 }, [{ op: "copy", from: 1, path: "/b" }], 0, "copy"));

	check("p01-no-leading-slash", () => fails({ a: 1 }, [{ op: "remove", path: "a" }], 0));
	check("p02-empty-token", () => assert.deepStrictEqual(apply({ "": 1, a: 2 }, { op: "remove", path: "/" }), { a: 2 }));
	check("p02-nested-empty-token", () => assert.deepStrictEqual(apply({ a: { "": { b: 1 } } }, { op: "replace", path: "/a//b", value: 2 }), { a: { "": { b: 2 } } }));
	check("p03-slash-escape", () => assert.deepStrictEqual(apply({ "a/b": 1 }, { op: "replace", path: "/a~1b", value: 2 }), { "a/b": 2 }));
	check("p03-tilde-escape", () => assert.deepStrictEqual(apply({ "m~n": 1 }, { op: "replace", path: "/m~0n", value: 2 }), { "m~n": 2 }));
	check("p03-decode-order", () => assert.deepStrictEqual(apply({ "~1": 1, "/": 5 }, { op: "replace", path: "/~01", value: 2 }), { "~1": 2, "/": 5 }));
	check("p03-bad-escape", () => fails({ "a~b": 1 }, [{ op: "remove", path: "/a~b" }], 0));
	check("p03-trailing-tilde", () => fails({ "a~": 1 }, [{ op: "remove", path: "/a~" }], 0));
	check("p04-own-members-only", () => fails({}, [{ op: "test", path: "/toString", value: null }], 0));
	check("p04-inherited-remove", () => fails({}, [{ op: "remove", path: "/constructor" }], 0));
	check("p05-leading-zero", () => fails({ a: [1, 2] }, [{ op: "remove", path: "/a/01" }], 0));
	check("p05-negative", () => fails({ a: [1, 2] }, [{ op: "remove", path: "/a/-1" }], 0));
	check("p05-decimal", () => fails({ a: [1, 2] }, [{ op: "replace", path: "/a/1.0", value: 0 }], 0));
	check("p05-exponent", () => fails({ a: [1, 2] }, [{ op: "replace", path: "/a/1e0", value: 0 }], 0));
	check("p05-out-of-bounds", () => fails({ a: [1, 2] }, [{ op: "replace", path: "/a/2", value: 0 }], 0));
	check("p05-member-name-on-array", () => fails({ a: [1, 2] }, [{ op: "test", path: "/a/length", value: 2 }], 0));
	check("p06-dash-append", () => assert.deepStrictEqual(apply({ a: [1] }, { op: "add", path: "/a/-", value: 2 }), { a: [1, 2] }));
	check("p06-index-at-length", () => assert.deepStrictEqual(apply({ a: [1] }, { op: "add", path: "/a/1", value: 2 }), { a: [1, 2] }));
	check("p06-dash-remove", () => fails({ a: [1] }, [{ op: "remove", path: "/a/-" }], 0));
	check("p06-dash-replace", () => fails({ a: [1] }, [{ op: "replace", path: "/a/-", value: 2 }], 0));
	check("p06-dash-mid-path", () => fails({ a: [[1]] }, [{ op: "add", path: "/a/-/0", value: 2 }], 0));
	check("p06-dash-from", () => fails({ a: [1] }, [{ op: "copy", from: "/a/-", path: "/b" }], 0));
	check("p06-move-to-dash", () => assert.deepStrictEqual(apply({ a: [1, 2], b: 3 }, { op: "move", from: "/b", path: "/a/-" }), { a: [1, 2, 3] }));
	check("p07-descend-primitive", () => fails({ a: 1 }, [{ op: "add", path: "/a/b", value: 1 }], 0));
	check("p07-descend-null", () => fails({ a: null }, [{ op: "add", path: "/a/b", value: 1 }], 0));
	check("p07-descend-string", () => fails({ a: "xyz" }, [{ op: "test", path: "/a/0", value: "x" }], 0));
	check("p08-proto-member", () => {
		const result = apply({}, { op: "add", path: "/__proto__", value: { polluted: true } });
		assert.ok(Object.hasOwn(result, "__proto__"));
		assert.equal(Object.getPrototypeOf(result), Object.prototype);
		assert.equal({}.polluted, undefined);
		assert.equal(result.polluted, undefined);
	});
	check("p08-proto-preserved-in-copy", () => {
		const document = JSON.parse('{"a":{"__proto__":{"x":1}}}');
		const result = apply(document, { op: "add", path: "/b", value: 1 });
		assert.ok(Object.hasOwn(result.a, "__proto__"));
		assert.deepStrictEqual(Object.keys(result.a), ["__proto__"]);
	});

	check("o01-add-root", () => assert.deepStrictEqual(apply({ a: 1 }, { op: "add", path: "", value: [1] }), [1]));
	check("o01-add-replaces-member", () => assert.deepStrictEqual(apply({ a: 1 }, { op: "add", path: "/a", value: 2 }), { a: 2 }));
	check("o01-add-inserts", () => assert.deepStrictEqual(apply([1, 3], { op: "add", path: "/1", value: 2 }), [1, 2, 3]));
	check("o01-add-beyond-length", () => fails({ a: [1] }, [{ op: "add", path: "/a/2", value: 2 }], 0));
	check("o01-add-missing-parent", () => fails({}, [{ op: "add", path: "/a/b", value: 1 }], 0));
	check("o02-remove-missing", () => fails({ a: 1 }, [{ op: "remove", path: "/b" }], 0));
	check("o02-remove-root", () => fails({ a: 1 }, [{ op: "remove", path: "" }], 0));
	check("o02-remove-shifts", () => assert.deepStrictEqual(apply([1, 2, 3], { op: "remove", path: "/0" }), [2, 3]));
	check("o03-replace-missing", () => fails({ a: 1 }, [{ op: "replace", path: "/b", value: 1 }], 0));
	check("o03-replace-root", () => assert.deepStrictEqual(apply({ a: 1 }, { op: "replace", path: "", value: null }), null));
	check("o03-replace-element", () => assert.deepStrictEqual(apply([1, 2, 3], { op: "replace", path: "/1", value: "x" }), [1, "x", 3]));
	check("o03-replace-keeps-member-order", () => assert.deepStrictEqual(Object.keys(apply({ a: 1, b: 2, c: 3 }, { op: "replace", path: "/a", value: 9 })).sort(), ["a", "b", "c"]));
	check("o04-move-member", () => assert.deepStrictEqual(apply({ a: { b: 1 }, c: {} }, { op: "move", from: "/a/b", path: "/c/d" }), { a: {}, c: { d: 1 } }));
	check("o04-move-within-array", () => assert.deepStrictEqual(apply([1, 2, 3, 4], { op: "move", from: "/0", path: "/2" }), [2, 3, 1, 4]));
	check("o04-move-same-location", () => assert.deepStrictEqual(apply({ a: [1, 2] }, { op: "move", from: "/a/1", path: "/a/1" }), { a: [1, 2] }));
	check("o04-move-same-location-missing", () => fails({ a: 1 }, [{ op: "move", from: "/b", path: "/b" }], 0));
	check("o04-move-into-child", () => fails({ a: { b: {} } }, [{ op: "move", from: "/a", path: "/a/b/c" }], 0, "move"));
	check("o04-move-missing-from", () => fails({ a: 1 }, [{ op: "move", from: "/x", path: "/y" }], 0));
	check("o04-move-sibling-prefix-name", () => assert.deepStrictEqual(apply({ a: 1, ab: {} }, { op: "move", from: "/a", path: "/ab/c" }), { ab: { c: 1 } }));
	check("o05-copy-independent", () => {
		const result = apply({ a: { list: [1] } }, { op: "copy", from: "/a", path: "/b" }, { op: "add", path: "/b/list/-", value: 2 });
		assert.deepStrictEqual(result, { a: { list: [1] }, b: { list: [1, 2] } });
	});
	check("o05-copy-missing-from", () => fails({ a: 1 }, [{ op: "copy", from: "/x", path: "/y" }], 0));
	check("o05-copy-into-array", () => assert.deepStrictEqual(apply({ a: [1, 2] }, { op: "copy", from: "/a/0", path: "/a/2" }), { a: [1, 2, 1] }));
	check("o06-test-key-order", () => assert.deepStrictEqual(apply({ a: { x: 1, y: [1, { p: 1, q: 2 }] } }, { op: "test", path: "/a", value: { y: [1, { q: 2, p: 1 }], x: 1 } }), { a: { x: 1, y: [1, { p: 1, q: 2 }] } }));
	check("o06-test-type", () => fails({ a: 1 }, [{ op: "test", path: "/a", value: "1" }], 0, "test"));
	check("o06-test-array-order", () => fails({ a: [1, 2] }, [{ op: "test", path: "/a", value: [2, 1] }], 0));
	check("o06-test-array-vs-object", () => fails({ a: [] }, [{ op: "test", path: "/a", value: {} }], 0));
	check("o06-test-null-vs-missing", () => fails({ a: null }, [{ op: "test", path: "/b", value: null }], 0));
	check("o06-test-null", () => assert.deepStrictEqual(apply({ a: null }, { op: "test", path: "/a", value: null }), { a: null }));
	check("o06-test-extra-member", () => fails({ a: { x: 1 } }, [{ op: "test", path: "/a", value: { x: 1, y: 2 } }], 0));
	check("o06-test-root", () => assert.deepStrictEqual(apply([1, 2], { op: "test", path: "", value: [1, 2] }), [1, 2]));
	check("o07-replace-value-copied", () => {
		const value = [1];
		const result = apply({ a: 0 }, { op: "replace", path: "/a", value });
		value.push(2);
		assert.deepStrictEqual(result, { a: [1] });
	});
};
