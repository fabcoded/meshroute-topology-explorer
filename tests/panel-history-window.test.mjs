// SPDX-License-Identifier: MIT
// The path history window and its entry points (spec 9.5, boards M36, M35) in the fake DOM: tabs and the remembered
// tab, the ranges "Keep for" allows, the states without data, a click on a pill opening the Direct link tab for that hop
// (also a ghost's) with the two nodes ringed, the lane strip's text, Thread pills stacked, the sparkline rows of
// Details. Real loader over the committed samples; times injected. npm test
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, installFakeDom } from "./dom-fake.mjs";
import { recordingContext } from "./graph-fakes.mjs";
import { callWsFor, sampleHistory } from "./history-ui-fixture.mjs";
import { readFileSync } from "node:fs";

installFakeDom();
// What the window needs beyond dom-fake: a canvas context, geometry, removal.
FakeEl.prototype.getContext = function getContext() { return (this.ctx ||= recordingContext({ props: true })); };
FakeEl.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 300 });
FakeEl.prototype.remove = function remove() { this.removed = true; };
FakeEl.prototype.focus = function focus() {};
Object.defineProperty(FakeEl.prototype, "isConnected", { get() { return !this.removed; } });
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

const F = "../custom_components/meshroute_topology_explorer/frontend/";
const { createLoader } = await import(`${F}ui/history-loader.js`);
const { openHistoryWindow, forgetTab, rememberedTab } = await import(`${F}ui/history-window.js`);
const { HistoryHost } = await import(`${F}ui/history-host.js`);
const { renderDetails } = await import(`${F}engines/zigbee/ui/details-tab.js`);
const { buildThreadNetwork } = await import(`${F}engines/thread/model.js`);
const { translator } = await import(`${F}ui/i18n.js`);
const { resolveTheme } = await import(`${F}graph/palette.js`);
const { INTEGRATION_PATH } = await import(`${F}ui/ha-links.js`);
const { timeText } = await import(`${F}ui/history-chart.js`);
const { routeAt } = await import(`${F}ui/history-route.js`);
const { historyCaps, pairHops: pairHopsOf } = await import(`${F}engines/index.js`);

const t = translator("en");
const theme = resolveTheme({});
const { network, response, last } = sampleHistory();
const now = last + 3600;
const text = (el) => el.textContent;
const find = (root, test) => root.find(test);
const cls = (e) => e.className || e.attrs.class || "";
const buttons = (root) => find(root, (e) => e.tag === "button");
const button = (root, label) => buttons(root).find((b) => text(b) === label);
const click = (el, init) => el.click(init);

function loaderOf(info = { record: true, keep_days: 30, last_error: null }, resp = response, net = network) {
  const { callWS, calls } = callWsFor(resp, info);
  return { calls, loader: createLoader({ callWS, network: () => net, now: () => now }) };
}

/** Open the window on the pair with the changing route; `extra` overrides the context. */
async function open({ info, tab, lane, net = network, resp = response, pair } = {}) {
  const { loader, calls } = loaderOf(info, resp, net);
  const root = new FakeEl("div");
  const [a, b] = pair || changingPair();
  const w = openHistoryWindow({ root, t, theme: () => theme, loader, network: () => net, a, b, tab, lane, now: () => now, zone: "UTC",
    positionOf: (id) => { const i = net.devices.findIndex((d) => d.id === id); return { x: i * 7 % 50, y: i * 13 % 40 }; }, timers: globalThis });
  await flush();
  return { w, root, calls, a, b };
}

let cached = null;
/** A pair whose route changes in the sample (so the last record has earlier routes: ghosts). */
function changingPair() {
  if (cached) return cached;
  const ids = network.devices.map((d) => d.id);
  const { createHistory } = globalThis.__createHistory;
  const history = createHistory({ response, live: network.live });
  for (const a of ids) for (const b of ids) {
    if (a >= b) continue;
    const tl = history.timeline(a, b);
    const lastSpan = tl.spans.at(-1);
    if (tl.spans.length < 2 || !lastSpan.there.complete || !lastSpan.back.complete || !lastSpan.there.hops.length) continue;
    const route = routeAt({ caps: historyCaps(network), tl, index: tl.points.length - 1, t });
    if (route.items.some((i) => i.ghost)) return (cached = [a, b]);
  }
  throw new Error("no changing pair");
}
globalThis.__createHistory = await import(`${F}engines/zigbee/history.js`);

