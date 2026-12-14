// SPDX-License-Identifier: MIT
// What a Thread lane says (spec 3.2, 4.6, 7.1): the label in the lane (one line per value: average, last packet, link
// quality 0-3, as chosen in the View tab, #36; "Parent" where only the parent link implies the direction), the same
// values as one text for the cards, the text key of the reason for a missing strength (#37), the glyph of a direction
// without a reading, and the legend rows of what a Thread map draws; no views, no stages. Drawn by the shared
// renderer through the engine (engines/index.js). Pure. npm test
import { laneStyle } from "../../graph/links.js";
import { unknownGlyph } from "../unknown-reason.js";

/** A reading's quality for the layout's springs (spec 7.1): Thread link quality 1..3 as 1/3..1; null where it is no
 *  spring: link quality 0 or none (an RSSI alone gives no spring; the reception model, quality.js, is not wired
 *  yet). */
export function springQuality(r) {
  if (!r || r.measured === false || !(typeof r.lqi === "number" && r.lqi > 0)) return null;
  return Math.min(r.lqi, 3) / 3;
}

/** The map's settings for the values of a direction (#36, spec 11) with the value each shows. */
export const VALUE_KEYS = Object.freeze({ valueAvg: "rssi", valueLast: "last", valueLqi: "lqi" });

/** A signal strength as text with a true minus, without and with its unit; the spaces inside a value do not break. */
const bare = (v) => String(v).replace("-", "−");
export const dBmText = (v) => `${bare(v)}\u00a0dBm`;

/** The values of a direction (reception.js heard) as texts, one per value it has, in the fixed order average, last
 *  packet, link quality: [[key (VALUE_KEYS), text]]. strength: how a signal strength is written. */
function valueTexts(dir, strength) {
  const texts = { valueAvg: (v) => `avg\u00a0${strength(v)}`, valueLast: (v) => `last\u00a0${strength(v)}`,
    valueLqi: (v) => `LQI\u00a0${v}` };
  return Object.entries(VALUE_KEYS).filter(([, field]) => dir && typeof dir[field] === "number")
    .map(([key, field]) => [key, texts[key](dir[field])]);
}

/** The label of a direction on the map (#36): a line per value it has and the View tab shows (view: the settings of
 *  VALUE_KEYS), without a unit, which would widen every label; "" where no line is left: no label. The link quality
 *  carries an i where the strength is missing: the label's card gives the reason (#37). */
export function labelText(dir, view = {}) {
  return valueTexts(dir, bare).filter(([key]) => view[key] !== false)
    .map(([key, text]) => (key === "valueLqi" && dir.reason ? `${text}\u00a0ⓘ` : text)).join("\n");
}

/** All values of a direction as one text, whatever the map shows: "avg −75 dBm · last −74 dBm · LQI 3"; the unknown
 *  glyph without any. For the neighbours, the route and the card of a label, so they never differ. */
export function valueText(dir) {
  return valueTexts(dir, dBmText).map(([, text]) => text).join(" · ") || unknownGlyph(dir && dir.reason);
}

/** What a lane shows: its label, "Parent" where only the parent link implies the direction, the glyph where nothing is
 *  known. Texts: the panel's words. */
export function laneValue(dir, texts, view) {
  if (dir && dir.state === "implied") return texts.parent;
  return dir && dir.state === "measured" ? labelText(dir, view) : unknownGlyph(dir && dir.reason);
}

/** The text key of the sentence on why a direction has no signal strength (texts.js; {hearer}, {sender}), or null
 *  where it has one: by the reason in the data (reception.js), told apart by whether the sender was told a link
 *  quality. */
export function valueNote(dir) {
  return dir && dir.reason ? `missing.${dir.reason.code}${dir.source === "lqi out" ? ".lqi" : ""}` : null;
}

/** The values of the legend's sample label. */
const SAMPLE = Object.freeze({ rssi: -75, last: -74, lqi: 3 });

/** The link rows of the legend (spec 3.2): what a Thread map draws, parent links, measured neighbours, a selected
 *  device's route (hop, derived hop, weakest hop, unused alternative, the other links in grey), the glyphs a click
 *  shows, the label without a strength and the label with the lines the View tab shows; no stage notes. */
export function legendEntries(theme, view = {}) {
  const strong = laneStyle("solid", 1, theme, { weight: "strong" });
  return [
    { id: "parent", kind: "lane", style: strong },
    { id: "neighbour", kind: "lane", style: laneStyle("dashed", 1, theme, { weight: "thin" }) },
    { id: "route", kind: "lane", style: strong },
    { id: "route-derived", kind: "lane", style: laneStyle("dashdot", 1, theme, { weight: "strong" }) },
    { id: "route-weak", kind: "lane", style: { ...strong, width: strong.width + 1.5 } },
    { id: "unused", kind: "lane", style: laneStyle("dashdot-muted", 1, theme, { weight: "regular" }) },
    { id: "context", kind: "lane", style: laneStyle("solid", 1, theme, { weight: "thin", state: "unknown" }) },
    { id: "not-listed", kind: "glyph", text: "–", color: theme.muted },
    { id: "no-table-thread", kind: "glyph", text: "?", color: theme.muted },
    { id: "rx-told", kind: "rx", sample: labelText({ lqi: 3, reason: {} }, view) },
    { id: "rx-thread", kind: "rx", sample: labelText(SAMPLE, view) },
  ].filter((e) => e.kind !== "rx" || e.sample); // a label without a line is not drawn
}

/** Pairs and lanes of a Thread network with what each lane carries (spec 3.2, 4.6): there are no routes and no
 *  coordinator, so the only traffic the data names is a parent link, while both ends are available: the end device
 *  sends to its parent (toParent) and the parent delivers to it (fromParent). Returns { pairs: [{ a, b, ab, ba }],
 *  lanes: [{ pair, sender, hearer, dir, toParent, fromParent }] }, two lanes per pair (first b -> a, whose evidence is
 *  ab: a hears b; then a -> b). */
export function classifyLanes(network) {
  const devices = (network.devices || []).filter((d) => d && typeof d.id === "string");
  const known = new Set(devices.map((d) => d.id));
  const available = new Set(devices.filter((d) => d.available !== false).map((d) => d.id));
  const toParent = new Set();
  for (const d of devices) {
    if (d.role !== "end device" || !d.parent || !available.has(d.id) || !available.has(d.parent)) continue;
    toParent.add(`${d.id}>${d.parent}`);
  }
  const pairs = (Array.isArray(network.pairs) ? network.pairs : []).filter((p) => known.has(p.a) && known.has(p.b));
  const lanes = [];
  pairs.forEach((p, pair) => {
    for (const [sender, hearer, dir] of [[p.b, p.a, p.ab], [p.a, p.b, p.ba]]) {
      lanes.push({ pair, sender, hearer, dir, toParent: toParent.has(`${sender}>${hearer}`),
        fromParent: toParent.has(`${hearer}>${sender}`) });
    }
  });
  return { pairs, lanes };
}
