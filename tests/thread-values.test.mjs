// SPDX-License-Identifier: MIT
// The values of a Thread direction (#36, #37; spec 3.2 "Values of a direction"): one resolution per direction
// (engines/thread/reception.js) with its source and the reason for a missing signal strength, for every kind of
// receiver; the lines of a label and their switches; the sentences in the label's card and the route card; an
// unavailable sleeping device with and without a last table; and that the map, the card, the neighbours and the route
// say the same. Expected values are worked out by hand from tests/thread-routes-fixture.mjs. Fake DOM. Run: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { installFakeDom, FakeEl } from "./dom-fake.mjs";

installFakeDom();
FakeEl.prototype.focus = function focus() {}; // the label's card takes focus when it opens
const F = "../custom_components/meshroute_topology_explorer/frontend/";
const { buildThreadNetwork } = await import(`${F}engines/thread/model.js`);
const { FAR_APART_DB, farApart, heard } = await import(`${F}engines/thread/reception.js`);
const { threadNeighbourRows } = await import(`${F}engines/thread/details.js`);
const { ENGINES } = await import(`${F}engines/index.js`);
const { translator } = await import(`${F}ui/i18n.js`);
const { Slideout } = await import(`${F}ui/slideout.js`);
const { cardLine, cardSeries, openPairCard } = await import(`${F}ui/history-card.js`);
const { buildScene } = await import(`${F}graph/renderer.js`);
const { idOf, threadRoutesSample } = await import("./thread-routes-fixture.mjs");
const { demoThread } = await import("../demo/demo-network.mjs");

const { thread } = ENGINES;
const t = translator("en");
const plain = (s) => s.replace(/\s+/g, " ").trim();
/** The sample with `change(sample)` applied, built; `tables` false: without thread_tables. */
function built(change = () => {}, { tables = true } = {}) {
  const s = threadRoutesSample();
  change(s);
  return buildThreadNetwork(s.topology, { deviceRegistry: s.registry, ...(tables ? { tables: s.tables } : {}) });
}
const NODE = { LU: 14, LO: 15, TE: 16, KF: 18, P1: 21, P2: 22, P3: 23, XS: 24 };
const tableOf = (s, k) => s.tables.nodes.find((n) => n.node_id === NODE[k]);
const snapshotOf = (s, k) => s.topology.nodes.find((n) => n.node_id === NODE[k]);
/** The neighbour entry of `sender` in `hearer`'s table, and the route entry of `to` in `from`'s. */
const ext = (k) => idOf(k).replaceAll(":", "").toUpperCase();
const entry = (s, hearer, sender) => tableOf(s, hearer).neighbor_table.find((e) => e.extAddress === ext(sender));
const routeEntry = (s, from, to) => tableOf(s, from).route_table.find((e) => e.extAddress === ext(to));
const unlist = (s, hearer, sender) => {
  const n = tableOf(s, hearer);
  n.neighbor_table = n.neighbor_table.filter((e) => e.extAddress !== ext(sender));
};
/** What `hearer` hears of `sender`, as the pairs hold it. */
function direction(net, sender, hearer) {
  const [s, h] = [idOf(sender), idOf(hearer)];
  const p = net.pairs.find((x) => [x.a, x.b].includes(s) && [x.a, x.b].includes(h));
  return p.a === h ? p.ab : p.ba;
}
const values = (d) => [d.rssi, d.last, d.lqi, d.source, d.reason && d.reason.code];
const names = (net) => (id) => net.devices.find((d) => d.id === id).label;
const note = (net, d, sender, hearer) => t(thread.valueNote(d), { hearer: names(net)(idOf(hearer)), sender: names(net)(idOf(sender)) });

