// SPDX-License-Identifier: MIT
// Reception history, network independent (spec 10.2, 5.8): decodes the answer of `meshroute_topology_explorer/history/records`
// into snapshots in time order, and cuts the value series of one lane out of them (both networks: LQI, and for Thread
// the average and the last packet's RSSI where the record has them; Thread has no walk, so these series are all a Thread
// pair gets). Pure functions. npm test
//
// Times are epoch seconds, as the records give them.

/** The ranges of the pair window, in seconds. */
export const RANGES = Object.freeze({ "48h": 48 * 3600, "7d": 7 * 86400, "30d": 30 * 86400, "90d": 90 * 86400 });
/** Half width of a lane window centred on a record ("from a pill click"), and the length of "the last 48 h". */
export const LANE_HALF_WINDOW = 48 * 3600;

const number = (v) => (Number.isFinite(v) ? v : null);
const NO_TABLE = Object.freeze({ e: [], r: [], l: [], p: [] });

/** Snapshots in time order from `{ k, records }`: [{ t, table, index, empty }]. `table` = { e: [[receiver, sender,
 *  lqi, rssi, last]] (each a number or null; last: the last packet's RSSI, #38), r: [[holder, destination, next hop, status]], l: [[device, [relays]]], p: [[child, parent]] } with keys resolved; a
 *  time-only record shares the previous snapshot's table object (same identity = unchanged, so caches can key on it).
 *  A `{k}` line among the records extends the key table (the file form). A row naming an unknown key is dropped; a
 *  time-only record before any full one has an empty table (`empty: true`). */
export function decodeRecords(response) {
  const keys = Array.isArray(response && response.k) ? [...response.k] : [];
  const list = Array.isArray(response && response.records) ? response.records : [];
  const snapshots = [];
  let table = NO_TABLE;
  let empty = true;
  const key = (i) => (Number.isInteger(i) && i >= 0 && i < keys.length ? keys[i] : null);
  for (const rec of list) {
    if (!rec || typeof rec !== "object") continue;
    if (Array.isArray(rec.k)) { keys.push(...rec.k); continue; }
    if (!Number.isFinite(rec.t)) continue;
    if (Array.isArray(rec.e)) {
      const e = [];
      for (const x of rec.e) {
        const [rx, tx] = [key(x[0]), key(x[1])];
        if (rx !== null && tx !== null) e.push([rx, tx, number(x[2]), number(x[3]), number(x[4])]);
      }
      const r = [];
      for (const x of Array.isArray(rec.r) ? rec.r : []) {
        const [h, d, n] = [key(x[0]), key(x[1]), key(x[2])];
        if (h !== null && d !== null && n !== null) r.push([h, d, n, String(x[3])]);
      }
      const l = [];
      for (const x of Array.isArray(rec.l) ? rec.l : []) {
        const relays = (Array.isArray(x[1]) ? x[1] : []).map(key);
        if (key(x[0]) !== null && !relays.includes(null)) l.push([key(x[0]), relays]);
      }
      const pr = [];
      for (const x of Array.isArray(rec.p) ? rec.p : []) if (key(x[0]) !== null && key(x[1]) !== null) pr.push([key(x[0]), key(x[1])]);
      table = { e, r, l, p: pr };
      empty = false;
    }
    snapshots.push({ t: rec.t, table, index: 0, empty });
  }
  if (snapshots.some((s, i) => i && s.t < snapshots[i - 1].t)) snapshots.sort((x, y) => x.t - y.t); // stable
  snapshots.forEach((s, i) => { s.index = i; });
  return snapshots;
}

const byPair = new WeakMap(); // table -> Map "receiver|sender" -> [lqi, rssi, last]

/** The value the receiver's table holds for the sender in a table: [lqi, rssi, last] or null. Indexed once per table. */
export function entryOf(table, receiver, sender) {
  let m = byPair.get(table);
  if (!m) {
    m = new Map();
    for (const [rx, tx, ...values] of table.e) m.set(`${rx}|${tx}`, values);
    byPair.set(table, m);
  }
  return m.get(`${receiver}|${sender}`) || null;
}

const GAP = Object.freeze([null, null, null]);

/** Points of one direction, one per record: [t, lqi, rssi, last], all three null for a record without the entry (a gap). */
function points(snapshots, receiver, sender) {
  return snapshots.map((s) => [s.t, ...((!s.empty && entryOf(s.table, receiver, sender)) || GAP)]);
}

/** Both directions of one lane over a window of the snapshots (`snapshots` as decodeRecords gives them):
 *  { a, b, from, to, aHearsB, bHearsA, firstSeen, context }. `aHearsB` is a's own table value for b (a is the
 *  receiver), `bHearsA` the reverse, each one point [t, lqi, rssi, last] per record in the window (null where the record
 *  lacks the value). Window: { center } = centred +-48 h (pill click; `half` overrides the half width) or
 *  { last } = the last 48 h before the newest record (lane row; a number of seconds overrides), or { from, to }.
 *  `firstSeen` = { aHearsB, bHearsA }: the time of the first record in all of `snapshots` that has the entry (null if
 *  none): when the lane first appears. `context` is passed through: the route and hop the lane was opened from (see
 *  hopContext in zigbee/history.js), null from a lane row. */
export function laneSeries(snapshots, a, b, window = { last: true }, context = null) {
  const end = snapshots.length ? snapshots[snapshots.length - 1].t : 0;
  let from; let to;
  if (Number.isFinite(window.center)) { const h = window.half ?? LANE_HALF_WINDOW; from = window.center - h; to = window.center + h; }
  else if (Number.isFinite(window.from)) { from = window.from; to = window.to ?? end; }
  else { to = end; from = end - (Number.isFinite(window.last) ? window.last : LANE_HALF_WINDOW); }
  const inside = snapshots.filter((s) => s.t >= from && s.t <= to);
  const first = (rx, tx) => { const s = snapshots.find((x) => !x.empty && entryOf(x.table, rx, tx)); return s ? s.t : null; };
  return { a, b, from, to, aHearsB: points(inside, a, b), bHearsA: points(inside, b, a),
    firstSeen: { aHearsB: first(a, b), bHearsA: first(b, a) }, context };
}
