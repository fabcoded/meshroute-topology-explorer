// SPDX-License-Identifier: MIT
// CPU-time budget of the Direct link tab on a window of 90 days (spec 12, Speed; #39). Not a *.test.mjs file for the
// reason given in click-speed.budget.mjs. Run alone: node --test --test-concurrency=1 "tests/**/*.budget.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("#39 the Direct link tab over 90 days draws at once and the cursor follows the pointer (CPU time)", (t) => {
  const times = JSON.parse(execFileSync(process.execPath, ["--single-threaded", fileURLToPath(new URL("./lane-time.mjs", import.meta.url))],
    { encoding: "utf8" }));
  t.diagnostic(`render and 100 cursor steps in ms CPU: ${JSON.stringify(times)}`);
  assert.ok(times[540].render < 100, `540 records: ${times[540].render} ms`);
  assert.ok(times[6480].render < 500, `6480 records: ${times[6480].render} ms`);
  for (const [records, { cursor }] of Object.entries(times)) assert.ok(cursor / 100 < 8, `${records} records: ${cursor / 100} ms a step`);
});
