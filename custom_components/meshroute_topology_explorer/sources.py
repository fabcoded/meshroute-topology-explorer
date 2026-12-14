# SPDX-License-Identifier: MIT
"""What ZHA and the Matter server already hold: neighbour-table values per network, for the reception history.

Read only, never a scan: the data comes from two Home Assistant websocket commands that the panel reads as well, called
in-process through the registry Home Assistant keeps (hass.data["websocket_api"][command] = (handler, schema)):
`zha/devices` (ZHA's cached tables) and `matter/network_topology` with `refresh` forced to False (the Matter server's
cached snapshot; refresh true would read every node over the radio). Nothing else is ever called (ALLOWED). The only
fragile part is that registry layout and the handler calling convention; every mismatch raises SourceError, which the
recorder logs and the info command reports, never an exception into Home Assistant. Plan: docs/spec.md section 10.2.
Zigbee also takes the routing tables of the same answer and zigpy's route records (zigpy_routes.read_routes: in
memory, no await, no radio, so safe on a timer). Thread takes its values also from the Thread tables of Home Assistant's
Matter client (thread_tables.read_tables: the same, #38), as the topology has one RSSI per direction and nothing of what
a border router hears. Field mapping follows the panel (frontend/engines/zigbee/from-zha.js, thread/from-matter.js).
"""

from __future__ import annotations

import asyncio
import re
from typing import Any, NamedTuple

from homeassistant.core import HomeAssistant

from .history import Entries, Reading, Snapshot
from .thread_tables import REASON_INTERNALS_CHANGED, read_tables
from .thread_tables import NotSupported as TablesNotSupported
from .zigpy_routes import NotSupported, read_routes

# Exactly these two read commands, with exactly these parameters (SCAN_COMMAND is handled by request_update alone).
ALLOWED: dict[str, dict[str, Any]] = {"zha/devices": {}, "matter/network_topology": {"refresh": False}}
# The one command that causes radio traffic: ZHA's own topology scan, asked for once after a start if the owner chose so.
SCAN_COMMAND = "zha/topology/update"
CALL_TIMEOUT = 30  # seconds; the handlers answer from memory, a slow answer is a broken one
_EUI64 = re.compile(r"^[0-9a-f]{2}(?::[0-9a-f]{2}){7}$")
# dBm that count as a value, as in the panel (spec 3.2): 127 is "no value", and 0 a packet without a measured strength.
_RSSI_RANGE = (-128, -1)
_PENDING_KEY = "meshroute_topology_explorer_pending_reads"


class SourceError(Exception):
    """A source cannot be read now; the text is for the log and the info command."""


class _Connection:
    """The few members the handler decorators use (require_admin, async_response, async_handle_failed_command)."""

    def __init__(self, future: asyncio.Future) -> None:
        self.user = type("User", (), {"is_admin": True})()
        self._future = future

    def send_result(self, msg_id: int, result: Any = None) -> None:
        if not self._future.done():
            self._future.set_result(result)

    def send_error(self, msg_id: int, code: str, message: str, *args: Any, **kwargs: Any) -> None:
        if not self._future.done():
            self._future.set_exception(SourceError(f"{code}: {message}"))

    def async_handle_exception(self, msg: Any, err: Exception) -> None:
        if not self._future.done():
            self._future.set_exception(SourceError(f"{type(err).__name__}"))