test("#36 a readable neighbour table gives average, last packet and LQI, both RSSI as reported", () => {
  const net = built();
  // The climate sensor at its parent Lamp 1: average −13, last packet −42, LQI 3 (fixture CHILD_HEARD).
  assert.deepEqual(values(direction(net, "KF", "LU")), [-13, -42, 3, "neighbours", null]);
  assert.deepEqual(values(direction(net, "LU", "LO")), [-37, -37, 3, "neighbours", null]);
});

test("#36 no value: 127, 0, positive, null and out of range, in the tables and in the snapshot; −1 and −128 are values", () => {
  for (const bad of [127, 0, 5, null, -129, undefined]) {
    const net = built((s) => Object.assign(entry(s, "LO", "LU"), { averageRssi: bad, lastRssi: bad }));
    assert.deepEqual(values(direction(net, "LU", "LO")), [null, null, 3, "neighbours", "no_rssi"], String(bad));
    const snapshot = built((s) => s.topology.connections.forEach((c) => {
      for (const d of [c.source_to_target, c.target_to_source]) if (d) d.rssi = bad;
    }), { tables: false });
    assert.equal(direction(snapshot, "LU", "LO").rssi, null, `snapshot ${bad}`);
  }
  const edge = built((s) => Object.assign(entry(s, "LO", "LU"), { averageRssi: -1, lastRssi: -128 }));
  assert.deepEqual(values(direction(edge, "LU", "LO")), [-1, -128, 3, "neighbours", null]);
  // One of the two missing: the other stands alone, and no reason is needed.
  const one = built((s) => Object.assign(entry(s, "LO", "LU"), { lastRssi: 0 }));
  assert.deepEqual(values(direction(one, "LU", "LO")), [-37, null, 3, "neighbours", null]);
});

test("#36 LQI 0 with a valid RSSI is a measured low reading, without one it is no value and never the weakest hop", () => {
  const low = built((s) => Object.assign(entry(s, "LO", "LU"), { lqi: 0, averageRssi: -99, lastRssi: -98 }));
  assert.deepEqual(values(direction(low, "LU", "LO")), [-99, -98, 0, "neighbours", null]);
  const none = built((s) => Object.assign(entry(s, "P2", "XS"), { lqi: 0, averageRssi: 127, lastRssi: 127 }));
  assert.deepEqual(values(direction(none, "XS", "P2")), [null, null, null, "parent", "lqi0"], "only the parent link is known");
  const r = none.routing.routeTo(idOf("XS"), idOf("BRA"));
  assert.equal(r.there.hops[0].lqi, null);
  assert.equal(r.there.weakest, 1, "unknown is not weak: the next hop with LQI 2 is");
});

test("#37 a border router that is no Matter device: the LQI it told the sender, its reason; LQI out 0 is not known yet", () => {
  const net = built();
  const d = direction(net, "LU", "BRA");
  assert.deepEqual(values(d), [null, null, 2, "lqi out", "not_matter"]);
  assert.equal(note(net, d, "LU", "BRA"), "No dBm: Border router A is not a Matter device, so its measurements cannot be read. "
    + "This is normal. The LQI comes from Lamp 1's table.");
  for (const change of [{ LQIOut: 0 }, { LQIOut: 4 }, { LQIOut: null }, { linkEstablished: false }]) {
    const none = direction(built((s) => Object.assign(routeEntry(s, "LU", "BRA"), change)), "LU", "BRA");
    assert.deepEqual(values(none), [null, null, null, null, "not_matter"], JSON.stringify(change));
  }
});

