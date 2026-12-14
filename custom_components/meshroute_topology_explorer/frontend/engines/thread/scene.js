// SPDX-License-Identifier: MIT
// What a Thread map draws (spec 3.2, 4.6, 7.1): the overview draws every lane with a class, parent links solid
// ("parent", the end device's lane to its parent above the parent's lane back) and measured neighbours dashed
// ("neighbour"); debug mode every lane. A click on a device with a route (routes.js, from the Matter cache's tables)
// shows its route to the default border router there and back, each hop with what its receiver hears (one line per
// value the View tab shows, #36), hop numbers on the way there, the weakest hop per direction marked below LQI 3, a
// derived hop dash-dot; every other lane stays in grey with its values (board M40 A), and the View option "unused
// routes" adds the alternatives the routers hold but do not use, dash-dot in grey. Without a route a click shows the device's own lanes with their values and the glyph
// of each own direction without a reading. The shared renderer (graph/renderer.js) strokes the looks.
// Pure. npm test
import { classifyLanes, labelText } from "./lanes.js";
import { markedWeak } from "./routes.js";
import { TEXTS } from "./texts.js";

/** Counters of the drawn lanes per class (graph/renderer.js drawScene stats). */
export const CLASSES = Object.freeze(["neighbour", "parent", "route", "context", "unused"]);

/** The look of a lane of class `cls` ("parent", "neighbour" or null); rank orders the drawing, the end device's lane to
 *  its parent on top. */
function look(cls, toParent = false) {
  if (cls === "parent") {
    return { cls, stroke: "solid", weight: "strong", rank: toParent ? 4 : 3, assumed: false, predicted: false };
  }
  if (cls === "neighbour") return { cls, stroke: "dashed", weight: "thin", rank: 1, assumed: false, predicted: false };
  return { cls: null, stroke: "faint", weight: "faint", rank: 0, assumed: false, predicted: false };
}

/** Pairs and lanes from the network (shared renderer, buildScene): the meaning of each lane is { toParent,
 *  fromParent }. */
export function lanes(network) {
  const c = classifyLanes(network);
  return { pairs: c.pairs, lanes: c.lanes.map(({ pair, sender, hearer, dir, toParent, fromParent }) =>
    ({ pair, sender, hearer, dir, meaning: { toParent, fromParent } })) };
}

/** Whether a direction's value comes from its receiver's own table. Only then it draws a lane of its own in the overview
 *  and on the links beside a route: the link quality a border router told its neighbours adds no lane there (owner
 *  2026-12-14); it fills the place of "?" or "Parent" on a device's own lanes. */
const ownReading = (dir) => Boolean(dir) && dir.state === "measured" && dir.source !== "lqi out";

/** The class of every lane, once per scene (idempotent): parent where it is a parent link, neighbour where the
 *  receiver's own table gives a value, else none. */
export function classify(scene) {
  if (scene.classes) return scene;
  scene.classes = scene.lanes.map((l) => (l.toParent || l.fromParent ? "parent"
    : ownReading(l.dir) ? "neighbour" : null));
  scene.lookCache = new Map();
  return scene;
}

/** Devices always labelled, the anchors of a Thread map: the leader
 *  and the border routers. */
export function anchors(scene) {
  const out = [];
  for (let i = 0; i < scene.nodes.length; i++) {
    const device = scene.network.devices[i];
    if (scene.nodes[i].role === "border router" || (device && device.leader === true)) out.push(i);
  }
  return out;
}

const LABEL_RANK = Object.freeze({ "border router": 1, router: 2, unknown: 3, "end device": 4 });
/** Label order of everyone else: border routers, routers, unknown, end devices. */
export function labelRank(node) {
  return LABEL_RANK[node.role] ?? 3;
}

/** How the fitted view frames a Thread map: "contain", every device and its label inside the window at the active
 *  density (a network of a few devices, each an extreme of its box, would otherwise reach
 *  past the window at medium density). */
export const FIT = "contain";

/** Cache key of the engine's overview: only debug mode changes it (the option "unused routes" changes the focus). */
export function viewKey(view) {
  return view && view.debug ? "debug" : "plain";
}

/** Per lane its look in the overview, or null: every lane with a class; in debug mode every lane. */
export function overview(scene, view) {
  classify(scene);
  const key = viewKey(view);
  if (!scene.lookCache.has(key)) {
    const debug = key === "debug";
    scene.lookCache.set(key, scene.lanes.map((l, i) => (debug || scene.classes[i]
      ? look(scene.classes[i], l.toParent) : null)));
  }
  return scene.lookCache.get(key);
}

/** The class of lane `li` among a focused device's own: the overview's, else neighbour where any value is known. */
const ownClass = (scene, li) => scene.classes[li] || (scene.lanes[li].dir?.state === "measured" ? "neighbour" : null);

