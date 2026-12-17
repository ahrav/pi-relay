import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPatch, PatchError } from "../src/json-patch.mjs";

test("adds a member", () => {
	assert.deepEqual(applyPatch({ a: 1 }, [{ op: "add", path: "/b", value: 2 }]), { a: 1, b: 2 });
});

test("removes an array element", () => {
	assert.deepEqual(applyPatch({ list: [1, 2, 3] }, [{ op: "remove", path: "/list/1" }]), { list: [1, 3] });
});

test("fails a test operation", () => {
	assert.throws(() => applyPatch({ a: 1 }, [{ op: "test", path: "/a", value: 2 }]), PatchError);
});
