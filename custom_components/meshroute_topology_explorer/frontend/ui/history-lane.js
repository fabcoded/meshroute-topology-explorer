// SPDX-License-Identifier: MIT
// The Direct link tab (spec 9.5, boards M36, M35, M43): both directions of one lane over a window (blue "Y hears X",
// orange "X hears Y") as charts (history-lane-chart.js) with a cursor (history-cursor.js) and its values as text, or as a
// table, and why a direction has none. Above the charts the lane strip: the route the pill belonged to with the lane's two nodes ringed.
// Model pure, drawing as SVG and the legend's symbol swatches. npm test
import { h, svg } from "./dom.js";
import { directionColors, timeText } from "./history-chart.js";
import { bindCursor, cursorLayer } from "./history-cursor.js";
import { laneChart } from "./history-lane-chart.js";
import { nearestIndex } from "./history-route.js";
import { symbolSwatch } from "./legend-tab.js";

/** The lane window choices around a clicked record, as [key, half width in seconds]. */
export const LANE_WINDOWS = Object.freeze([["24h", 86400], ["48h", 2 * 86400], ["7d", 7 * 86400], ["30d", 30 * 86400]]);
/** A direction's values in the order they are written everywhere, with their place in a lane point. */
const VALUES = Object.freeze([["avg", 2], ["last", 3], ["lqi", 1]]);

const has = (points) => points.some((p) => p[1] !== null);

/** One direction of the lane: the receiver and sender, and per value the points [t, value|null], one per record. */
function directionModel(receiver, sender, points) {
  return { receiver, sender, ...Object.fromEntries(VALUES.map(([name, at]) => [name, points.map((p) => [p[0], p[at]])])) };
}

/** What the charts draw: the records' times, per direction (X hears Y orange, Y hears X blue) the series avg, last and
 *  lqi, the regions without a lane or without records, the clicked time. `lane` = history.lane(...) (X = lane.a, Y =
 *  lane.b); now: epoch seconds; firstRecord: the time of the first loaded record or null. */
export function laneModel({ lane, now, firstRecord }) {
  const used = [lane.firstSeen.aHearsB, lane.firstSeen.bHearsA].filter((v) => v !== null);
  const usedFrom = used.length ? Math.min(...used) : null;
  const regions = [];
  if (now < lane.to) regions.push({ kind: "after_now", from: Math.max(now, lane.from), to: lane.to });
  const dataFrom = firstRecord === null ? lane.to : firstRecord;
  if (dataFrom > lane.from) regions.push({ kind: "none", from: lane.from, to: Math.min(dataFrom, lane.to) });
  const limit = usedFrom === null ? Math.min(now, lane.to) : usedFrom;
  if (limit > Math.max(dataFrom, lane.from)) regions.push({ kind: "not_used", from: Math.max(dataFrom, lane.from), to: Math.min(limit, lane.to) });
  return { from: lane.from, to: lane.to, records: lane.aHearsB.map(([t]) => ({ t })), regions, clicked: lane.context ? lane.context.t : null,
    orange: directionModel(lane.a, lane.b, lane.aHearsB), blue: directionModel(lane.b, lane.a, lane.bHearsA) };
}

const hasRssi = (direction) => has(direction.avg) || has(direction.last);

/** A direction's values at record `i` as [name, value], in the order of VALUES; empty for a record without any. */
const valuesAt = (direction, i) => VALUES.map(([name]) => [name, direction[name][i][1]]).filter(([, v]) => v !== null);
/** "avg −27 dBm", "last −92 dBm", "LQI 3". */
const valueText = (t, name, v) => t(`history.lane_value_${name}`, { v: String(v).replace("-", "−") });

/** The lane strip: the route's nodes in travel order, the lane's two nodes ringed with the two directions between them
 *  in the chart's colours. ids: the route's node ids (or just the two), lane: [x, y]. */
export function laneStrip({ ids, pair, deviceOf, theme, t }) {
  const colors = directionColors(theme);
  const items = [];
  ids.forEach((id, i) => {
    const device = deviceOf(id);
    const ring = pair.includes(id);
    items.push(h("div", { class: `strip-node${ring ? " ringed" : ""}`, "data-id": id },
      symbolSwatch(device, theme, theme.neutral, { offline: device.available === false }, 32), h("span", { class: "small", text: device.label || id })));
    if (i + 1 < ids.length) {
      const both = pair.includes(id) && pair.includes(ids[i + 1]);
      const a = svg("svg", { width: 44, height: 20, viewBox: "0 0 44 20", "aria-hidden": "true", class: "strip-link" });
      if (both) {
        a.append(svg("path", { d: "M2 6H38M38 6l-5-3.5M38 6l-5 3.5", stroke: colors.there, fill: "none", "stroke-width": 2 }),
          svg("path", { d: "M42 14H6M6 14l5-3.5M6 14l5 3.5", stroke: colors.back, fill: "none", "stroke-width": 2 }));
      } else a.append(svg("path", { d: "M6 10H38M38 10l-5-3.5M38 10l-5 3.5", stroke: theme.muted, fill: "none", "stroke-width": 1, opacity: 0.6 }));
      items.push(a);
    }
  });
  return h("div", { class: "hist-strip", role: "group" }, items);
}