test("#37 the reason comes from the data: a Matter device that routes to the border never gets the border router's sentence", () => {
  // Lamp 2 without a neighbour table (attribute not reported): what it hears comes from the senders' LQI out.
  const net = built((s) => { tableOf(s, "LO").neighbor_table = null; s.topology.connections.forEach((c) => {
    if (c.source === "15") c.source_to_target = null;
    if (c.target === "15") c.target_to_source = null;
  }); });
  const d = direction(net, "LU", "LO");
  assert.deepEqual(values(d), [null, null, 3, "lqi out", "table_missing"]);
  assert.equal(note(net, d, "LU", "LO"), "No dBm: Lamp 2's neighbour table is not in the Matter server's copy. The LQI comes from Lamp 1's table.");
  // A node the Matter server lists without knowing it, and that is no border router.
  const unknown = built((s) => {
    const br = s.topology.nodes.find((n) => n.host_name === "Border router A");
    Object.assign(br, { kind: "thread_unknown", role: "router" });
  });
  const u = direction(unknown, "LU", "BRA");
  assert.deepEqual(values(u), [null, null, 2, "lqi out", "not_identified"]);
  assert.doesNotMatch(note(unknown, u, "LU", "BRA"), /is not a Matter device/);
});

test("#37 a readable router that does not list the sender: the LQI it told, and no sentence about border routers or unread tables", () => {
  const net = built((s) => unlist(s, "P1", "P2"));
  const d = direction(net, "P2", "P1");
  assert.deepEqual(values(d), [null, null, 2, "lqi out", "not_listed"]);
  const text = note(net, d, "P2", "P1");
  assert.equal(text, "No dBm: Plug 1's neighbour table was read and does not list Plug 2. The LQI comes from Plug 2's table.");
  assert.doesNotMatch(text, /border router|cannot be read|Matter device/i);
  // Without a linked route entry nothing is known: "–", as before.
  const none = direction(built((s) => { unlist(s, "P1", "P2"); routeEntry(s, "P2", "P1").linkEstablished = false; }), "P2", "P1");
  assert.deepEqual([...values(none), none.state], [null, null, null, null, "not_listed", "unknown"]);
  assert.equal(thread.laneValue(none, {}), "–");
});

test("#37 an unavailable device: nothing is drawn of it and nothing it was told is used", () => {
  for (const off of [(s) => { snapshotOf(s, "XS").available = false; }, (s) => { tableOf(s, "XS").available = false; }]) {
    const net = built(off);
    const d = direction(net, "P2", "XS");
    assert.deepEqual([...values(d), d.state], [null, null, null, null, "unavailable", "unknown"]);
    assert.equal(note(net, d, "P2", "XS"), "Motion sensor is unavailable: its last known readings are not shown.");
  }
  const { tables } = built((s) => { tableOf(s, "LU").available = false; }).routing;
  assert.deepEqual(values(heard(tables, idOf("LU"), idOf("BRA"))), [null, null, null, null, "not_matter"], "its LQI out is stale");
});

test("#36 without thread_tables everything rests on the snapshot: the average and the LQI, no last packet, no LQI out", () => {
  const net = built(() => {}, { tables: false });
  assert.equal(net.routing, null);
  assert.deepEqual(values(direction(net, "LU", "LO")), [-37, null, 3, "neighbours", null]);
  const br = direction(net, "LU", "BRA");
  assert.deepEqual([...values(br), br.state], [null, null, null, null, "not_matter", "unknown"]);
  assert.equal(note(net, br, "LU", "BRA"), "No dBm and no LQI: Border router A is not a Matter device, so its measurements "
    + "cannot be read. No LQI is known from Lamp 1's table either.");
});

test("#37 LQI out fills a direction only: pairs, the pill's count and the overview's lanes are those of the tables read", () => {
  const net = built();
  const bare = built((s) => s.tables.nodes.forEach((n) => n.route_table.forEach((e) => { e.LQIOut = 0; })));
  assert.deepEqual(net.pairs.map((p) => [p.a, p.b]), bare.pairs.map((p) => [p.a, p.b]));
  assert.deepEqual(net.status, bare.status);
  const drawn = (n) => {
    const scene = thread.scene.classify(buildScene(n, (s) => s.length * 6));
    return thread.scene.overview(scene, {}).map((l, i) => l && scene.lanes[i].key).filter(Boolean);
  };
  assert.deepEqual(drawn(net), drawn(bare));
});

