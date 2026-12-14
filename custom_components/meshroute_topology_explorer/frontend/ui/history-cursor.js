// SPDX-License-Identifier: MIT
// The cursor of the Direct link charts (#39, spec 9.5, board M43): one line through every chart of the tab at one record,
// a ring on each value there and a chip with the value beside it. This file holds where the chips go (placeChips, pure),
// how the cursor is drawn (cursorLayer) and what moves it (bindCursor): mouse, touch, keyboard. What a chip says comes
// from history-lane.js. Colours of text and chips come from the stylesheet, so they follow the theme. npm test
import { svg } from "./dom.js";

const HEIGHT = 18;
const GAP = 2;
/** From the line to a chip: clear of the ring (radius 5 and its outline). */
const OFFSET = 8;
/** Width of a chip for its text (11.5 px, semi-bold): an estimate, as nothing is laid out before it is drawn. */
const widthOf = (text) => text.length * 6.6 + 12;

/** Places for chips { text, side (-1 left of the line, 1 right), y (wanted centre) } beside the line at x inside the plot
 *  { left, right, top, bottom }: each on its side, on the other one where its side has no room (the chart's edge), and
 *  below one another where they would touch. Returns the chips with { x (left edge), y (centre), w, h }. */
export function placeChips(chips, { x, left, right, top, bottom }) {
  const fits = (w, side) => (side > 0 ? x + OFFSET + w <= right : x - OFFSET - w >= left);
  const placed = chips.map((chip) => {
    const w = widthOf(chip.text);
    const side = fits(w, chip.side) || !fits(w, -chip.side) ? chip.side : -chip.side;
    return { ...chip, side, w, h: HEIGHT, x: side > 0 ? x + OFFSET : x - OFFSET - w };
  });
  for (const side of [-1, 1]) {
    const column = placed.filter((chip) => chip.side === side).sort((a, b) => a.y - b.y);
    let free = top + HEIGHT / 2;
    for (const chip of column) { chip.y = Math.max(chip.y, free); free = chip.y + HEIGHT + GAP; }
    let limit = bottom - HEIGHT / 2;
    for (const chip of column.reverse()) { chip.y = Math.min(chip.y, limit); limit = chip.y - HEIGHT - GAP; }
  }
  return placed;
}

/** The cursor of one chart (history-lane-chart.js laneChart), hidden at first. show(t, marks): the line at time t and
 *  per mark { text, color (null: neutral), side, value (null: no ring, the chip at the bottom) } its ring and chip;
 *  hide(). */
export function cursorLayer(chart) {
  const layer = svg("g", { class: "cursor", visibility: "hidden" });
  chart.el.append(layer);
  return {
    hide() { layer.setAttribute("visibility", "hidden"); },
    show(t, marks) {
      const x = chart.x(t);
      const at = (mark) => (mark.value === null ? chart.bottom : chart.y(mark.value));
      const line = svg("line", { x1: x, x2: x, y1: chart.top, y2: chart.bottom });
      // Equal values: the ring of the direction below shows around the upper one, as the points' rim does.
      const rings = marks.filter((mark) => mark.value !== null).map((mark, i, drawn) => svg("circle", { cx: x, cy: at(mark),
        r: drawn.slice(i + 1).some((other) => other.value === mark.value && other.color !== mark.color) ? 7.5 : 5, stroke: mark.color }));
      const chips = placeChips(marks.map((mark) => ({ ...mark, y: at(mark) })), { ...chart, x }).map((chip) => {
        const label = svg("text", { x: chip.x + chip.w / 2, y: chip.y + 4, "text-anchor": "middle" });
        label.textContent = chip.text;
        const group = svg("g", { class: chip.color ? "chip" : "chip plain" });
        group.append(svg("rect", { x: chip.x, y: chip.y - chip.h / 2, width: chip.w, height: chip.h, rx: chip.h / 2,
          ...(chip.color ? { stroke: chip.color } : {}) }), label);
        return group;
      });
      layer.replaceChildren(line, ...rings, ...chips);
      layer.setAttribute("visibility", "visible");
    },
  };
}

/** The record a key leads to from record `index` (null: no cursor yet) of `count`, or null for any other key. An arrow
 *  starts at the newest record. */
function recordOfKey(key, index, count) {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[key];
  if (key === "Home") return 0;
  if (key === "End" || (step && index === null)) return count - 1;
  return step ? Math.max(0, Math.min(count - 1, index + step)) : null;
}

/** Whether a touch drags sideways: a function of the pointer events since the finger went down, that says so from the
 *  first clear step to the side on. The stylesheet's touch-action leaves vertical drags to the page, but the browser
 *  still sends their first steps (Chromium), and a page that begins to scroll must not move the cursor. */
function sidewaysDrag() {
  let start = null;
  let dragging = false;
  return (e) => {
    if (e.type === "pointerdown") { start = e; dragging = false; }
    if (start && !dragging) {
      const [dx, dy] = [Math.abs(e.clientX - start.clientX), Math.abs(e.clientY - start.clientY)];
      dragging = dx >= 4 && dx > dy;
    }
    return dragging;
  };
}

/** Let `el` (around the charts, focusable) move the cursor over `count` records: indexAt(clientX) names the record under
 *  the pointer, onMove(index or null, byKey) draws it. A mouse shows the record it points at and takes the cursor with
 *  it when it leaves. A finger sets it with a tap and drags it sideways, and it stays. Arrows step, Home and End jump,
 *  Esc removes the cursor, and only without one it reaches the window. */
export function bindCursor(el, { count, indexAt, onMove }) {
  let index = null;
  const move = (to, byKey = false) => {
    if (to === index) return;
    index = to;
    onMove(index, byKey);
  };
  const sideways = sidewaysDrag();
  el.addEventListener("pointerdown", sideways);
  el.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch" || sideways(e)) move(indexAt(e.clientX)); });
  el.addEventListener("click", (e) => move(indexAt(e.clientX)));
  el.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") move(null); });
  el.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const away = e.key === "Escape" && index !== null;
    const to = recordOfKey(e.key, index, count);
    if (to === null && !away) return;
    e.preventDefault();
    e.stopPropagation();
    move(to, true);
  });
}
