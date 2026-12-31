#!/usr/bin/env node
// Measures what the extension costs a session: the time to load it, the time
// of the handler that runs before every agent run, and the size of the policy
// section it adds to the system prompt.
//
//   npm run bench

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { createContext, createFakePi, startEvent } from "../tests/support/fake-pi.mjs";

const workRoot = join(dirname(fileURLToPath(import.meta.url)), "..", ".test-work");
mkdirSync(workRoot, { recursive: true });
const root = mkdtempSync(join(workRoot, "bench-"));
process.env.PI_CODING_AGENT_DIR = root;
writeFileSync(join(root, "relay.json"), JSON.stringify({ mode: "auto" }));

// pi has its own package loaded before it loads an extension, so that import is outside the measurement.
await import("@earendil-works/pi-coding-agent");
const loadStart = performance.now();
const module = await import("../extensions/relay/index.ts");
const fake = createFakePi();
module.default(fake.pi);
const loadMs = performance.now() - loadStart;

const ctx = createContext({ cwd: root });
const first = startEvent();
await fake.fire("before_agent_start", first, ctx);
const section = first.systemPromptOptions.sections.relay;

const runs = 20_000;
const start = performance.now();
for (let i = 0; i < runs; i++) await fake.fire("before_agent_start", startEvent(), ctx);
const perRunMicros = ((performance.now() - start) / runs) * 1000;

const toolStart = performance.now();
for (let i = 0; i < runs; i++) await fake.fire("tool_result", { toolName: "bash", isError: false, input: {}, content: [] }, ctx);
const perToolMicros = ((performance.now() - toolStart) / runs) * 1000;

console.log(`load                 ${loadMs.toFixed(2)} ms`);
console.log(`before_agent_start   ${perRunMicros.toFixed(1)} µs per run`);
console.log(`tool_result          ${perToolMicros.toFixed(2)} µs per tool call`);
console.log(`policy section       ${section.length} characters, about ${Math.round(section.length / 4)} tokens`);
rmSync(root, { recursive: true, force: true });
