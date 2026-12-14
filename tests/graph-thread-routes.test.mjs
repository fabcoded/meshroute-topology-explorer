// SPDX-License-Identifier: MIT
// Thread routes on the drawn map (#11, owner rule: every value readable, never silently hidden; board M38): with a
// route selected, no two value pills intersect and no hop number sits on a pill, at the default and the densest
// preset, for the M38-shaped sample (the motion sensor; plug 1 with unused routes on) and a second sample with a climate sensor
// (Climate sensor; Lamp 1 with unused routes on), also on a phone 412 px wide. In the demo house, whose fitted map is
// crowded, names step aside for the values (#36): how much they still cover is pinned. The graph view runs in Node on
// the fakes of graph-fakes.mjs. npm test
import test from "node:test";
import assert from "node:assert/strict";
import { GraphView } from "../custom_components/meshroute_topology_explorer/frontend/graph/graph-view.js";
import { DENSITY } from "../custom_components/meshroute_topology_explorer/frontend/graph/layout.js";
import { LANE_OFFSET, laneDistance, laneGeometry } from "../custom_components/meshroute_topology_explorer/frontend/graph/links.js";
import { SYMBOL_SIZE } from "../custom_components/meshroute_topology_explorer/frontend/graph/symbols.js";
import { buildThreadNetwork } from "../custom_components/meshroute_topology_explorer/frontend/engines/thread/model.js";
import { FakeCanvas, fakeEnv } from "./graph-fakes.mjs";
import { idOf, threadRoutesSample } from "./thread-routes-fixture.mjs";
import { demoThread } from "../demo/demo-network.mjs";

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2))
  * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));

/** What the map draws with the device of fixture key `key` (or of the node index `key`) selected. */
function drawn(sample, density, key, engineView, width = 1400) {
  const network = buildThreadNetwork(sample.topology, { tables: sample.tables, deviceRegistry: sample.registry });
  const env = fakeEnv({ dpr: 1 });
  const view = new GraphView(new FakeCanvas(width, 860), { env, density });
  view.setNetwork(network);
  env.flush();
  view.setEngineView(engineView);
  view.selected = typeof key === "number" ? key : view.scene.index.get(idOf(key));
  view.draw();
  env.flush();
  return view.lastDraw;
}

const CASES = [["M38-shaped", threadRoutesSample(), [["XS", {}], ["P1", { unusedRoutes: true }]]],
  ["second", threadRoutesSample({ second: true }), [["KF", {}], ["LU", { unusedRoutes: true }]]]];

for (const [name, sample, selections] of CASES) {
  // "beside Details": the map's width with the left panel open at 1400 px (the dev page's xs shot, rev11a-b).
  for (const [densityName, density, width] of [["default", DENSITY.medium, 1400], ["dense", DENSITY.dense, 1400],
    ["phone 412 px", DENSITY.medium, 412], ["beside Details", DENSITY.medium, 1017]]) {
    for (const [key, engineView] of selections) {
      test(`#11 ${name}, ${densityName}, ${key}${engineView.unusedRoutes ? " with unused routes" : ""}: pills and hop numbers apart`, () => {
        const draw = drawn(sample, density, key, engineView, width);
        const pills = draw.pills;
        const route = draw.paths.values.filter((v) => v.cls === "route");
        assert.ok(route.length >= 2, "the route is drawn");
        // Every value of the route and of its unused alternatives is drawn; grey context values give way where there is
        // no room (Details list every neighbour with both directions).
        const own = draw.paths.values.filter((v) => v.cls === "route" || v.cls === "unused");
        assert.ok(own.every((v) => v.drawn && v.x !== null), own.filter((v) => !v.drawn).map((v) => `${v.s}>${v.h}`).join());
        if (engineView.unusedRoutes) assert.ok(draw.paths.values.some((v) => v.cls === "unused" && v.drawn));
        for (let a = 0; a < pills.length; a++) {
          for (let b = a + 1; b < pills.length; b++) {
            assert.equal(overlap(pills[a], pills[b]), 0, `pills ${JSON.stringify(pills[a])} and ${JSON.stringify(pills[b])}`);
          }
        }
        // No route or unused pill on a device's label (rev11a-b: "−66 dBm" covered "Bo" of "Border router B").
        const ownKeys = new Set(own.map((v) => `${v.s}>${v.h}`));
        for (const p of pills.filter((q) => ownKeys.has(`${q.pair[0]}>${q.pair[1]}`))) {
          for (const b of draw.labelBoxes) {
            assert.equal(overlap({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h }, p), 0, `a pill on a label: ${JSON.stringify(p)}`);
          }
        }
        // No pill on a device symbol (rev11a: symbols are as hard as other values).
        for (let i = 0; i < draw.sx.length; i++) {
          const symbol = { x: draw.sx[i], y: draw.sy[i], w: draw.size, h: draw.size };
          for (const p of pills) assert.equal(overlap(symbol, p), 0, `a pill on device ${i}: ${JSON.stringify(p)}`);
        }
        assert.ok(draw.paths.numbers.length >= 1);
        for (const n of draw.paths.numbers) {
          for (const p of pills) assert.equal(overlap({ x: n.x, y: n.y, w: 14, h: 14 }, p), 0, `hop ${n.text} on a pill`);
        }
      });
    }
  }
}

