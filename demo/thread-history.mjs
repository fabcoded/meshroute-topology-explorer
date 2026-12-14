// SPDX-License-Identifier: MIT
// An invented reception history for a Thread network given as { topology, tables } (demo/demo-network.mjs demoThread,
// tests/thread-routes-fixture.mjs): the answer of history/records (spec 10.2) for the online demo and the dev page. The
// newest record holds the tables as they are, the earlier ones the same links with slightly other values; a device whose
// average and last packet lie far apart in the tables keeps jumping between the averages such devices report. No capture
// went into it. npm test
const HOUR = 3600;
/** An average after one, two or three real packets behind many counted as 0 dBm, each packet weighing an eighth. */
const WRONG_AVERAGE = [1 / 8, 15 / 64, 169 / 512];
/** Average and last packet this many dB apart are no chance: the average is wrong. */
const FAR_APART = 20;

const keyOf = (ext) => ext.toLowerCase().match(/../g).join(":");
const inRange = (rssi) => Math.max(-100, Math.min(-1, Math.round(rssi)));

/** Repeatable noise in [0, 1) from a text (FNV-1a). */
function unit(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return ((hash ^ (hash >>> 13)) >>> 0) % 1000 / 1000;
}

/** [lqi, average, last] of neighbour entry `n` at the record `back` steps before the newest. */
function earlier(n, name, back) {
  if (back === 0 || n.averageRssi === null) return [n.lqi, n.averageRssi, n.lastRssi];
  const last = inRange(n.lastRssi + 8 * (unit(`last ${name} ${back}`) - 0.5));
  const average = Math.abs(n.averageRssi - n.lastRssi) >= FAR_APART
    ? last * WRONG_AVERAGE[Math.floor(3 * unit(`average ${name} ${back}`))] : n.averageRssi + 3 * (unit(`average ${name} ${back}`) - 0.5);
  return [n.lqi, inRange(average), last];
}

/** What one node of the tables gives a record, as the recorder takes it: its neighbour entries, and the LQI a receiver
 *  without a table (a border router) told it. `old`: as before #38, the average alone. */
function rowsOf(node, readable, back, old) {
  const holder = keyOf(node.ext_address);
  const rows = node.neighbor_table.map((n) => [holder, keyOf(n.extAddress), ...earlier(n, `${holder} ${n.extAddress}`, back).slice(0, old ? 2 : 3)]);
  if (old) return rows;
  const told = node.route_table.filter((r) => r.linkEstablished && r.LQIOut > 0 && !readable.has(keyOf(r.extAddress)));
  return [...rows, ...told.map((r) => [keyOf(r.extAddress), holder, r.LQIOut])];
}

/** { k, records }: one record every 4 hours over `days` up to `now` (epoch seconds). Now and then a device's table is
 *  missing. Records up to `oldUntil` are as written before the last packet was recorded (#38). */
export function threadHistory({ tables }, { now, days = 8, oldUntil = 0 }) {
  const readable = new Set(tables.nodes.map((node) => keyOf(node.ext_address)));
  const keys = [];
  const index = (key) => { if (!keys.includes(key)) keys.push(key); return keys.indexOf(key); };
  const records = [];
  for (let back = (days * 24) / 4; back >= 0; back--) {
    const t = now - back * 4 * HOUR;
    const there = tables.nodes.filter((node) => back === 0 || unit(`table ${node.ext_address} ${back}`) > 0.05);
    const e = there.flatMap((node) => rowsOf(node, readable, back, t <= oldUntil)).map(([rx, tx, ...values]) => {
      while (values.at(-1) === null) values.pop();
      return [index(rx), index(tx), ...values];
    });
    records.push({ t, e });
  }
  return { k: keys, records };
}