// ---- the label on the map and its switches ----

const labelOf = (dir, view) => plain(thread.laneValue({ state: "measured", ...dir }, {}, view).replaceAll("\n", " | "));

test("#36 a label has one line per value that is there, in the order average, last packet, LQI, without a unit", () => {
  const all = { rssi: -72, last: -71, lqi: 3, source: "neighbours", reason: null };
  assert.equal(labelOf(all, {}), "avg −72 | last −71 | LQI 3");
  assert.equal(labelOf({ ...all, last: null }, {}), "avg −72 | LQI 3");
  assert.equal(labelOf({ ...all, rssi: null }, {}), "last −71 | LQI 3");
  assert.equal(labelOf({ ...all, lqi: null }, {}), "avg −72 | last −71");
  const told = { rssi: null, last: null, lqi: 3, source: "lqi out", reason: { code: "not_matter" } };
  assert.equal(labelOf(told, {}), "LQI 3 ⓘ", "the i says: the card gives a reason");
  // Each switch takes its line away, whatever the others do; no line left is no label.
  assert.equal(labelOf(all, { valueAvg: false }), "last −71 | LQI 3");
  assert.equal(labelOf(all, { valueLast: false }), "avg −72 | LQI 3");
  assert.equal(labelOf(all, { valueLqi: false }), "avg −72 | last −71");
  assert.equal(labelOf(all, { valueAvg: false, valueLast: false, valueLqi: false }), "");
  assert.equal(labelOf(told, { valueLqi: false }), "");
});

test("#36 the switches change labels only: route, weakest hop, costs, lanes and the cards stay", () => {
  const net = built();
  const scene = thread.scene.classify(buildScene(net, (s) => s.length * 6));
  const i = scene.index.get(idOf("XS"));
  const focus = (view) => thread.scene.focus(scene, i, { selected: i, ...view }).hops;
  const off = { valueAvg: false, valueLast: false, valueLqi: false };
  const same = (hops) => hops.map(({ text, ...rest }) => rest);
  assert.deepEqual(same(focus({})), same(focus(off)));
  assert.ok(focus({}).every((x) => x.text), "every hop and every grey link has a label");
  assert.ok(focus(off).every((x) => x.text === ""));
  assert.equal(plain(thread.valueText(direction(net, "XS", "P2"))), "avg −83 dBm · last −83 dBm · LQI 2");
});

test("#37 where the map marks a direction, the LQI told takes the mark's place: '?', 'Parent' and '– dBm'; elsewhere nothing is added", () => {
  const net = built((s) => { // the door sensor hangs on border router A
    const fresh = threadRoutesSample({ fresh: true });
    Object.assign(s, fresh);
  });
  const scene = thread.scene.classify(buildScene(net, (s) => s.length * 6));
  const at = (k) => scene.index.get(idOf(k));
  const focusOf = (k, view = {}) => thread.scene.focus(scene, at(k), view);
  const label = (x) => plain((x.text ?? thread.laneValue(x.dir, { parent: "Parent" }, {})).replaceAll("\n", " | "));
  // A click on the border router: its neighbours' lanes to it, drawn "?" before, look like measured neighbours.
  const br = focusOf("BRA", { selected: at("BRA") });
  const toBr = br.hops.filter((x) => x.h === at("BRA"));
  assert.equal(br.glyphs.length, 0);
  assert.deepEqual(toBr.map((x) => [label(x), x.cls]).sort(), [["LQI 1 ⓘ", "neighbour"], ["LQI 2 ⓘ", "neighbour"],
    ["LQI 3 ⓘ", "neighbour"], ["LQI 3 ⓘ", "parent"], ["LQI 3 ⓘ", "parent"]]);
  // The sensor's hover: the lane to its parent said "Parent".
  assert.deepEqual(focusOf("TE", { selected: -1 }).hops.filter((x) => x.h === at("BRA")).map(label), ["LQI 3 ⓘ"]);
  // Its route: the hop to the border router; the grey links of the others to it stay away, as before.
  const route = focusOf("TE", { selected: at("TE") });
  const towards = route.hops.filter((x) => x.h === at("BRA"));
  assert.deepEqual(towards.map((x) => [label(x), x.cls]), [["LQI 3 ⓘ", "route"]]);
});