/** Why a direction has no value in the window, never a silent empty series: an end device keeps no neighbour table, a
 *  border router's cannot be read, so what they hear is in no record; else no record has it. Null where it has one. */
function emptyNote(ctx, { receiver, sender, ...direction }) {
  if (VALUES.some(([name]) => has(direction[name]))) return null;
  const why = ctx.noTable(ctx.deviceOf(receiver));
  return ctx.t(why ? `history.lane_no_values_${why}` : "history.lane_no_values", { name: ctx.labelOf(receiver), other: ctx.labelOf(sender) });
}

/** Where a direction's LQI comes from when its receiver's table cannot be read: the sender was told it. Null else. */
function toldNote(ctx, direction) {
  const told = has(direction.lqi) && !hasRssi(direction) && ctx.noTable(ctx.deviceOf(direction.receiver)) === "unread";
  return told ? ctx.t("history.lane_told", { name: ctx.labelOf(direction.receiver), other: ctx.labelOf(direction.sender) }) : null;
}

/** "A hears B" of a direction. */
const hears = (ctx, { receiver, sender }) => ctx.t("history.lane_hears", { x: ctx.labelOf(sender), y: ctx.labelOf(receiver) });

/** The colours' meaning, with the notes on what is missing and what a last packet looks like. */
function legend(ctx, model) {
  const colors = directionColors(ctx.theme);
  const entry = (color, direction) => {
    const note = emptyNote(ctx, direction);
    return h("span", { class: "hist-key" }, h("i", { class: "key", style: { background: color } }), hears(ctx, direction),
      note ? [": ", h("span", { class: "muted", text: note })] : null);
  };
  const notes = [has(model.blue.last) || has(model.orange.last) ? ctx.t("history.lane_key_rssi") : null, toldNote(ctx, model.blue), toldNote(ctx, model.orange)];
  return h("div", { class: "hist-legend small" }, entry(colors.there, model.blue), entry(colors.back, model.orange),
    notes.filter(Boolean).map((text) => h("span", { class: "muted", text })));
}

/** The charts' alternative: per record the time and each direction's values. With RSSI a direction has a column per
 *  value it has in the window (average, last packet, LQI), else the one of its LQI. */
function table(ctx, model) {
  const directions = [model.orange, model.blue];
  const grouped = directions.some(hasRssi);
  const shown = new Map(directions.map((d) => [d, VALUES.map(([name]) => name).filter((name) => name === "lqi" || has(d[name]))]));
  const columns = (d) => shown.get(d); // once per direction, not per row
  const th = (text, attrs = {}) => h("th", { text, ...attrs });
  const head = [h("tr", {}, th(ctx.t("history.lane_col_time"), { scope: "col", rowSpan: grouped ? 2 : 1 }),
    directions.map((d) => (grouped ? th(hears(ctx, d), { scope: "colgroup", colSpan: columns(d).length }) : th(hears(ctx, d), { scope: "col" }))))];
  if (grouped) head.push(h("tr", {}, directions.map((d) => columns(d).map((name, i) => th(ctx.t(`history.lane_col_${name}`), { scope: "col", class: i ? "" : "first" })))));
  const cell = (v, i) => h("td", { class: grouped && !i ? "first" : "", text: v === null ? "–" : String(v).replace("-", "−") });
  const rows = model.records.map(({ t }, i) => h("tr", {}, h("td", { text: timeText(t, ctx.t.formatLocale, ctx.zone) }),
    directions.map((d) => columns(d).map((name, at) => cell(d[name][i][1], at)))));
  return h("div", { class: "scroll" }, h("table", { class: "hist-table" }, h("thead", {}, head), h("tbody", {}, rows)));
}

/** What the cursor shows at record `i` in the chart of `kind`: per direction the chart's values, blue left of the line,
 *  orange right of it; in the upper chart also the time, and "no value" for a direction without any, once for both. */
function cursorMarks(ctx, model, kind, i) {
  const colors = directionColors(ctx.theme);
  const marks = [[model.blue, colors.there, -1], [model.orange, colors.back, 1]].flatMap(([direction, color, side]) => valuesAt(direction, i)
    .filter(([name]) => (name === "lqi") === (kind === "lqi")).map(([name, value]) => ({ value, text: valueText(ctx.t, name, value), color, side })));
  if (kind !== "lqi") return marks;
  const [blue, orange] = [model.blue, model.orange].map((direction) => valuesAt(direction, i).length > 0);
  const none = { value: null, text: ctx.t("history.lane_no_value") };
  if (!blue && !orange) marks.push({ ...none, color: null, side: -1 });
  else if (!blue) marks.push({ ...none, color: colors.there, side: -1 });
  else if (!orange) marks.push({ ...none, color: colors.back, side: 1 });
  return [...marks, { value: null, text: timeText(model.records[i].t, ctx.t.formatLocale, ctx.zone), color: null, side: 1 }];
}

