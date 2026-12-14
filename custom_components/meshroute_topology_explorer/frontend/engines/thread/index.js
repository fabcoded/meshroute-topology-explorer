// SPDX-License-Identifier: MIT
// The Thread viewer engine (engines/index.js): what a Thread network read through Matter means (spec 3.2, 4.6). The
// object gathers the engine's modules (from-matter.js and model.js, lanes.js, scene.js, status.js, findings.js,
// details.js, texts.js); every hook has a caller in the shell, and both engines offer the same hooks.
// Pure except details(), which fills the Details tab. npm test
import { buildThreadNetwork } from "./model.js";
import { VALUE_KEYS, laneValue, legendEntries, springQuality, valueNote, valueText } from "./lanes.js";
import { unknownGlyph } from "../unknown-reason.js";
import { renderThreadDetails } from "./details.js";
import { findingText } from "./findings.js";
import { statusLine } from "./status.js";
import * as threadScene from "./scene.js";
import { TEXTS } from "./texts.js";
import { entryText, gatewayPartner, historyless } from "./history.js";

/** The kinds Thread raises (spec 4.6), in the Findings tab's order. */
const THREAD_FINDING_KINDS = Object.freeze(["offline", "parent offline", "parent unknown"]);

/** Thread's own settings keys (spec 11): unusedRoutes, the View option that adds the routes a router holds but does
 *  not use now (default off, owner 2026-11-08), and the lines of a label on the map (lanes.js VALUE_KEYS, default on,
 *  #36). A stored Zigbee key under a Thread id is kept by the shell, never read and never written. */
const VALUE_NAMES = Object.freeze(Object.keys(VALUE_KEYS));
const SETTINGS = Object.freeze({ keys: Object.freeze(["unusedRoutes", ...VALUE_NAMES]),
  defaults: Object.freeze({ unusedRoutes: false, ...Object.fromEntries(VALUE_NAMES.map((key) => [key, true])) }),
  sanitize: (src, out) => Object.assign(out, { unusedRoutes: src.unusedRoutes === true },
    Object.fromEntries(VALUE_NAMES.map((key) => [key, src[key] !== false]))) });

/** The View tab's group "Values on the map" (#36): a checkbox per line of a label. */
const valueGroup = (keys, note) => Object.freeze({ id: "values", legend: "view.thread_values", note,
  controls: Object.freeze(keys.map((key) => Object.freeze({ kind: "checkbox", key, id: key.toLowerCase(),
    label: `view.thread_${key}`, hint: `view.thread_${key}_hint` }))) });

/** The View tab's Thread groups: with the Matter cache's tables the routes group with its one option; without them
 *  one line saying why there are no routes (ui/view-tab.js renders a group without a legend as its note), and no
 *  checkbox for the last packet, which only those tables hold (hidden, not greyed: spec 4.6). */
const ROUTE_OPTIONS = Object.freeze([Object.freeze({ id: "paths", legend: "view.thread_routes", note: "view.thread_routes_note", debugInfo: "view.thread_debug_info",
  controls: Object.freeze([Object.freeze({ kind: "checkbox", key: "unusedRoutes", id: "unused-routes",
    label: "view.thread_unused", hint: "view.thread_unused_hint" })]) }), valueGroup(VALUE_NAMES, "view.thread_values_note")]);
const NO_ROUTE_OPTIONS = Object.freeze([Object.freeze({ id: "paths", legend: null, note: "view.thread_paths_note", debugInfo: "view.thread_debug_info",
  controls: Object.freeze([]) }), valueGroup(VALUE_NAMES.filter((key) => key !== "valueLast"), "view.thread_values_note_no_last")]);

export const thread = Object.freeze({
  key: "thread",
  /** Network from the answer of `matter/network_topology` and the registries (model.js, from-matter.js); null without a node. */
  build: (payload, options = {}) => buildThreadNetwork(payload, options),
  /** The label of a direction on the map: a line per value the settings show (#36), "Parent" for a parent link, else a
   *  glyph; never a number on the Zigbee LQI scale. */
  laneValue,
  /** All values of a direction as one text, and the text key of the sentence on a missing strength or null (#37), for
   *  the card of a label. */
  valueText, valueNote,
  /** "–" where the hearer's neighbour table was read and does not list the sender, "?" where there is none. */
  unknownGlyph,
  /** A reading's quality 0..1 for the layout's springs (link quality / 3), or null: RSSI alone is no spring. */
  springQuality,
  /** The link rows of the legend: parent links, measured neighbours, the glyphs, the labels; no stages. */
  legend: legendEntries,
  /** The status line (spec 3.2, 6): links measured both ways, the snapshot time; no right part,
   *  no banner; level as in Zigbee. */
  status: (network, extras = {}) => statusLine(network, extras),
  /** Its finding kinds in the order the Findings tab groups them (offline, parent offline, parent unknown;
   *  model.js threadFindings), and the words of a finding: { title, lines }. */
  findings: Object.freeze({ kinds: THREAD_FINDING_KINDS, text: findingText }),
  /** What a user may type to find a device by its network address (Devices search): the RLOC16 as "0x1c00 7168", or
   *  none; the extended address is the device's key and searched anyway. */
  addresses: (device) => (typeof device.rloc16 === "number"
    ? [`0x${device.rloc16.toString(16).padStart(4, "0")} ${device.rloc16}`] : []),
  /** The grey line's connection of a device in the Devices list: an end device "via" its parent, else null. */
  connection: (network, device) => {
    if (device.role !== "end device" || !device.parent) return null;
    const parent = network.devices.find((x) => x.id === device.parent);
    return parent ? { kind: "via", label: parent.label } : null;
  },
  /** Fill the Details tab: one stack of cards, no sub-tabs (no signature or clusters); the route card first. */
  details: renderThreadDetails,
  /** The View tab's Thread groups: none of the Zigbee path groups (hidden, not greyed;
   *  colour by reception waits for the Thread reception model); the routes group with "unused routes", or one line
   *  saying why there are no routes; the values on the map. */
  options: (network) => (network && network.routing ? ROUTE_OPTIONS : NO_ROUTE_OPTIONS),
  /** What its map draws (graph/renderer.js): parent links and measured neighbours; a click shows the device's route
   *  to the default border router with every other lane in grey, else its own lanes (scene.js). anchors: the leader and the border routers, always labelled; fit "contain":
   *  the whole network in the window at the active density. */
  scene: Object.freeze({ lanes: threadScene.lanes, classify: threadScene.classify, viewKey: threadScene.viewKey,
    overview: threadScene.overview, focus: threadScene.focus, classes: threadScene.CLASSES,
    anchors: threadScene.anchors, labelRank: threadScene.labelRank, fit: threadScene.FIT }),
  /** The path history window: no routing table, so no walked route; link quality 0 to 3, RSSI under it in the pill. */
  history: Object.freeze({ walks: false, lqiMax: 3, entryText, keepsNoTable: () => false,
    /** The role of the partner menu's first entries (a border router joins the mesh to the home network). */
    anchorRole: "border router",
    /** A border router only Home Assistant's Thread integration lists (#20) has no reading the history records: never
     *  the History button's partner, no pair badge on the map. */
    historyless,
    /** The History button's partner (#24): the border router of a complete route, else the only border router. */
    gateway: gatewayPartner }),
  /** Its own words (texts.js), merged into the panel's table by ui/i18n.js. */
  texts: TEXTS,
  /** Its own settings keys: unusedRoutes, valueAvg, valueLast, valueLqi. */
  settings: SETTINGS,
});