/** The focus of device i. Selected with a route (view.selected === i): routeFocus. Otherwise its own lanes, each
 *  with its class and value (a direction known only from the told link quality looks like a measured neighbour), and
 *  the glyph of each own direction without a value (the renderer draws them on click). { hops: [{ s, h, dir, cls, stroke, rank, assumed, predicted }], ends: [], glyphs: [{ s, h, dir }], nodes:
 *  Set (i and its partners), band: null }. */
export function focus(scene, i, view = {}) {
  classify(scene);
  const routing = scene.network.routing;
  const r = routing && view.selected === i ? routing.defaultRoute(scene.nodes[i].id) : null;
  if (r) return routeFocus(scene, i, r, view);
  const hops = [];
  const glyphs = [];
  const nodes = new Set([i]);
  for (const pair of scene.pairs) {
    if (pair.a !== i && pair.b !== i) continue;
    nodes.add(pair.a);
    nodes.add(pair.b);
    for (const li of pair.lanes) {
      const lane = scene.lanes[li];
      const cls = ownClass(scene, li);
      if (!cls) glyphs.push({ s: lane.s, h: lane.h, dir: lane.dir });
      else hops.push({ s: lane.s, h: lane.h, dir: lane.dir, ...look(cls, lane.toParent) });
    }
  }
  // separate: labels of several lines on both lanes of a short link would cover each other (routeFocus).
  return { hops, ends: [], glyphs, nodes, band: null, separate: true };
}

/** The selection's route (routes.js route) on the map: there and back, each hop on the lane of its direction with
 *  its values (lanes.js labelText; view: which lines), the way there numbered, the weakest hop of each direction marked (weak), a derived hop dash-dot
 *  (assumed); a route that stops ends in a stem towards its goal. Every other lane with a reading keeps its value in
 *  grey (cls "context", board M40 A); with view.unusedRoutes each route hop's unused alternative is drawn dashed
 *  with its cost (cls "unused"). Every device stays undimmed; `separate` asks the renderer to keep every value apart. */
export function routeFocus(scene, i, r, view = {}) {
  const at = (id) => scene.index.get(id);
  const hops = [];
  const used = new Set();
  const add = (x, extra) => {
    const s = at(x.from);
    const h = at(x.to);
    if (s === undefined || h === undefined) return;
    used.add(`${s}>${h}`);
    hops.push({ s, h, dir: { state: x.source ? "measured" : "unknown", rating: null, reason: x.reason }, cls: "route",
      stroke: x.derived ? "dashdot" : "solid", weight: "strong", rank: 5, assumed: x.derived, predicted: false,
      text: labelText(x, view), ...extra });
  };
  r.there.hops.forEach((x, k) => add(x, { number: k + 1, weak: k === r.there.weakest && markedWeak(x) }));
  if (r.back) r.back.hops.forEach((x, k) => add(x, { weak: k === r.back.weakest && markedWeak(x) }));
  if (view.unusedRoutes) addUnused(scene, r, at, used, hops);
  for (const lane of scene.lanes) {
    if (used.has(lane.key) || !ownReading(lane.dir)) continue;
    hops.push({ s: lane.s, h: lane.h, dir: lane.dir, cls: "context", stroke: "solid", weight: "thin", rank: 0,
      assumed: false, predicted: false, muted: true, context: true, text: labelText(lane.dir, view) });
  }
  const ends = routeEnds(r, i, at);
  // separate: every value of the route readable (owner, board M38): the renderer keeps them apart from each other and
  // from the hop numbers.
  return { hops, ends, glyphs: [], nodes: new Set(scene.nodes.map((n, k) => k)), band: null, separate: true };
}

/** routeFocus with view.unusedRoutes: each route hop's unused alternative, dashed with its cost (cls "unused"), once
 *  per lane and never on a lane the route uses. */
function addUnused(scene, r, at, used, hops) {
  for (const x of [...r.there.hops, ...(r.back ? r.back.hops : [])]) {
    const alt = x.alternative;
    const s = at(x.from);
    const h = alt && at(alt.via);
    if (!alt || s === undefined || h === undefined || used.has(`${s}>${h}`)) continue;
    used.add(`${s}>${h}`);
    const lane = scene.laneByKey.get(`${s}>${h}`);
    hops.push({ s, h, dir: lane ? lane.dir : { state: "unknown", rating: null, reason: null }, cls: "unused",
      stroke: "dashdot-muted", weight: "regular", rank: 2, assumed: false, predicted: false, muted: true,
      text: TEXTS["lane.unused_cost"].replace("{cost}", String(alt.cost)) });
  }
}

/** The stem of a route that stops (routeFocus): from where the way there stops towards the border router, else from
 *  where the way back stops towards the device i. */
function routeEnds(r, i, at) {
  const ends = [];
  const goal = at(r.to);
  if (!r.there.complete && at(r.there.at) !== undefined && goal !== undefined) {
    ends.push({ at: at(r.there.at), toward: goal, cls: "route" });
  } else if (r.back && !r.back.complete && at(r.back.at) !== undefined) {
    ends.push({ at: at(r.back.at), toward: i, cls: "route" });
  }
  return ends;
}