test("the window: header 'A ⇄ B', the tabs, ranges limited to Keep for, close removes it", async () => {
  forgetTab();
  const { w, root, a, b } = await open({ info: { record: true, keep_days: 7, last_error: null } });
  const label = (id) => network.devices.find((d) => d.id === id).label;
  assert.equal(text(find(w.el, (e) => cls(e) === "hist-title")[0]), `${label(a)} ⇄ ${label(b)} \u25BE`);
  const tabs = find(w.el, (e) => cls(e).startsWith("htab")).map(text);
  assert.deepEqual(tabs, ["Timeline", "Route", "Direct link"]);
  assert.equal(w.state.tab, "timeline");
  const ranges = find(w.el, (e) => cls(e).startsWith("seg") && e.tag === "button").map(text);
  assert.deepEqual(ranges, ["48 h", "7 d"], "keep 7 days: no 30 d or 90 d");
  assert.deepEqual(find(w.el, (e) => e.tag === "svg" && cls(e) === "hist-timeline").length, 2, "one chart per direction");
  w.close();
  assert.ok(w.el.removed);
  assert.equal(root.children.length, 1);
});

test("the window remembers the tab it was last used on", async () => {
  forgetTab();
  const first = await open();
  click(button(first.w.el, "Route"));
  await flush();
  assert.equal(first.w.state.tab, "route");
  first.w.close();
  const second = await open();
  assert.equal(second.w.state.tab, "route", "the badge opens on the last tab");
  assert.equal(rememberedTab(), "route");
});

test("states without data: not recorded (with the Settings link), no records yet, source not supported, failed", async () => {
  const empty = { ...response, records: [] };
  const off = await open({ info: { record: false, keep_days: 30, last_error: null }, resp: empty });
  assert.match(text(off.w.el), /Reception history is not recorded\./);
  const link = find(off.w.el, (e) => e.tag === "a")[0];
  assert.equal(link.href, INTEGRATION_PATH);
  assert.match(text(link), /Settings/);
  assert.equal(find(off.w.el, (e) => e.tag === "svg" && cls(e) === "hist-timeline").length, 0);
  assert.match(text((await open({ resp: empty })).w.el), /No records in this range yet\./);
  const bad = await open({ info: { record: true, keep_days: 30, problems: { zha: "zha/devices: handler missing", thread: null } }, resp: empty });
  assert.match(text(bad.w.el), /cannot be recorded for this source: zha\/devices: handler missing/);
  const failing = createLoader({ callWS: async () => { throw { message: "Unauthorized" }; }, network: () => network, now: () => now });
  const root = new FakeEl("div");
  const [a, b] = changingPair();
  const w = openHistoryWindow({ root, t, theme: () => theme, loader: failing, network: () => network, a, b, now: () => now });
  await flush();
  assert.match(text(w.el), /could not be read: Unauthorized/);
});

test("fewer than 3 records in the range: a note, points only", async () => {
  const { w } = await open();
  assert.match(text(w.el), /Fewer than 3 records: points only/);
});

/** Open on the Route tab, 7 d, and give the hits of the last drawing. */
async function routeTab() {
  forgetTab();
  const o = await open({ tab: "route" });
  click(button(o.w.el, "7 d"));
  await flush();
  return { ...o, view: () => o.w.routeView() };
}
const canvasOf = (o) => find(o.w.el, (e) => e.tag === "canvas")[0];
const clickPill = (o, hit) => canvasOf(o).listeners.click[0]({ clientX: hit.x, clientY: hit.y });

test("a click on a pill opens the Direct link tab for that hop, centred on the record shown, its two nodes ringed", async () => {
  const o = await routeTab();
  const hits = o.view().hits();
  assert.ok(hits.length >= 2);
  const hit = hits.find((h) => !h.item.ghost && h.item.dir === "back") || hits.find((h) => !h.item.ghost);
  const item = hit.item;
  clickPill(o, hit);
  await flush();
  const lane = o.w.state.lane;
  assert.equal(o.w.state.tab, "lane");
  assert.deepEqual([lane.x, lane.y], [item.sender, item.hearer], "X = the hop's sender, Y = its hearer (blue: Y hears X)");
  const c = lane.context;
  assert.deepEqual([c.direction, c.hopIndex, c.sender, c.hearer, c.ghost], [item.dir, item.hopIndex, item.sender, item.hearer, false]);
  assert.equal(c.index, o.w.state.route.index, "the record the slider showed");
  assert.deepEqual(o.w.state.route.sel, { dir: item.dir, sender: item.sender, hearer: item.hearer });
  const label = (id) => network.devices.find((d) => d.id === id).label;
  assert.match(text(find(o.w.el, (e) => cls(e) === "hist-lane-title")[0]), new RegExp(`^Direct link: ${label(item.sender)} ⇄ ${label(item.hearer)}$`));
  const from = text(find(o.w.el, (e) => cls(e).includes("hist-lane-from"))[0]);
  assert.equal(from, `${item.dir === "back" ? "way back" : "way there"}, ${timeText(c.t, "en", "UTC")}: hop ${c.hopIndex + 1} of ${c.hopCount}`);
  const ringed = find(o.w.el, (e) => cls(e).includes("strip-node") && cls(e).includes("ringed")).map((e) => e.getAttribute("data-id"));
  assert.deepEqual(ringed.sort(), [item.sender, item.hearer].sort(), "the lane's two nodes, nothing else");
  assert.match(text(o.w.el), /Show as table/);
  // The window choices of a pill click, and the chart's dashed line at the clicked record.
  assert.deepEqual(find(o.w.el, (e) => cls(e).startsWith("seg") && e.tag === "button").map(text), ["±24 h", "±48 h", "±7 d", "±30 d"]);
  assert.equal(find(o.w.el, (e) => cls(e) === "clicked").length, 1);
  // Back on Route: the clicked pill's nodes are ringed (accent outline), two stations in its row.
  click(button(o.w.el, "Route"));
  await flush();
  const ctx = canvasOf(o).getContext("2d");
  const rings = ctx.calls.filter((x) => x[0] === "roundRect");
  assert.equal(rings.length, 2, "two ringed stations in the Metro-Map");
});

