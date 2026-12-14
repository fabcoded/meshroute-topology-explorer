// SPDX-License-Identifier: MIT
// What the path history needs of Thread (spec 5.8, 9.5, board M36): the window's text for a lane value (average, last
// packet and link quality, one line each, as on the map), which devices have no history, and the History button's partner (#24). Pure. npm test

/** Pill text of a lane value [lqi, rssi, last] as the records hold it, always every value whatever the map's switches
 *  say: "avg −75" over "last −77" over "LQI 3"; a value the record lacks has no line, without any it is "?". */
export function entryText(entry) {
  const [lqi, rssi, last] = entry || [null, null, null];
  return [["avg", rssi], ["last", last], ["LQI", lqi]].filter(([, value]) => value !== null)
    .map(([name, value]) => `${name} ${String(value).replace("-", "−")}`).join("\n") || "?";
}

/** Why what `device` hears can be in no record beyond the LQI it told others: "unread" where it is available, no
 *  Matter device (a border router outside Matter, a node the Matter server cannot place) and no neighbour table of it
 *  came with the snapshot, else null. A Matter device whose table merely lists nobody can be read (review of #38). */
export const noTable = (device) => (device.available && device.matter === false && device.tableRead === false ? "unread" : null);

/** A border router only Home Assistant's Thread integration lists (#20) has no reading the history records. */
export const historyless = (device) => device.inTopology === false;

/** The partner of the "History to gateway" button of device `id` (#24, owner 2026-11-15): the border router of its
 *  route where the way there is complete (routes.js defaultRoute, the one the route card names); without such a route
 *  the map's only border router (also counting one only Home Assistant lists); else none, as the button must mean
 *  one connection. None for a border router itself, and never a partner without a history. */
export function gatewayPartner(network, id) {
  const self = network.devices.find((d) => d.id === id);
  if (!self || self.role === "border router") return null;
  const route = network.routing ? network.routing.defaultRoute(id) : null;
  const all = network.devices.filter((d) => d.role === "border router");
  const partner = route && route.there.complete ? all.find((d) => d.id === route.to)
    : all.length === 1 ? all[0] : null;
  return partner && !historyless(partner) ? partner.id : null;
}
