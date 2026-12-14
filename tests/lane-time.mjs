// SPDX-License-Identifier: MIT
// Test helper, not shipped and not a test file of its own: the model time of the Direct link tab on a long window (#39),
// run by lane-speed.budget.mjs in a child process with V8's --single-threaded flag (why: click-time.mjs). 540 records are
// 90 days of Thread at one read every 4 hours, 6480 those of a Zigbee network scanned every 20 minutes, the shortest
// period ZHA takes. Fake DOM: the browser's own layout and painting are not in it. Each step counts its best of three
// after a warm-up. Prints { <records>: { render, cursor } } in ms as JSON; cursor: 100 moves over the window.
// Run alone: node --single-threaded tests/lane-time.mjs
import { FakeEl, installFakeDom } from "./dom-fake.mjs";
import { recordingContext } from "./graph-fakes.mjs";

installFakeDom();
FakeEl.prototype.getContext = function getContext() { return (this.ctx ||= recordingContext({ props: true })); };
FakeEl.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 300 });
const F = "../custom_components/meshroute_topology_explorer/frontend/";
const { renderLane } = await import(`${F}ui/history-lane.js`);
const { createHistory } = await import(`${F}engines/zigbee/history.js`);
const { resolveTheme } = await import(`${F}graph/palette.js`);
const { translator } = await import(`${F}ui/i18n.js`);

const DAYS = 90 * 86400;
const theme = resolveTheme({});

/** Records of a pair that hears each other, two of seven without one side, so that every seventh value stands alone. */
function records(count) {
  return Array.from({ length: count }, (_, i) => ({ t: 1793534400 + Math.round((i * DAYS) / count),
    e: [[0, 1, 3, -20 - (i % 9), -90 + (i % 5)], ...([2, 4].includes(i % 7) ? [] : [[1, 0, 2, -70 - (i % 6), -71]])] }));
}

function run(response) {
  const history = createHistory({ engine: "thread", response });
  const end = response.records.at(-1).t;
  const box = new FakeEl("div");
  const device = (id) => ({ id, label: id, role: "router", kind: "unknown", available: true });
  const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
  const start = cpu();
  renderLane(box, { t: translator("en"), theme, lane: history.lane("a", "b", { from: end - DAYS, to: end }), lqiMax: 3, noTable: () => null,
    deviceOf: device, labelOf: (id) => id, now: end, firstRecord: response.records[0].t, ids: [], context: null, fromRow: true, state: {}, width: 600 });
  const drawn = cpu();
  const [charts] = box.find((e) => e.className === "hist-charts");
  for (let i = 0; i < 100; i++) charts.listeners.pointermove[0]({ clientX: 34 + i * 5.5 });
  return { render: drawn - start, cursor: cpu() - drawn };
}

const out = {};
for (const count of [540, 6480]) {
  const response = { k: ["a", "b"], records: records(count) };
  run(response);
  const runs = [run(response), run(response), run(response)];
  out[count] = Object.fromEntries(["render", "cursor"].map((k) => [k, Math.round(Math.min(...runs.map((r) => r[k])) * 10) / 10]));
}
process.stdout.write(JSON.stringify(out));
