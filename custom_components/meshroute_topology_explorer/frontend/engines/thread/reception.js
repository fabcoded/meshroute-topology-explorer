// SPDX-License-Identifier: MIT
// What one Thread device hears of another (spec 3.2 "Values of a direction", 4.3; issues #36, #37): the one answer
// for every place that shows a value, the map's labels, the card of a label, the neighbours and the route. Each
// answer carries where its values come from and, where the signal strength is missing, why, taken from the data:
// never from a device's name. The tables are those of routes.js readTables. Pure, no DOM. npm test
//
// A neighbour entry (Matter ThreadNetworkDiagnostics NeighborTableStruct) holds two strengths: averageRssi, a moving
// average over received packets, and lastRssi, the last packet. OpenThread computes the entry's LQI from the average
// (link_quality.cpp, 76b2998). Some battery devices report an average far too good, and so their LQI; both values
// are shown, neither replaces the other (owner 2026-12-14).
import { threadLqi, threadRssi } from "./from-matter.js";

/** From this difference on (dB) average and last packet are "far apart" (#37): healthy devices differ by 0 to 1 dB,
 *  those with a wrong average by 35 to 81 dB (seven devices, 2026-12-14). Own choice in between. */
export const FAR_APART_DB = 20;

/** The values of a neighbour table entry: { rssi (the average), last, lqi }, null where it holds no valid one. */
export const entryValues = (n) => ({ rssi: threadRssi(n.averageRssi), last: threadRssi(n.lastRssi), lqi: threadLqi(n.lqi) });

/** Whether device `id` is offline: Home Assistant's availability (snapshot) or the Matter client's (tables). */
export function offline(tables, id) {
  return tables.holders.get(id)?.available === false || tables.devices.get(id)?.available === false;
}

/** How the hearer's neighbour table lists the sender: its values, or null where it does not or where there is no table.
 *  The snapshot answers for a hearer whose table thread_tables does not hold: it passes on the average only. */
function listed(tables, sender, hearer) {
  const table = tables.holders.get(hearer)?.neighbours;
  if (table) return table.get(sender) || null;
  const r = tables.snapshot.get(`${hearer}|${sender}`);
  if (!r) return null;
  return r.measured ? { rssi: r.rssi, last: null, lqi: r.lqi } : { rssi: null, last: null, lqi: null, dead: r.strength === "none" };
}

/** The link quality (1 to 3) the hearer told the sender, from the sender's linked route entry ("LQI out"), however old
 *  that table is; null where it is absent or 0 (not known yet). */
export function toldLqi(tables, sender, hearer) {
  const e = tables.holders.get(sender)?.routes?.get(hearer);
  return e && e.linked ? threadLqi(e.lqiOut) || null : null;
}

/** Why the hearer's table gives nothing about a sender it does not list (codes of spec 4.3). */
function whyNotListed(tables, hearer) {
  const d = tables.devices.get(hearer);
  if (tables.holders.get(hearer)?.neighbours || d?.tableRead) return "not_listed";
  if (!d || d.matter !== false) return "table_missing";
  // A Thread node the Matter server cannot place may still be a Matter device (of another controller).
  return d.role === "border router" ? "not_matter" : "not_identified";
}

/** What `hearer` hears of `sender`: { rssi (the average, dBm), last (the last packet, dBm), lqi (0 to 3), source, reason },
 *  each value null where it is missing. source "neighbours": the hearer's neighbour table; "lqi out": the link
 *  quality it told the sender, where its table says nothing of the sender; null: nothing known. reason { code }: why
 *  the signal strength is missing, null where there is one. Link quality 0 without a strength is no value. */
export function heard(tables, sender, hearer) {
  const none = { rssi: null, last: null, lqi: null, source: null };
  if (offline(tables, hearer)) return { ...none, reason: { code: "unavailable" } };
  const entry = listed(tables, sender, hearer);
  if (entry) {
    const { rssi, last, lqi } = entry;
    const strength = rssi !== null || last !== null;
    if (!strength && !lqi) return { ...none, reason: { code: entry.dead ? "no_link" : "lqi0" } };
    return { rssi, last, lqi, source: "neighbours", reason: strength ? null : { code: "no_rssi" } };
  }
  const lqi = offline(tables, sender) ? null : toldLqi(tables, sender, hearer); // an offline sender's table is stale
  return { ...none, lqi, source: lqi === null ? null : "lqi out", reason: { code: whyNotListed(tables, hearer) } };
}

/** Whether average and last packet of a direction are far apart (FAR_APART_DB). */
export const farApart = (dir) => Boolean(dir) && typeof dir.rssi === "number" && typeof dir.last === "number"
  && Math.abs(dir.rssi - dir.last) >= FAR_APART_DB;
