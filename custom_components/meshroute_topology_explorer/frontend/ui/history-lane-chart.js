// SPDX-License-Identifier: MIT
// The charts of the Direct link tab as SVG (spec 9.5, boards M36, M43): LQI over time, and below it for Thread the RSSI
// over the same time, the average as a line and the last packet as hollow points on a fine dotted line; blue "Y hears X",
// orange "X hears Y". Colours of text, grid and areas come from the stylesheet, so they follow the theme. npm test
import { svg } from "./dom.js";
import { directionColors, linePath, scale, tickText, timeTicks } from "./history-chart.js";

const LEFT = 34;
const RIGHT = 8;
const TOP = 8;
const BOTTOM = 22;
/** Below this many records every point is drawn; above it the line alone, with the points that have no line. Own choice. */
const DENSE = 40;
const AREA_TEXT = { after_now: "history.lane_after_now", not_used: "history.lane_not_used", none: "history.lane_none" };
const AXES = {
  lqi: { height: 170, values: ["lqi"], label: "history.lane_axis_lqi" },
  rssi: { height: 120, values: ["avg", "last"], label: "history.lane_axis_rssi" },
};

const text = (attrs, content) => { const el = svg("text", { class: "lbl", ...attrs }); el.textContent = content; return el; };
const drawn = (points) => points.map((p) => p[1]).filter((v) => v !== null);

/** The value range of an axis: LQI 0 to its maximum; RSSI from -100 to -30 dBm, wider where a value lies outside, and
 *  never above 0 dBm, as no value is. */
function domainOf(kind, model, lqiMax) {
  if (kind === "lqi") return [0, lqiMax];
  const values = [model.blue, model.orange].flatMap((d) => [...drawn(d.avg), ...drawn(d.last)]);
  return [Math.min(-100, ...values) - 5, Math.min(0, Math.max(-30, ...values) + 5)];
}

/** One chart of the model (history-lane.js laneModel). kind "lqi" | "rssi"; ctx: { t, theme, width, lqiMax, now,
 *  clickedText }. Returns { el, kind, x, y (scales), left, right, top, bottom (the plot, px in the viewBox), width }. */
export function laneChart(model, kind, ctx) {
  const { height, label } = AXES[kind];
  const plot = { left: LEFT, right: ctx.width - RIGHT, top: TOP, bottom: height - BOTTOM };
  const domain = domainOf(kind, model, ctx.lqiMax);
  const el = svg("svg", { viewBox: `0 0 ${ctx.width} ${height}`, width: "100%", class: "hist-chart", role: "img", "aria-label": ctx.t(label) });
  const chart = { el, kind, ...plot, width: ctx.width, x: scale([model.from, model.to], [plot.left, plot.right]),
    y: scale(domain, [plot.bottom, plot.top]) };
  drawAreas(chart, model, ctx);
  drawAxes(chart, model, domain, ctx);
  drawSeries(chart, model, ctx);
  drawTimes(chart, model, ctx);
  return chart;
}

/** The areas without records or without readings of the link, named in the upper chart where the name fits (a width
 *  estimate of 5.6 px per letter at 11 px, with 4 px to each side). */
function drawAreas({ el, kind, x, top, bottom }, model, { t }) {
  for (const r of model.regions) {
    const [x0, x1] = [x(r.from), x(r.to)];
    el.append(svg("rect", { x: x0, y: top, width: Math.max(0, x1 - x0), height: bottom - top, class: `region ${r.kind}` }));
    const name = t(AREA_TEXT[r.kind]);
    if (kind !== "lqi" || x1 - x0 < name.length * 5.6 + 8) continue;
    const atEnd = r.kind === "after_now";
    el.append(text({ x: atEnd ? x1 - 4 : x0 + 4, y: top + 11, "text-anchor": atEnd ? "end" : "start" }, name));
  }
}

/** Three value lines with their numbers, and the time ticks. */
function drawAxes({ el, x, y, left, right, bottom, width }, model, [low, high], { t }) {
  for (const v of [low, (low + high) / 2, high].map(Math.round)) {
    el.append(svg("line", { x1: left, x2: right, y1: y(v), y2: y(v), class: "grid" }), text({ x: left - 4, y: y(v) + 3, "text-anchor": "end" }, String(v)));
  }
  for (const k of timeTicks(model.from, model.to, Math.max(2, Math.floor(width / 80)))) {
    el.append(text({ x: x(k.t), y: bottom + 16, "text-anchor": "middle" }, tickText(k, t.formatLocale)));
  }
}

/** Both directions' values: the average (or the LQI) first, the last packet over it. */
function drawSeries(chart, model, { theme }) {
  const colors = directionColors(theme);
  const sparse = model.records.length < 3; // points only
  for (const name of AXES[chart.kind].values) {
    const [blue, orange] = [model.blue[name], model.orange[name]];
    const last = name === "last" ? " last" : "";
    // Orange lies over blue. Where both have the same value (often with LQI 0 to 3) blue shows through: dashes on the
    // line, a rim around the point.
    const same = blue.map(([t, v], i) => [t, v === orange[i][1] ? v : null]);
    if (!sparse) {
      for (const [points, color, extra] of [[blue, colors.there, ""], [orange, colors.back, ""], [same, colors.there, " same"]]) {
        chart.el.append(svg("path", { d: linePath(points, chart.x, chart.y), stroke: color, class: `line${last}${extra}` }));
      }
    }
    drawPoints(chart, blue, colors.there, last, (i) => (same[i][1] === null ? 0 : 1.6));
    drawPoints(chart, orange, colors.back, last, () => 0);
  }
}

/** The points of one series; rim(i): how much larger point i is. A dense series is its line alone, but a value between
 *  two gaps keeps its point, as it has no line to show it. */
function drawPoints({ el, x, y }, points, color, last, rim) {
  const alone = (i) => [points[i - 1], points[i + 1]].every((p) => !p || p[1] === null);
  points.forEach(([t, v], i) => {
    if (v === null || !(points.length < DENSE || alone(i))) return;
    el.append(svg("circle", { cx: x(t), cy: y(v), r: (last ? 3 : 2.4) + rim(i), [last ? "stroke" : "fill"]: color, class: `pt${last}` }));
  });
}

/** The lines at now and at the clicked record, the latter with its value in the upper chart. */
function drawTimes({ el, kind, x, top, bottom }, model, { now, clickedText }) {
  const line = (t, cls) => svg("line", { x1: x(t), x2: x(t), y1: top, y2: bottom, class: cls });
  if (now >= model.from && now <= model.to) el.append(line(now, "now"));
  if (model.clicked === null) return;
  el.append(line(model.clicked, "clicked"));
  if (kind === "lqi" && clickedText) el.append(text({ x: x(model.clicked) + 4, y: bottom - 6 }, clickedText));
}