test("a ghost's pill opens its lane too, marked as a ghost", async () => {
  const o = await routeTab();
  const ghost = o.view().hits().find((h) => h.item.ghost);
  assert.ok(ghost, "the last record of a changing pair has earlier routes");
  clickPill(o, ghost);
  await flush();
  assert.equal(o.w.state.lane.context.ghost, true);
});

test("the lane from a Details row: last 48 h, no window choices, the strip shows just the two", async () => {
  const [a, b] = changingPair();
  forgetTab();
  const o = await open({ lane: { x: a, y: b } });
  assert.equal(o.w.state.tab, "lane");
  assert.deepEqual(find(o.w.el, (e) => cls(e).split(" ").includes("seg")).map(text), ["last 48 h"]);
  assert.equal(find(o.w.el, (e) => cls(e).includes("strip-node")).length, 2);
  assert.equal(text(find(o.w.el, (e) => cls(e).includes("hist-lane-from"))[0]), "last 48 h");
});

// ---- Thread -----------------------------------------------------------------------------------------------------

const matter = JSON.parse(readFileSync(new URL("./fixtures/matter-sample.json", import.meta.url), "utf8")).responses["matter/network_topology"];
const threadNet = buildThreadNetwork(matter);

test("Thread pair: pills stacked average over LQI, no route bands, no weakest hop", async () => {
  const [a, b] = threadNet.devices.map((d) => d.id);
  const stamps = [now - 3 * 86400, now - 2 * 86400, now - 86400, now - 3600];
  const c = threadNet.devices[2].id;
  const resp = { k: [a, b, c], records: stamps.map((s, i) => ({ t: s, e: [[0, 1, 3 - (i % 2), -70 - i], [1, 0, 2, -80 + i], [0, 2, 1, -90]] })) };
  const { loader } = loaderOf({ record: true, keep_days: 30, last_error: null }, resp, threadNet);
  const root = new FakeEl("div");
  const w = openHistoryWindow({ root, t, theme: () => theme, loader, network: () => threadNet, a, b, now: () => now, zone: "UTC", tab: "timeline",
    positionOf: (id) => ({ x: id === a ? 0 : 20, y: id === a ? 0 : 10 }) });
  await flush();
  click(button(w.el, "7 d"));
  await flush();
  assert.match(text(w.el), /Thread routes are not recorded in the history yet \(#11\)/);
  assert.equal(find(w.el, (e) => e.tag === "svg" && cls(e) === "hist-timeline").length, 0, "no bands");
  click(button(w.el, "Route"));
  await flush();
  const hits = w.routeView().hits();
  assert.deepEqual(hits.map((h) => h.item.dir).sort(), ["back", "there"], "the direct link both ways");
  for (const h of hits) assert.match(h.item.text, /^avg −\d+\nLQI \d$/);
  assert.ok(hits.every((h) => h.h > 20), "taller pills for two lines");
  assert.match(text(w.el), /Neighbours in this record: .*\(avg \u221290, LQI 1\)/, "the Metro-Map lists the neighbours, the Mesh draws them");
  click(button(w.el, "Mesh"));
  assert.equal(w.routeView().hits().length >= 2, true);
  clickPill({ w }, w.routeView().hits()[0]);
  await flush();
  assert.equal(w.state.tab, "lane");
  assert.equal(find(w.el, (e) => e.tag === "svg" && cls(e) === "hist-chart").length, 2, "LQI chart and RSSI chart: never one chart with two axes");
});

// ---- Details rows ------------------------------------------------------------------------------------------------

test("Details: every 'Heard by · hears' row has a sparkline cell the host fills; a click opens the lane on the last 48 h", async () => {
  const container = new FakeEl("div");
  const coordinator = network.devices.find((d) => d.role === "coordinator").id;
  const { loader } = loaderOf();
  const root = new FakeEl("div");
  const host = new HistoryHost({ root: () => root, callWS: null, network: () => network, theme: () => theme, t: () => t, view: () => null, now: () => now, zone: "UTC" });
  host.loader = loader;
  let slots = null;
  let note = null;
  renderDetails(container, { network, t, id: coordinator, debug: false, raw: new Map(), stage: "coordinator", returnRoutes: false, sourceRoute: "off",
    sub: "communication", idPrefix: "d", pinned: false, onSub() {}, onSelect() {}, onRelease() {}, onCluster() {}, onFindings() {},
    history: { fill: (s, n) => { slots = s; note = n; } } });
  assert.ok(slots && slots.length > 0);
  assert.ok(slots.every((s) => (s.kind === "heardBy" || s.kind === "hears") && s.cell.className === "reading-spark"));
  assert.ok(slots.some((s) => s.kind === "heardBy"));
  await host.fillRows(coordinator, slots, note);
  const filled = slots.filter((s) => s.cell.children.length);
  assert.ok(filled.length > 0, "rows with records get a sparkline");
  const first = filled[0];
  const [btn] = first.cell.children;
  assert.match(text(btn), /^48 h -?\d+–-?\d+$/);
  assert.ok(find(btn, (e) => e.tag === "svg").length === 1);
  click(btn, { currentTarget: btn });
  await flush();
  assert.equal(host.window.state.tab, "lane");
  assert.deepEqual([host.window.state.lane.x, host.window.state.lane.y, host.window.state.lane.fromRow], [coordinator, first.other, true]);
  host.window.close();
});

test("Details: with recording off one line replaces the sparklines; Details without history keep their rows as before", async () => {
  const coordinator = network.devices.find((d) => d.role === "coordinator").id;
  const { loader } = loaderOf({ record: false, keep_days: 30, last_error: null }, { ...response, records: [] });
  const host = new HistoryHost({ root: () => new FakeEl("div"), callWS: null, network: () => network, theme: () => theme, t: () => t, view: () => null, now: () => now });
  host.loader = loader;
  const slot = { cell: new FakeEl("span"), other: network.devices[1].id, kind: "heardBy" };
  const note = new FakeEl("p");
  await host.fillRows(coordinator, [slot], note);
  assert.match(text(note), /Reception history is not recorded\./);
  assert.equal(slot.cell.children.length, 0);
  const plain = new FakeEl("div");
  renderDetails(plain, { network, t, id: coordinator, debug: false, raw: new Map(), stage: "coordinator", returnRoutes: false, sourceRoute: "off",
    sub: "communication", idPrefix: "d", pinned: false, onSub() {}, onSelect() {}, onRelease() {}, onCluster() {}, onFindings() {}, history: null });
  assert.equal(find(plain, (e) => cls(e) === "reading-spark").length, 0, "no cell without a history host");
});

test("badge tooltip: 'Path history with {selected}' and the hop counts of the live network, singular for one hop", () => {
  const host = new HistoryHost({ root: () => new FakeEl("div"), callWS: null, network: () => network, theme: () => theme, t: () => t, view: () => null });
  const coordinator = network.devices.find((d) => d.role === "coordinator");
  const other = network.devices.find((d) => d.id !== coordinator.id && d.role === "router");
  const [title, hops] = host.badgeText(coordinator.id, other.id).split("\n");
  assert.equal(title, "Path history with Coordinator");
  assert.match(hops, /^there \d+ hops? · back \d+ hops?$/);
  const word = (n) => (n === 1 ? "1 hop" : `${n} hops`);
  const walk = (a, b) => pairHopsOf(network, a, b);
  assert.equal(hops, `there ${word(walk(coordinator.id, other.id).there)} · back ${word(walk(coordinator.id, other.id).back)}`);
  const threadHost = new HistoryHost({ root: () => new FakeEl("div"), callWS: null, network: () => threadNet, theme: () => theme, t: () => t, view: () => null });
  const [x, y] = threadNet.devices.map((d) => d.id);
  assert.equal(threadHost.badgeText(x, y).split("\n").length, 1, "no routing table: no hop counts");
});

test("Lane: a direction without any value says why, an end device keeps no neighbour table", async () => {
  const [a, b] = changingPair();
  const end = network.devices.find((d) => d.role === "end device" && network.devices.some((p) => p.id === d.parent));
  const parent = end.parent;
  const o = await open({ lane: { x: parent, y: end.id }, pair: [parent, end.id] });
  const label = (id) => network.devices.find((d) => d.id === id).label;
  const legend = text(find(o.w.el, (e) => cls(e) === "hist-legend small")[0]);
  assert.match(legend, new RegExp(`no values: ${label(end.id)} is an end device and keeps no neighbour table`));
  assert.ok(!legend.includes(`no values: ${label(parent)}`), "the direction that has values says nothing");
  void a; void b;
});

// ---- The Direct link tab's values ----------------------------------------------------------------------------------

/** Open the Direct link tab of `net` for a hearing b with the records `e` gives per time (key 0 = a, 1 = b). */
async function openLane(net, [a, b], rows) {
  const resp = { k: [a, b], records: rows.map(([t, e]) => ({ t, e })) };
  const o = await open({ net, resp, pair: [a, b], lane: { x: a, y: b } });
  const label = (id) => net.devices.find((d) => d.id === id).label;
  return { ...o, A: label(a), B: label(b), charts: () => find(o.w.el, (e) => e.tag === "svg" && cls(e) === "hist-chart"),
    box: () => find(o.w.el, (e) => cls(e) === "hist-charts")[0],
    fire: (type, event) => find(o.w.el, (e) => cls(e) === "hist-charts")[0].listeners[type].forEach((fn) => fn({ preventDefault() {}, stopPropagation() {}, ...event })),
    readout: () => text(find(o.w.el, (e) => cls(e).includes("hist-readout"))[0]) };
}
/** The table's columns as { "X hears Y": [cell texts] }, after "Show as table". */
function tableColumns(el) {
  click(button(el, "Show as table"));
  const table = find(el, (e) => e.tag === "table")[0];
  const heads = find(table, (e) => e.tag === "th").map(text);
  const rows = find(table, (e) => e.tag === "tr").map((r) => find(r, (e) => e.tag === "td").map(text)).filter((r) => r.length);
  return Object.fromEntries(heads.map((head, i) => [head, rows.map((r) => r[i])]));
}

for (const [name, net, values] of [["Zigbee", network, [200, 30]], ["Thread", threadNet, [3, 1]]]) {
  test(`#40 ${name}: readout and table put each direction's values under its own name`, async () => {
    const [a, b] = net === network ? changingPair() : net.devices.map((d) => d.id);
    const [aHearsB, bHearsA] = values;
    const times = [now - 7200, now - 5400, now - 3600];
    const o = await openLane(net, [a, b], times.map((t) => [t, [[0, 1, aHearsB], [1, 0, bHearsA]]]));
    o.fire("pointermove", { clientX: 599 });
    assert.match(o.readout(), new RegExp(`${o.A} hears ${o.B}\\D* ${aHearsB}\\b`));
    assert.match(o.readout(), new RegExp(`${o.B} hears ${o.A}\\D* ${bHearsA}\\b`));
    const columns = tableColumns(o.w.el);
    assert.deepEqual(columns[`${o.A} hears ${o.B}`], Array(3).fill(String(aHearsB)));
    assert.deepEqual(columns[`${o.B} hears ${o.A}`], Array(3).fill(String(bHearsA)));
  });
}

test("#38: an empty direction says why: the receiver's table cannot be read, or it does not list the sender", async () => {
  const id = (label) => threadNet.devices.find((d) => d.label === label).id;
  const legend = (o) => text(find(o.w.el, (e) => cls(e) === "hist-legend small")[0]);
  const times = [now - 7200, now - 5400, now - 3600];
  const [lamp, border, other] = [id("Matter node 14"), id("OpenThread Border Router"), id("Matter node 15")];
  const old = await openLane(threadNet, [lamp, border], times.map((t) => [t, [[0, 1, 3, -60]]]));
  assert.match(legend(old), /hears Matter node 14: not recorded, because the table of OpenThread Border Router cannot be read/);
  const unheard = await openLane(threadNet, [lamp, other], times.map((t) => [t, [[0, 1, 3, -60]]]));
  assert.match(legend(unheard), /hears Matter node 14: no values: no record of Matter node 15 hearing Matter node 14 in this window/);
});

test("#38: only a device outside Matter is called unreadable, not a Matter device whose table lists nobody", async () => {
  const { noTable } = await import(`${F}engines/thread/history.js`);
  assert.equal(noTable({ available: true, matter: false, tableRead: false }), "unread", "a border router outside Matter");
  assert.equal(noTable({ available: true, matter: true, tableRead: false }), null, "a Matter router with an empty table");
  assert.equal(noTable({ available: false, matter: false, tableRead: false }), null, "unavailable: nothing is said");
});

test("#38: the RSSI chart draws the average as a line and the last packet as hollow points, the table every value", async () => {
  const id = (label) => threadNet.devices.find((d) => d.label === label).id;
  const [lamp, border] = [id("Matter node 14"), id("OpenThread Border Router")];
  const times = [4, 3, 2, 1].map((h) => now - h * 3600);
  const o = await openLane(threadNet, [lamp, border], [[times[0], [[0, 1, 3, -27]]], // before #38: average only
    ...times.slice(1, 3).map((t) => [t, [[0, 1, 3, -27, -92], [1, 0, 1]]]), [times[3], []]]);
  const [lqi, rssi] = o.charts();
  const all = (chart, want) => find(chart, (e) => cls(e) === want);
  assert.equal(all(lqi, "pt").length, 5, "LQI: three of the lamp, two told by the border router");
  assert.equal(all(rssi, "line").length, 2);
  assert.equal(all(rssi, "pt").length, 3, "the averages");
  assert.equal(all(rssi, "pt last").length, 2, "a last packet only where one was recorded");
  const [average, last] = [all(rssi, "pt")[1], all(rssi, "pt last")[0]];
  assert.equal(average.attrs.cx, last.attrs.cx);
  assert.equal(average.attrs.fill, last.attrs.stroke, "one colour per direction");
  assert.ok(Number(last.attrs.cy) > Number(average.attrs.cy), "weaker is lower");
  const legend = text(find(o.w.el, (e) => cls(e) === "hist-legend small")[0]);
  assert.match(legend, /dBm: line = average, hollow points = last packet/);
  assert.match(legend, /OpenThread Border Router: LQI only, as Matter node 14 was told it/);
  o.fire("pointermove", { clientX: Number(last.attrs.cx) });
  assert.match(o.readout(), /Matter node 14 hears OpenThread Border Router: avg −27 dBm, last −92 dBm, LQI 3 · OpenThread Border Router hears Matter node 14: LQI 1$/);
  o.fire("pointermove", { clientX: 599 });
  assert.match(o.readout(), /Router: no value · .*node 14: no value$/);
  click(button(o.w.el, "Show as table"));
  const rows = find(o.w.el, (e) => e.tag === "tr").map((r) => r.children.map(text));
  assert.deepEqual(rows[0], ["Time", "Matter node 14 hears OpenThread Border Router", "OpenThread Border Router hears Matter node 14"]);
  assert.deepEqual(rows[1], ["avg (dBm)", "last (dBm)", "LQI", "LQI"]);
  assert.deepEqual(rows.slice(2).map((r) => r.slice(1)), [["−27", "–", "3", "–"], ["−27", "−92", "3", "1"], ["−27", "−92", "3", "1"], ["–", "–", "–", "–"]]);
});

test("#38: no note on the last packet where none was recorded, and none on a told LQI where the table can be read", async () => {
  const [a, b] = threadNet.devices.map((d) => d.id);
  const o = await openLane(threadNet, [a, b], [3, 2, 1].map((h) => [now - h * 3600, [[0, 1, 3, -60], [1, 0, 2]]]));
  const legend = text(find(o.w.el, (e) => cls(e) === "hist-legend small")[0]);
  assert.doesNotMatch(legend, /hollow|LQI only|not recorded/);
  assert.equal(find(o.charts()[1], (e) => cls(e).includes("last")).filter((e) => e.tag === "circle").length, 0);
});

test("an area of the chart is named where the name fits, and claims no more than the records say", async () => {
  const [a, b] = threadNet.devices.map((d) => d.id);
  const names = async (hours) => { // records for 47 h, the link listed for the last `hours`
    const o = await openLane(threadNet, [a, b], [47, hours, 0].map((h, i) => [now - 3600 - h * 3600, i ? [[0, 1, 3, -60]] : []]));
    return [find(o.charts()[0], (e) => cls(e) === "region not_used").length, text(o.charts()[0]).includes("no readings yet")];
  };
  assert.deepEqual(await names(20), [1, true]);
  assert.deepEqual(await names(42), [1, false], "an area of 60 px: no name over the line");
});

test("#39 a long window: the line alone, but a value between two gaps keeps its point", async () => {
  const [a, b] = threadNet.devices.map((d) => d.id);
  const rows = Array.from({ length: 48 }, (_, i) => [now - (48 - i) * 3000, i === 19 || i === 21 ? [] : [[0, 1, 3, -60, -70]]]);
  const o = await openLane(threadNet, [a, b], rows);
  for (const chart of o.charts()) {
    for (const kind of ["pt", "pt last"]) {
      const points = find(chart, (e) => cls(e) === kind);
      assert.ok(points.length <= 1, `${points.length} points of a dense series`);
      if (kind === "pt") assert.equal(points.length, 1, "the value alone between two gaps");
    }
  }
});

// ---- The cursor (#39) ------------------------------------------------------------------------------------------------

/** The cursor of one chart: hidden, or the line's x, the rings' [cy, colour] and the chips [text, rect] as drawn. */
function cursorOf(chart) {
  const layer = find(chart, (e) => cls(e) === "cursor")[0];
  if (layer.attrs.visibility === "hidden") return null;
  const chips = find(layer, (e) => cls(e).startsWith("chip")).map((g) => ({ text: text(g), ...Object.fromEntries(
    Object.entries(g.children[0].attrs).map(([k, v]) => [k, k === "stroke" ? v : Number(v)])) }));
  return { x: Number(find(layer, (e) => e.tag === "line")[0].attrs.x1), rings: find(layer, (e) => e.tag === "circle").map((e) => e.attrs), chips };
}
/** No chip leaves the plot (x 34 to 592, above the axis) and none covers another or the line. */
function assertChipsClear(chart, name) {
  const { x, chips } = cursorOf(chart);
  const floor = Number(chart.attrs.viewBox.split(" ")[3]) - 22;
  chips.forEach((c, i) => {
    assert.ok(c.x >= 34 && c.x + c.width <= 592 && c.y >= 8 && c.y + c.height <= floor, `${name}: "${c.text}" inside the plot`);
    assert.ok(c.x >= x || c.x + c.width <= x, `${name}: "${c.text}" beside the line`);
    for (const o of chips.slice(i + 1)) {
      assert.ok(c.x + c.width <= o.x || o.x + o.width <= c.x || c.y + c.height <= o.y || o.y + o.height <= c.y, `${name}: "${c.text}" covers "${o.text}"`);
    }
  });
}
/** Lamp 14 hears the border router (average wrong), which told it an LQI; five records, the fourth without the entries. */
async function borderLane() {
  const id = (label) => threadNet.devices.find((d) => d.label === label).id;
  const pair = [id("Matter node 14"), id("OpenThread Border Router")];
  const times = [47, 36, 24, 12, 1].map((hours) => now - hours * 3600);
  return openLane(threadNet, pair, times.map((t, i) => [t, i === 3 ? [] : [[0, 1, 3, -27 - i, -92], [1, 0, 1]]]));
}

test("#39 pointing at either chart moves one line through both, with the values and the time of the nearest record", async () => {
  const o = await borderLane();
  const [lqi, rssi] = o.charts();
  assert.deepEqual([cursorOf(lqi), cursorOf(rssi)], [null, null], "no cursor at first");
  const points = find(rssi, (e) => cls(e) === "pt").map((e) => Number(e.attrs.cx));
  o.fire("pointermove", { clientX: points[2] + 20 });
  const [upper, lower] = [cursorOf(lqi), cursorOf(rssi)];
  assert.ok(Math.abs(upper.x - points[2]) < 0.1 && upper.x === lower.x, "the nearest record, the same in both");
  assert.deepEqual(upper.chips.map((c) => c.text).sort(), ["LQI 1", "LQI 3", timeText(now - 24 * 3600, "en", "UTC")].sort());
  assert.deepEqual(lower.chips.map((c) => c.text), ["avg −29 dBm", "last −92 dBm"]);
  assert.deepEqual([upper.rings.length, lower.rings.length], [2, 2]);
  const [blue, orange] = ["LQI 1", "LQI 3"].map((want) => upper.chips.find((c) => c.text === want));
  assert.ok(blue.x < upper.x && orange.x > upper.x, "blue left of the line, orange right of it");
  assert.equal(orange.stroke, lower.rings[0].stroke, "a direction keeps its colour");
  o.fire("pointerleave", { pointerType: "mouse" });
  assert.deepEqual([cursorOf(lqi), cursorOf(rssi), o.readout()], [null, null, ""]);
});

test("#39 edges and equal values: chips change sides and never cover each other", async () => {
  const o = await borderLane();
  for (const clientX of [0, 300, 599]) {
    o.fire("pointermove", { clientX });
    o.charts().forEach((chart, i) => assertChipsClear(chart, `chart ${i} at ${clientX}`));
  }
  const [a, b] = threadNet.devices.map((d) => d.id);
  const times = [47, 24, 1].map((hours) => now - hours * 3600);
  const same = await openLane(threadNet, [a, b], times.map((t) => [t, [[0, 1, 3, -72, -72], [1, 0, 3, -72, -72]]]));
  for (const clientX of [0, 300, 599]) {
    same.fire("pointermove", { clientX });
    same.charts().forEach((chart, i) => assertChipsClear(chart, `equal values, chart ${i} at ${clientX}`));
  }
  const { chips, rings } = cursorOf(same.charts()[1]);
  assert.equal(chips.length, 4, "four values at one height, each with its chip");
  assert.deepEqual([new Set(chips.map((c) => c.stroke)).size, new Set(rings.map((r) => `${r.r} ${r.stroke}`)).size], [2, 2], "both directions to be seen");
});

test("#39 a record without a value says so: the direction that has none, once where both have none", async () => {
  const one = await openLane(threadNet, threadNet.devices.slice(0, 2).map((d) => d.id), [47, 24, 1].map((hours, i) => [now - hours * 3600,
    i === 1 ? [[0, 1, 3, -60]] : [[0, 1, 3, -60], [1, 0, 2, -70]]]));
  one.fire("pointermove", { clientX: 313 });
  const [missing, there] = ["no value", "LQI 3"].map((want) => cursorOf(one.charts()[0]).chips.find((c) => c.text === want));
  assert.ok(missing.x < there.x && missing.stroke !== there.stroke, "in its direction's colour and place");
  const o = await borderLane();
  o.fire("keydown", { key: "End" });
  o.fire("keydown", { key: "ArrowLeft" });
  assert.deepEqual(cursorOf(o.charts()[0]).chips.map((c) => [c.text, c.stroke]), [["no value", undefined], [timeText(now - 12 * 3600, "en", "UTC"), undefined]]);
  assert.deepEqual([cursorOf(o.charts()[1]).chips, cursorOf(o.charts()[1]).rings], [[], []]);
  assertChipsClear(o.charts()[0], "gap");
  assert.match(o.readout(), /Router: no value · .*node 14: no value$/);
});

test("#39 touch: a tap holds the cursor, a scroll that begins on a chart leaves it alone, a sideways drag moves it", async () => {
  const o = await borderLane();
  const x = () => cursorOf(o.charts()[0])?.x ?? null;
  const finger = (type, clientX, clientY) => o.fire(type, { type, clientX, clientY, pointerType: "touch" });
  // As Chromium sends it: the first steps of a vertical drag still arrive before the page takes the gesture.
  finger("pointerdown", 500, 100);
  finger("pointermove", 502, 80);
  finger("pointermove", 503, 60);
  finger("pointerleave", 503, 60);
  assert.equal(x(), null);
  finger("pointerdown", 300, 100);
  finger("click", 300, 100);
  const held = x();
  assert.ok(held > 34);
  finger("pointerleave", 300, 100);
  assert.equal(x(), held, "stays when the finger is lifted");
  finger("pointerdown", 400, 100);
  finger("pointermove", 590, 104);
  assert.ok(x() > held);
  const dragged = x();
  finger("pointermove", 590, 160);
  assert.equal(x(), dragged);
  finger("pointermove", 40, 170);
  assert.ok(x() < dragged, "once sideways, the drag goes on");
});

test("#39 keyboard: arrows step, Home and End jump, Esc removes the cursor and only then reaches the window", async () => {
  const o = await borderLane();
  const box = o.box();
  assert.deepEqual([box.attrs.role, box.tabIndex, box.attrs["aria-valuemin"], box.attrs["aria-valuemax"]], ["slider", 0, "0", "4"]);
  assert.equal(box.attrs["aria-valuetext"], "no record chosen");
  const press = (key, extra = {}) => {
    const seen = { prevented: false, stopped: false };
    o.fire("keydown", { key, ...extra, preventDefault() { seen.prevented = true; }, stopPropagation() { seen.stopped = true; } });
    return seen;
  };
  const at = () => Number(box.attrs["aria-valuenow"]);
  assert.deepEqual(press("Escape"), { prevented: false, stopped: false }, "no cursor: Esc closes the window");
  press("ArrowRight");
  assert.equal(at(), 4, "the first arrow starts at the newest record");
  assert.equal(box.attrs["aria-valuetext"], o.readout(), "a screen reader hears the text below the charts");
  assert.match(o.readout(), /: avg −31 dBm, last −92 dBm, LQI 3 · .*: LQI 1$/);
  press("ArrowRight");
  assert.equal(at(), 4, "nothing after the newest");
  press("ArrowLeft");
  assert.equal(at(), 3);
  press("Home");
  press("ArrowLeft");
  assert.equal(at(), 0);
  press("End");
  assert.equal(at(), 4);
  assert.deepEqual(press("ArrowUp"), { prevented: false, stopped: false }, "scrolls the page");
  assert.deepEqual(press("ArrowLeft", { altKey: true }), { prevented: false, stopped: false }, "the browser's own shortcut");
  o.fire("pointermove", { clientX: 40 });
  assert.equal(at(), 4, "a mouse does not make a screen reader talk");
  assert.deepEqual(press("Escape"), { prevented: true, stopped: true });
  assert.deepEqual([cursorOf(o.charts()[0]), o.readout(), box.attrs["aria-valuetext"]], [null, "", "no record chosen"]);
});

test("#39 Zigbee: one chart, LQI 0 to 255, the same cursor", async () => {
  const [a, b] = changingPair();
  const o = await openLane(network, [a, b], [30, 20, 10].map((hours) => [now - hours * 3600, [[0, 1, 200], [1, 0, 30]]]));
  assert.equal(o.charts().length, 1);
  o.fire("pointermove", { clientX: 599 });
  assert.deepEqual(cursorOf(o.charts()[0]).chips.map((c) => c.text), ["LQI 30", "LQI 200", timeText(now - 10 * 3600, "en", "UTC")]);
  assertChipsClear(o.charts()[0], "Zigbee");
});