async def call_command(hass: HomeAssistant, command: str) -> Any:
    """Run one allowed command through Home Assistant's registry and return its result; raises SourceError."""
    if command not in ALLOWED:
        raise SourceError(f"{command} is not an allowed command")
    registry = hass.data.get("websocket_api")
    entry = registry.get(command) if isinstance(registry, dict) else None
    if entry is None:
        raise SourceError(f"{command} is not registered")
    if not (isinstance(entry, tuple) and len(entry) == 2 and callable(entry[0])):
        raise SourceError("the websocket registry has another layout")
    pending = hass.data.setdefault(_PENDING_KEY, set())
    if command in pending:
        raise SourceError(f"{command}: the previous read has not answered yet")
    future: asyncio.Future = asyncio.get_running_loop().create_future()
    pending.add(command)
    # Done (answer or error) frees the command and marks an error as retrieved; a handler that never answers keeps
    # it pending, so that slow reads do not pile up (the next interval skips with a problem text).
    future.add_done_callback(lambda f: (pending.discard(command), f.cancelled() or f.exception()))
    try:
        # async_response handlers return at once and answer through the connection later.
        entry[0](hass, _Connection(future), {"id": 1, "type": command, **ALLOWED[command]})
        return await asyncio.wait_for(asyncio.shield(future), CALL_TIMEOUT)  # shield: a timeout must not cancel it
    except TimeoutError:
        raise SourceError(f"{command} did not answer within {CALL_TIMEOUT} s") from None
    except SourceError:
        raise
    except Exception as err:  # noqa: BLE001 - another integration's handler: never raise into Home Assistant
        raise SourceError(f"{command} failed: {type(err).__name__}") from None


def request_update(hass: HomeAssistant) -> None:
    """Ask ZHA to scan, through its registered `zha/topology/update` handler (never the topology's own scan method).
    ZHA answers that command only when the scan is over, so nothing is awaited: the handler's task runs on its own and
    the scan's events reach the normal recording path. Raises SourceError when the handler is not there."""
    registry = hass.data.get("websocket_api")
    entry = registry.get(SCAN_COMMAND) if isinstance(registry, dict) else None
    if not (isinstance(entry, tuple) and len(entry) == 2 and callable(entry[0])):
        raise SourceError(f"{SCAN_COMMAND} is not registered or the websocket registry has another layout")
    future: asyncio.Future = asyncio.get_running_loop().create_future()
    future.add_done_callback(lambda f: f.cancelled() or f.exception())
    try:
        entry[0](hass, _Connection(future), {"id": 1, "type": SCAN_COMMAND})
    except Exception as err:  # noqa: BLE001 - another integration's handler: never raise into Home Assistant
        raise SourceError(f"{SCAN_COMMAND} failed: {type(err).__name__}") from None


def _ieee(value: Any) -> str | None:
    """Lower-case colon form of an EUI-64, or None (all-zero and all-ones are not devices)."""
    if not isinstance(value, str):
        return None
    text = value.strip().lower()
    if not _EUI64.match(text) or text in ("00:00:00:00:00:00:00:00", "ff:ff:ff:ff:ff:ff:ff:ff"):
        return None
    return text


