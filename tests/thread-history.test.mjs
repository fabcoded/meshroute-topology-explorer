// SPDX-License-Identifier: MIT
// The invented Thread history of the demo and the dev page (demo/thread-history.mjs, #38): the newest record is the
// tables, read with the Thread engine's own history; a wrong average stays wrong, a border router's direction holds
// the LQI it told; old records hold the average alone. npm test
import test from "node:test";
import assert from "node:assert/strict";
import { threadHistory } from "../demo/thread-history.mjs";
import { createHistory } from "../custom_components/meshroute_topology_explorer/frontend/engines/zigbee/history.js";

const NOW = 1793534400;
const ext = (n) => `AABBCCDD0000000${n}`;
const key = (n) => `aa:bb:cc:dd:00:00:00:0${n}`;
const heard = (n, averageRssi, lastRssi, lqi = 3) => ({ extAddress: ext(n), lqi, averageRssi, lastRssi });
const told = (n, LQIOut) => ({ extAddress: ext(n), LQIOut, linkEstablished: LQIOut > 0 });
// A button (1) whose average is wrong and a plug (2), both at border router 3, which has no table.
const tables = { nodes: [
  { ext_address: ext(1).toLowerCase(), neighbor_table: [heard(3, -12, -93)], route_table: [told(3, 1), told(2, 0)] },
  { ext_address: ext(2).toLowerCase(), neighbor_table: [heard(3, -60, -62)], route_table: [told(3, 3)] }] };
const lane = (response, a, b) => createHistory({ engine: "thread", response }).lane(a, b, { from: 0, to: NOW });

test("#38 the newest record is the tables; earlier averages of the wrong kind jump, the healthy stay near the last packet", () => {
  const response = threadHistory({ tables }, { now: NOW });
  assert.equal(response.records.length, 49, "eight days, one record every 4 hours");
  const button = lane(response, key(1), key(3));
  assert.deepEqual(button.aHearsB.at(-1), [NOW, 3, -12, -93]);
  assert.deepEqual(button.bHearsA.at(-1), [NOW, 1, null, null], "the LQI the border router told it");
  const values = button.aHearsB.filter((p) => p[1] !== null);
  assert.ok(values.length < 49, "now and then a table is missing");
  assert.ok(values.every(([, , avg, last]) => avg > -35 && last <= -89 && last >= -97));
  assert.ok(new Set(values.map((p) => p[2])).size >= 3, "averages after one, two or three packets");
  const plug = lane(response, key(2), key(3)).aHearsB.filter((p) => p[1] !== null);
  assert.ok(plug.every(([, , avg, last]) => Math.abs(avg - last) <= 8));
  assert.deepEqual(threadHistory({ tables }, { now: NOW }), response, "the same every time");
});

test("#38 records from before the last packet: the average alone, nothing of the border router's side", () => {
  const response = threadHistory({ tables }, { now: NOW, oldUntil: NOW - 86400 });
  const button = lane(response, key(1), key(3));
  for (const points of [button.aHearsB, button.bHearsA]) {
    assert.ok(points.filter((p) => p[0] <= NOW - 86400).every((p) => p[3] === null), "no last packet");
  }
  assert.ok(button.bHearsA.filter((p) => p[0] <= NOW - 86400).every((p) => p[1] === null));
  assert.ok(button.bHearsA.some((p) => p[1] === 1));
});
