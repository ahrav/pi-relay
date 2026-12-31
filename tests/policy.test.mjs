import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const text = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the packaged policy and role are the ones that a host names by evals/policy/v2", () => {
	assert.equal(text("evals/policy/v2/policy.md"), text("extensions/relay/policy.md"));
	assert.equal(text("evals/policy/v2/focus.md"), text("agents/focus.md"));
});