test("#36 the View tab: three checkboxes with the tables, no 'Last packet' without them, none for Zigbee", () => {
  const group = (net) => thread.options(net).find((g) => g.id === "values");
  const keys = (g) => g.controls.map((c) => [c.kind, c.key]);
  assert.deepEqual(keys(group(built())), [["checkbox", "valueAvg"], ["checkbox", "valueLast"], ["checkbox", "valueLqi"]]);
  const without = group(built(() => {}, { tables: false }));
  assert.deepEqual(keys(without), [["checkbox", "valueAvg"], ["checkbox", "valueLqi"]]);
  assert.match(t(without.note), /The last packet is in the Thread tables, which could not be read/);
  assert.deepEqual(group(built()).controls.map((c) => t(c.label)), ["Average (avg)", "Last packet (last)", "Link quality (LQI)"]);
  assert.equal(ENGINES.zigbee.settings.keys.some((k) => k.startsWith("value")), false);
});

test("#36 a line switched off stays off after a reload: it is stored with the network's settings", async () => {
  const { SettingsClient } = await import(`${F}ui/settings.js`);
  let stored = null;
  const callWS = async (msg) => {
    if (msg.type.endsWith("/get")) return { settings: stored };
    stored = msg.settings;
    return {};
  };
  const open = async () => {
    const client = new SettingsClient({ callWS, network: "thread-x", engineSettings: thread.settings, timers: { setTimeout: () => 0, clearTimeout() {} } });
    await client.load();
    return client;
  };
  const first = await open();
  assert.equal(first.settings.valueAvg, true, "on by default");
  first.update({ valueAvg: false });
  await first.flush();
  const again = (await open()).settings;
  assert.deepEqual([again.valueAvg, again.valueLast, again.valueLqi], [false, true, true]);
});

test("#36 the legend's samples follow the switches and explain the i", () => {
  const rows = (view) => thread.legend({ foreground: "#000", muted: "#888" }, view).filter((e) => e.kind === "rx")
    .map((e) => [e.id, plain(e.sample.replaceAll("\n", " | "))]);
  assert.deepEqual(rows({}), [["rx-told", "LQI 3 ⓘ"], ["rx-thread", "avg −75 | last −74 | LQI 3"]]);
  assert.deepEqual(rows({ valueAvg: false }), [["rx-told", "LQI 3 ⓘ"], ["rx-thread", "last −74 | LQI 3"]]);
  assert.deepEqual(rows({ valueLqi: false }), [["rx-thread", "avg −75 | last −74"]]);
});

// ---- the cards ----

/** The Details of device `id`: { text (the drawer's), info (the nodes and texts of "About these values") }. */
function details(net, id, now = threadRoutesSample().tables.read_at * 1000) {
  const box = new FakeEl("div");
  const slideout = new Slideout();
  thread.details(box, { network: net, t, id, onSelect() {}, onFindings() {}, now, slideout });
  return { box, text: plain(box.textContent), info: slideout.offered ? slideout.offered.info : [] };
}