/** The drawn labels of class `cls` whose centre is nearer to a lane of another pair than to their own pair's lanes: they
 *  read as the other link's value. */
function misplaced(draw, cls) {
  const lanes = draw.paths.values.map((v) => ({ v, lane: laneGeometry(draw.sx[v.s], draw.sy[v.s], draw.sx[v.h], draw.sy[v.h],
    draw.size, draw.size, Math.max(1, (LANE_OFFSET * draw.size) / SYMBOL_SIZE)) })).filter((x) => x.lane);
  const pair = (v) => [v.s, v.h].sort((a, b) => a - b).join();
  const nearest = (v, own) => Math.min(...lanes.filter((x) => (pair(x.v) === pair(v)) === own).map((x) => laneDistance(x.lane, v.x, v.y)));
  return draw.paths.values.filter((v) => v.drawn && v.cls === cls && nearest(v, false) < nearest(v, true) - 1e-6);
}

/** A hub (border router BR) with four neighbours at narrow angles, pinned; the sensor S is behind R1. */
function hub() {
  const ext = (n) => `AABBCCDD000001${String(n).padStart(2, "0")}`;
  const keys = ["BR", "R1", "R2", "R3", "R4", "S"];
  const neighbour = (k) => ({ extAddress: ext(keys.indexOf(k)), lqi: 3, averageRssi: -60, lastRssi: -61 });
  const route = (k, out = 3) => ({ extAddress: ext(keys.indexOf(k)), routerId: keys.indexOf(k) + 1, nextHop: 63, pathCost: 0,
    LQIIn: 3, LQIOut: out, linkEstablished: true, allocated: true });
  const links = { R1: ["BR", "S"], R2: ["BR"], R3: ["BR"], R4: ["BR"], S: ["R1"] };
  const nodes = keys.map((k, n) => ({ id: k, kind: k === "BR" ? "border_router" : "matter", network_type: "thread", node_id: k === "BR" ? null : n,
    role: k === "S" ? "sleepy_end_device" : "router", available: k === "BR" ? null : true, ext_address: ext(n), ext_pan_id: "aabbccddeeff0042", host_name: k }));
  const tables = Object.entries(links).map(([k, to]) => ({ node_id: keys.indexOf(k), available: true, routing_role: k === "S" ? 2 : 5,
    ext_address: ext(keys.indexOf(k)).toLowerCase(), rloc16: null, neighbor_table: to.map(neighbour), route_table: to.filter((x) => x !== "S").map((x) => route(x)), times: null }));
  const dir = { strength: "strong", lqi: 3, rssi: -60 };
  const connections = [["R1", "BR", null], ["R2", "BR", null], ["R3", "BR", null], ["R4", "BR", null], ["R1", "S", dir]]
    .map(([a, b, back]) => ({ source: a, target: b, network: "thread", source_to_target: dir, target_to_source: back }));
  return { topology: { collected_at: 1767268800000, nodes, connections }, tables: { nodes: tables, read_at: 1767268800, observe_seconds: 600 }, registry: [] };
}