def _nwk(value: Any) -> str | None:
    """A network address as "0xABCD" text (ZHA gives text, a number is formatted the same way), or None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and 0 <= value <= 0xFFFF:
        return f"0x{value:04X}"
    if isinstance(value, str) and re.fullmatch(r"0[xX][0-9a-fA-F]{1,4}", value.strip()):
        return f"0x{int(value.strip(), 16):04X}"
    return None


def parse_zha(devices: Any) -> Snapshot:
    """Neighbour entries, routing entries and parent links of zha/devices.

    Neighbours: (device whose table it is, listed neighbour) -> its LQI. Routes: (holder, destination, next hop,
    ZHA's route status); an address that exactly one device holds becomes that device's IEEE, else it stays "0xABCD".
    Tables of unavailable devices are skipped (stale: ZHA keeps the last table of a device that left). A neighbour
    listed twice in one table keeps the higher LQI; an entry without a readable LQI is left out (unknown, not 0).
    """
    if not isinstance(devices, list):
        raise SourceError("zha/devices did not return a list")
    owner: dict[str, str | None] = {}
    for device in devices:
        nwk = _nwk(device.get("nwk")) if isinstance(device, dict) else None
        if nwk:
            owner[nwk] = None if nwk in owner else _ieee(device.get("ieee"))
    entries: Entries = {}
    routes: set[tuple[str, str, str, str]] = set()
    parents: set[tuple[str, str]] = set()
    for device in devices:
        holder = _ieee(device.get("ieee")) if isinstance(device, dict) else None
        if not holder or device.get("available") is False:
            continue
        for n in device.get("neighbors") if isinstance(device.get("neighbors"), list) else []:
            sender = _ieee(n.get("ieee")) if isinstance(n, dict) else None
            lqi = n.get("lqi") if sender else None
            if isinstance(lqi, str) and lqi.strip().isdigit():
                lqi = int(lqi)
            if sender is None or sender == holder or isinstance(lqi, bool) or not isinstance(lqi, int) or lqi < 0:
                continue
            # Parent links are those of end devices (spec 4.5): the holder lists an end device as its "Child", seen
            # from the holder's side. A router's own join parent ("Parent") is not one.
            if n.get("relationship") == "Child" and n.get("device_type") == "EndDevice":
                parents.add((sender, holder))
            old = entries.get((holder, sender))
            if old is None or lqi > old.lqi:
                entries[(holder, sender)] = Reading(lqi)
        for r in device.get("routes") if isinstance(device.get("routes"), list) else []:
            dest, hop = (_nwk(r.get(k)) for k in ("dest_nwk", "next_hop")) if isinstance(r, dict) else (None, None)
            status = r.get("route_status") if isinstance(r, dict) else None
            if dest and hop and isinstance(status, str):
                routes.add((holder, owner.get(dest) or dest, owner.get(hop) or hop, status))
    return Snapshot(entries, tuple(sorted(routes)), (), tuple(sorted(parents)))


def parse_relays(answer: dict[str, Any]) -> tuple[tuple[str, tuple[str, ...]], ...]:
    """zigpy_routes.read_routes' answer as (device, relays) pairs: a relay is the IEEE of the device holding that network
    address, else the address text. A device whose record lists no relay is kept (a direct route is a finding)."""
    out = []
    for d in answer.get("devices") or []:
        device = _ieee(d.get("ieee")) if isinstance(d, dict) else None
        if device and isinstance(d.get("relays"), list):
            hops = [_ieee(r.get("ieee")) or _nwk(r.get("nwk")) for r in d["relays"] if isinstance(r, dict)]
            if None not in hops and len(hops) == len(d["relays"]):
                out.append((device, tuple(hops)))
    return tuple(sorted(out))


def _reading(lqi: Any, rssi: Any, last: Any = None) -> Reading | None:
    """A Thread reading of the values that count (LQI 0 to 3, RSSI in _RSSI_RANGE), or None: LQI 0 without a valid RSSI
    is an entry without samples, not a low reading (from-matter.js reading)."""
    def within(value: Any, low: int, high: int) -> int | None:
        return value if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high else None

    out = Reading(within(lqi, 0, 3), within(rssi, *_RSSI_RANGE), within(last, *_RSSI_RANGE))
    return out if out.lqi or out.rssi is not None or out.last is not None else None


def _topology_reading(direction: Any) -> Reading | None:
    """The reading of one direction object of the topology; strength "unknown" is no value."""
    if not isinstance(direction, dict) or direction.get("strength") == "unknown":
        return None
    return _reading(direction.get("lqi"), direction.get("rssi"))


def _seconds(value: Any) -> float | None:
    """A snapshot time as epoch seconds (milliseconds or seconds, like the panel's isoTime), or None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not value > 0:
        return None
    return value / 1000 if value >= 1e12 else float(value)


def _ext(value: Any) -> str | None:
    """The device key of an extended address (16 hex digits in any case, with or without 0x and separators), or None."""
    raw = str(value or "").strip().lower().removeprefix("0x").replace(":", "").replace("-", "")
    return _ieee(":".join(raw[i:i + 2] for i in range(0, 16, 2))) if len(raw) == 16 else None


class _Node(NamedTuple):
    """A Thread node of the topology: its device key, its Matter node id (None for a border router outside Matter)."""

    key: str
    node_id: Any
    available: bool


def _thread_nodes(nodes: list[dict[str, Any]]) -> tuple[str, dict[str, _Node]]:
    """(extended PAN id of the largest Thread network, its nodes by topology id). Mirrors the panel (from-matter.js):
    nodes without a PAN id stay, a duplicate node is ignored (first wins); the key is the EUI-64, else `thread:<id>`."""
    pans: dict[str, int] = {}
    for n in nodes:
        pan = n.get("ext_pan_id")
        if isinstance(pan, str) and pan.strip():
            pans[pan.strip().lower()] = pans.get(pan.strip().lower(), 0) + 1
    pan = sorted(pans.items(), key=lambda p: (-p[1], p[0]))[0][0] if pans else ""
    found: dict[str, _Node] = {}
    for n in nodes:
        node_pan = str(n.get("ext_pan_id") or "").strip().lower()
        if n.get("id") is None or str(n["id"]) in found or (pan and node_pan and node_pan != pan):
            continue
        key = _ext(n.get("ext_address")) or f"thread:{n['id']}"
        if all(key != known.key for known in found.values()):
            found[str(n["id"])] = _Node(key, n.get("node_id"), n.get("available") is not False)
    return pan, found


def _topology_entries(connections: Any, nodes: dict[str, _Node]) -> Entries:
    """The topology's readings per direction; a connection's source_to_target is "source hears target". A second
    connection of a pair is ignored (first wins), an unavailable node's side is stale."""
    entries: Entries = {}
    seen: set[frozenset[str]] = set()
    for c in connections or []:
        if not isinstance(c, dict) or c.get("network") != "thread":
            continue
        a, b = nodes.get(str(c.get("source"))), nodes.get(str(c.get("target")))
        if not a or not b or a.key == b.key or frozenset((a.key, b.key)) in seen:
            continue
        seen.add(frozenset((a.key, b.key)))
        for receiver, sender, direction in ((a, b, "source_to_target"), (b, a, "target_to_source")):
            reading = _topology_reading(c.get(direction)) if receiver.available else None
            if reading is not None:
                entries[(receiver.key, sender.key)] = reading
    return entries


def _table_entries(tables: list[dict[str, Any]],
                   nodes: dict[str, _Node]) -> tuple[dict[tuple[str, str], Reading | None], Entries]:
    """(heard, told) from the Thread tables of available nodes (spec 10.2). heard: each neighbour table's own entries,
    None for one without a valid value. told: the LQI a receiver without a readable neighbour table told the sender,
    from the sender's route entry (LQIOut). Fields are read by name: one the Matter client no longer has raises
    KeyError, which collect reports, instead of looking like a missing value."""
    holders = {n.node_id: n.key for n in nodes.values() if n.available and n.node_id is not None}
    available = {n.key: n.available for n in nodes.values()}
    heard: dict[tuple[str, str], Reading | None] = {}
    told: Entries = {}
    readable: set[str] = set()
    for node in tables:
        holder = holders.get(node["node_id"])
        if holder is None:
            continue
        if node["neighbor_table"] is not None:
            readable.add(holder)
        for row in node["neighbor_table"] or []:
            sender = _ext(row["extAddress"])
            if sender in available and sender != holder:
                heard[(holder, sender)] = _reading(row["lqi"], row["averageRssi"], row["lastRssi"])
        for row in node["route_table"] or []:
            receiver, linked, lqi_out = _ext(row["extAddress"]), row["linkEstablished"] is True, row["LQIOut"]
            if available.get(receiver) and receiver != holder and linked and lqi_out in (1, 2, 3):
                told[(receiver, holder)] = Reading(lqi_out)
    return heard, {pair: reading for pair, reading in told.items() if pair[0] not in readable}


def parse_thread(topology: Any, tables: list[dict[str, Any]] | None = None) -> tuple[str, Snapshot, float | None] | None:
    """(network id, snapshot, its collected_at) of the largest Thread network in matter/network_topology, or None without
    a Thread node. collected_at is when the Matter server answered the request, not when it read the tables (spec 3.2).

    Nodes that are Wi-Fi access points do not count. Network id as the panel builds it: `thread-` plus the extended PAN
    id without separators. With `tables` (thread_tables.read_tables) each direction takes the receiver's table entry,
    else the topology's reading, else the LQI the receiver told the sender (_table_entries).
    """
    if not isinstance(topology, dict):
        raise SourceError("matter/network_topology did not return an object")
    thread = [n for n in topology.get("nodes") or [] if isinstance(n, dict)
              and n.get("network_type") == "thread" and n.get("kind") != "wifi_ap"]
    if not thread:
        return None
    pan, nodes = _thread_nodes(thread)
    heard, told = _table_entries(tables or [], nodes)
    merged = {**told, **_topology_entries(topology.get("connections"), nodes), **heard}
    entries = {pair: reading for pair, reading in merged.items() if reading is not None}
    return ("thread-" + (re.sub(r"[^A-Za-z0-9]", "", pan)[:32] or "unknown"), Snapshot(entries),
            _seconds(topology.get("collected_at")))


def set_up_entries(hass: HomeAssistant, domain: str) -> list[Any]:
    """The integration's config entries that count as set up: neither ignored nor disabled, a loaded one first. The
    first one names the network (ZHA's entry id), as the panel's countedEntries does (adapters/ws.js, #15)."""
    loaded = hass.config_entries.async_loaded_entries(domain)  # never ignored or disabled ones (Home Assistant)
    entries = hass.config_entries.async_entries(domain, include_ignore=False, include_disabled=False)
    return [*loaded, *(e for e in entries if e not in loaded)]


class Collected(NamedTuple):
    """networks by id, problems as text per source ("zha", "thread": the panel's source keys, so one network's problem
    never shows in the other's history, #15), and the time of each snapshot the source dates itself (Thread)."""

    networks: dict[str, Snapshot]
    problems: dict[str, list[str]]
    times: dict[str, float | None]


def _thread_snapshot(hass: HomeAssistant, topology: Any) -> tuple[tuple[str, Snapshot, float | None] | None, str | None]:
    """(parse_thread's result with the Thread tables, None), or the topology's alone with what went wrong. A Matter
    client that is not there (starting, stopped) is no problem of the record; changed internals are (as with ZHA's
    listener, recorder.py): the last packets would be missing from then on."""
    try:
        return parse_thread(topology, read_tables(hass)), None
    except SourceError:
        raise
    except TablesNotSupported as err:
        problem = str(err) if err.reason == REASON_INTERNALS_CHANGED else None
    except Exception as err:  # noqa: BLE001 - Matter internals: never raise into Home Assistant
        problem = type(err).__name__
    return parse_thread(topology), problem and f"thread tables, no last packets: {problem}"


async def collect(hass: HomeAssistant, zigbee: bool = True, thread: bool = True) -> Collected:
    """Snapshots of the loaded sources asked for. A source that is not loaded is skipped silently; one that fails adds
    a problem text and does not stop the other."""
    out = Collected({}, {"zha": [], "thread": []}, {})
    components = getattr(getattr(hass, "config", None), "components", None) or ()
    if zigbee and "zha" in components:
        try:
            zha = set_up_entries(hass, "zha")
            if zha:
                snapshot = parse_zha(await call_command(hass, "zha/devices"))
                try:
                    snapshot = snapshot._replace(relays=parse_relays(read_routes(hass)))
                except NotSupported as err:  # no route records: the rest of the record stays valid
                    out.problems["zha"].append(f"zigpy route records: {err}")
                except Exception as err:  # noqa: BLE001 - zigpy internals: never raise into Home Assistant
                    out.problems["zha"].append(f"zigpy route records: {type(err).__name__}")
                out.networks[zha[0].entry_id] = snapshot
        except SourceError as err:
            out.problems["zha"].append(f"zha: {err}")
    if thread and "matter" in components:
        try:
            found, problem = _thread_snapshot(hass, await call_command(hass, "matter/network_topology"))
            if problem:
                out.problems["thread"].append(problem)
            if found:
                out.networks[found[0]] = found[1]
                out.times[found[0]] = found[2]
        except SourceError as err:
            out.problems["thread"].append(f"matter: {err}")
    return out