/** The charts, one cursor through them (history-cursor.js), the values at the cursor as text below, and the legend. For
 *  a screen reader the charts are one slider over the records; its value is that text, set when a key moved it. */
function charts(ctx, model) {
  const { t } = ctx;
  const opts = { t, theme: ctx.theme, width: Math.max(300, ctx.width || 600), lqiMax: ctx.lqiMax, now: ctx.now, clickedText: ctx.clickedText };
  const list = [laneChart(model, "lqi", opts), ...([model.blue, model.orange].some(hasRssi) ? [laneChart(model, "rssi", opts)] : [])];
  const layers = list.map(cursorLayer);
  const readout = h("div", { class: "small hist-readout" });
  const newest = model.records.length - 1;
  const box = h("div", { class: "hist-charts", role: "slider", tabIndex: 0, "aria-label": t("history.cursor"), "aria-valuemin": 0,
    "aria-valuemax": newest, "aria-valuenow": newest, "aria-valuetext": t("history.cursor_none") }, list.map((c) => c.el));
  const indexAt = (clientX) => {
    const [{ el, left, right, width }] = list;
    const { left: edge, width: shown } = el.getBoundingClientRect();
    const part = (((clientX - edge) * width) / Math.max(1, shown) - left) / (right - left);
    return nearestIndex(model.records, model.from + part * (model.to - model.from));
  };
  const onMove = (i, byKey) => {
    const values = (d) => `${hears(ctx, d)}: ${valuesAt(d, i).map(([name, v]) => valueText(t, name, v)).join(", ") || t("history.lane_no_value")}`;
    if (i === null) { readout.replaceChildren(); layers.forEach((layer) => layer.hide()); } else {
      readout.replaceChildren(h("b", { text: timeText(model.records[i].t, t.formatLocale, ctx.zone) }), ` · ${values(model.orange)} · ${values(model.blue)}`);
      layers.forEach((layer, at) => layer.show(model.records[i].t, cursorMarks(ctx, model, list[at].kind, i)));
    }
    if (!byKey && i !== null) return;
    box.setAttribute("aria-valuenow", i ?? newest);
    box.setAttribute("aria-valuetext", i === null ? t("history.cursor_none") : readout.textContent);
  };
  bindCursor(box, { count: model.records.length, indexAt, onMove });
  return [box, readout, legend(ctx, model)];
}

/** The tab. ctx: { t, theme, lane (history.lane), lqiMax, noTable(device), deviceOf, labelOf, now, firstRecord, ids (route nodes), context,
 *  fromRow, clickedText, windowKey, onWindow(key), state ({ table }), zone, width }. */
export function renderLane(container, ctx) {
  const { t, lane, context } = ctx;
  const model = laneModel({ lane, now: ctx.now, firstRecord: ctx.firstRecord });
  const [x, y] = [lane.a, lane.b]; // X hears Y orange, Y hears X blue
  const windows = ctx.fromRow ? [h("span", { class: "seg on static", text: t("history.lane_range_last") })]
    : LANE_WINDOWS.map(([key]) => h("button", { type: "button", class: `seg${ctx.windowKey === key ? " on" : ""}`, "aria-pressed": String(ctx.windowKey === key),
      text: t(`history.lane_range_${key}`), on: { click: () => ctx.onWindow(key) } }));
  const title = h("h3", { class: "hist-lane-title", text: t("history.lane_title", { x: ctx.labelOf(x), y: ctx.labelOf(y) }) });
  const nodes = context && context.ids.length ? context.ids : [x, y];
  const strip = laneStrip({ ids: nodes, pair: [x, y], deviceOf: ctx.deviceOf, theme: ctx.theme, t });
  const from = h("p", { class: "small muted hist-lane-from", text: context ? t("history.lane_from", {
    way: t(context.direction === "there" ? "history.way_there" : "history.way_back"), time: timeText(context.t, t.formatLocale, ctx.zone),
    n: context.hopIndex + 1, count: context.hopCount }) : t("history.lane_from_row") });
  const asTable = ctx.state.table;
  const toggle = h("button", { type: "button", class: "link", text: t(asTable ? "history.lane_chart" : "history.lane_table"),
    on: { click: () => { ctx.state.table = !ctx.state.table; renderLane(container, ctx); } } });
  container.replaceChildren(h("div", { class: "hist-lane-head" }, h("div", { class: "hist-seg", role: "group" }, windows)), title, strip, from,
    ...(asTable ? [table(ctx, model)] : charts(ctx, model)), toggle);
}