test("#36 #37 map, label's card, neighbours and route name the same values for every direction of every route", () => {
  for (const net of [built(), buildThreadNetwork(demoThread({ readAt: 1767268800 }).topology, { tables: demoThread({ readAt: 1767268800 }).tables })]) {
    let compared = 0;
    for (const d of net.devices) {
      const route = net.routing.defaultRoute(d.id);
      if (!route) continue;
      for (const hop of [...route.there.hops, ...route.back.hops]) {
        const row = threadNeighbourRows(net, hop.to).find((x) => x.id === hop.from);
        assert.equal(thread.valueText(hop), thread.valueText(row.hears), `${hop.from} > ${hop.to}`);
        assert.equal(thread.valueNote(hop), thread.valueNote(row.hears));
        assert.ok(plain(details(net, hop.to).text).includes(plain(thread.valueText(hop))), "the neighbours card's text");
        compared += 1;
      }
    }
    assert.ok(compared > 20, `${compared} directions compared`);
  }
});

test("#37 the route card: the reason once, before the weakest hop, and no '– dBm' anywhere", () => {
  const { text } = details(built(), idOf("XS"));
  assert.doesNotMatch(text, /– dBm/);
  const reason = "No dBm: Border router B is not a Matter device, so its measurements cannot be read. This is normal. The LQI comes from Plug 3's table.";
  assert.equal(text.split(reason).length, 2, text);
  assert.ok(text.indexOf(reason) < text.indexOf("Weakest there:"));
  assert.match(text, /there LQI 3 Plug 3's “LQI out”/);
  assert.doesNotMatch(details(built(), idOf("BRA")).text, /#12|border router query/i);
});

test("#37 'far apart' from 20 dB on, on a route of the affected device only", () => {
  assert.equal(FAR_APART_DB, 20);
  assert.deepEqual([[-40, -59], [-40, -60], [-60, -40], [-13, -93], [null, -60], [-60, null]].map(([rssi, last]) => farApart({ rssi, last })),
    [false, true, true, true, false, false]);
  const text = "Average and last packet are far apart. The average is then usually wrong, and so is the LQI computed from it.";
  // The climate sensor's average at Lamp 1 is −13 next to a last packet of −42: 29 dB; the motion sensor's are equal.
  assert.ok(details(built(), idOf("KF")).text.includes(text));
  assert.ok(!details(built(), idOf("XS")).text.includes(text));
});

test("#37 'About these values' gives the overview by the receiver's type, also for a border router", () => {
  for (const id of [idOf("XS"), idOf("BRA")]) {
    const { info } = details(built(), id);
    const words = plain(info.map((x) => (typeof x === "string" ? x : x.textContent)).join(" "));
    for (const text of ["When a value can be missing", "Border router (not a Matter device)never", "Routeryesyes", "End device, always onyesyes",
      "Sleeping end deviceparent onlyparent only", "The device measures every packet from its parent itself", "Both are missing while",
      "the LQI is computed from the average", "about once a day and when it reconnects"]) {
      assert.ok(words.includes(text), text);
    }
  }
});

test("#37 an unavailable sleeping device: sleep alone is no reason, its last values with the day of the read, no diagnosis", () => {
  const off = (change = () => {}) => (s) => { snapshotOf(s, "KF").available = false; change(s); };
  const line = (net, id = idOf("KF")) => details(net, id).box.find((el) => el.tag === "p" && /^Sleep alone/.test(el.textContent)).map((el) => plain(el.textContent));
  const day = (s) => new Intl.DateTimeFormat(t.formatLocale, { month: "short", day: "numeric" }).format(s * 1000);
  const readAt = threadRoutesSample().tables.read_at;
  // Its own table: Lamp 1 at −85, LQI out 3 (what Lamp 1 told it); read between 70 and 60 minutes before.
  assert.deepEqual(line(built(off())), [`Sleep alone does not cause this. Last table read (${day(readAt - 3600)}): last packet −85 dBm; LQI 3 at Lamp 1.`]);
  const times = (neighbor) => off((s) => { tableOf(s, "KF").times = { neighbor_table: neighbor, route_table: null }; });
  const hi = readAt - 5 * 86400;
  assert.match(line(built(times({ lo: null, hi })))[0], new RegExp(`Last table read \\(${day(hi)} or earlier\\):`));
  assert.match(line(built(times({ lo: hi - 2 * 86400, hi })))[0], /Last table read \(\w+ \d+\s?–\s?(\w+ )?\d+\):/);
  assert.match(line(built(times(null)))[0], /Last table read \(date unknown\):/);
  // No last packet: the average, named as such. No value at all, no table, no tables read: only the first sentence.
  assert.match(line(built(off((s) => { entry(s, "KF", "LU").lastRssi = 0; })))[0], /: average −85 dBm; LQI 3 at Lamp 1\.$/);
  const only = ["Sleep alone does not cause this."];
  assert.deepEqual(line(built(off((s) => { Object.assign(entry(s, "KF", "LU"), { lastRssi: 0, averageRssi: 0 }); routeEntry(s, "KF", "LU").LQIOut = 0; }))), only);
  assert.deepEqual(line(built(off((s) => { s.tables.nodes = s.tables.nodes.filter((n) => n.node_id !== NODE.KF); }))), only);
  assert.deepEqual(line(built(off(), { tables: false })), only);
  // Available, or not asleep: nothing is said.
  assert.deepEqual(line(built()), []);
  assert.deepEqual(line(built((s) => { snapshotOf(s, "P3").available = false; }), idOf("P3")), []);
});

/** The label's card of the link between a and b, as a click opens it; the 48 h line from `lane` points. */
function pairCard(net, a, b, lane = []) {
  const scene = thread.scene.classify(buildScene(net, (s) => s.length * 6));
  const at = (id) => scene.laneByKey.get(`${scene.index.get(id[0])}>${scene.index.get(id[1])}`).dir;
  const links = [[b, a], [a, b]].map((x) => ({ sender: x[0], hearer: x[1], text: thread.valueText(at(x)), note: thread.valueNote(at(x)), rankPct: null }));
  const card = openPairCard({ host: new FakeEl("div"), t, x: 0, y: 0, a, b, links, names: names(net), onOpen() {}, onClose() {},
    loader: { get: async () => ({ state: "ok", history: { lane: () => ({ aHearsB: lane }) } }) } });
  return plain(card.el.textContent);
}

test("#37 the label's card names all values and gives the reason with both devices; a full pair needs none", () => {
  const net = built();
  const card = pairCard(net, idOf("LU"), idOf("BRA"));
  assert.ok(card.includes("Lamp 1 hears Border router A · avg −86 dBm · last −86 dBm · LQI 2"), card);
  assert.ok(card.includes("Border router A hears Lamp 1 · LQI 2"), card);
  assert.ok(card.includes("No dBm: Border router A is not a Matter device, so its measurements cannot be read. This is normal. The LQI comes from Lamp 1's table."));
  assert.doesNotMatch(pairCard(net, idOf("LU"), idOf("LO")), /No dBm/);
});

test("#36 the card's small line keeps to one scale: the average where the records hold one, else the LQI", () => {
  const link = { hearer: "h", sender: "s", text: "x", rankPct: null };
  const series = (points) => cardSeries({ lane: () => ({ aHearsB: points }) }, link);
  // Points as the history gives them: [t, lqi, rssi, last], and the shorter ones of older records.
  assert.deepEqual(series([[1, 3, -70, -71], [2, 3, null, null], [3, null, null, null], [4, 2, -80, null]]), [[1, -70], [2, null], [3, null], [4, -80]]);
  assert.deepEqual(series([[1, 3, -70], [2, 3], [3, null]]), [[1, -70], [2, null], [3, null]]);
  assert.deepEqual(series([[1, 2, null, null], [2, 1, null, null]]), [[1, 2], [2, 1]], "only the LQI a border router told");
  assert.deepEqual(series([[1, 120], [2, 64]]), [[1, 120], [2, 64]], "Zigbee");
  assert.equal(cardLine(t, { ...link, text: "64", rankPct: 45 }, (id) => id), "h hears s · 64 · rank 45 %");
});