test("#36 a hub with lanes at narrow angles: a label stands at its own lane or is left out, never at the next one", () => {
  const sample = hub();
  const network = buildThreadNetwork(sample.topology, { tables: sample.tables });
  const id = (k) => network.devices.find((d) => d.nodeKey === k).id;
  let drawnLabels = 0;
  // The neighbours left, above, above right and right of the hub, as close as a fitted map puts them, turned by 10° each.
  for (let turn = 0; turn < 360; turn += 10) {
    for (const far of [90, 120, 160]) {
      const env = fakeEnv({ dpr: 1 });
      const view = new GraphView(new FakeCanvas(900, 700), { env, density: DENSITY.medium });
      const at = (deg, r) => ({ x: r * Math.cos(((deg + turn) * Math.PI) / 180), y: r * Math.sin(((deg + turn) * Math.PI) / 180) });
      view.setNetwork(network);
      env.flush();
      const places = { BR: at(0, 0), R1: at(195, far), R2: at(255, far), R3: at(310, far), R4: at(10, far), S: at(195, 2 * far) };
      for (const [k, p] of Object.entries(places)) {
        view.pos.x[view.scene.index.get(id(k))] = p.x;
        view.pos.y[view.scene.index.get(id(k))] = p.y;
      }
      view.cam = { k: 1, cx: 0, cy: 0 };
      view.selected = view.scene.index.get(id("S"));
      view.draw();
      const draw = view.lastDraw;
      assert.deepEqual(misplaced(draw, "context"), [], `turned by ${turn}°, ${far} px`);
      drawnLabels += draw.paths.values.filter((v) => v.drawn && v.cls === "context").length;
    }
  }
  assert.ok(drawnLabels > 100, `${drawnLabels} grey labels checked`);
});

/** Top-left boxes of everything drawn with a label box around its centre. */
const boxes = (pills) => pills.map((p) => ({ x: p.x - p.w / 2, y: p.y - p.h / 2, w: p.w, h: p.h }));
const area = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

test("#36 demo house, every selection on the fitted map: names stay readable beside the values, grey values find room", () => {
  const sample = demoThread({ readAt: 1767268800 });
  let [names, touched, worst, grey, shown, wrong] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 25; i++) {
    const draw = drawn(sample, DENSITY.medium, i, {});
    const pills = boxes(draw.pills);
    for (const b of draw.labelBoxes) {
      names += 1;
      const share = pills.reduce((sum, p) => sum + area(b, p), 0) / (b.w * b.h);
      if (share > 0) touched += 1;
      worst = Math.max(worst, share);
    }
    wrong += misplaced(draw, "context").length;
    const context = draw.paths ? draw.paths.values.filter((v) => v.cls === "context") : [];
    grey += context.length;
    shown += context.filter((v) => v.drawn).length;
  }
  assert.deepEqual([names, grey], [625, 1176], "every name is drawn; the grey values are those of the sample");
  assert.equal(wrong, 0, "no grey value stands at another link's lane");
  // Measured 2026-12-15: 12 of 625 names touch a value, the worst with 10 % of its area, so every name can be read.
  assert.ok(touched <= 12, `${touched} names touch a value`);
  assert.ok(worst <= 0.11, `a value covers ${(worst * 100).toFixed(0)} % of a name`);
  // Grey values that find a place at their own lane with all three lines: 612 of 1176. 0.3.1 drew 878 of its two-line
  // labels on the same data, 178 of them at another link's lane.
  assert.ok(shown >= 612, `${shown} grey values drawn`);
});
