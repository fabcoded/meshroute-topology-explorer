# SPDX-License-Identifier: MIT
"""Recording follows ZHA's topology scans: listener attach/remove, debounce, the 10-minute floor, the fallback timer
and its period, the Thread timer (4 h, independent of ZHA), Thread only, problems per source, the info fields (stubbed
Home Assistant and zigpy).
python3 -m unittest discover -s tests"""

import asyncio
import json
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import ha_stubs

FIXTURES = Path(__file__).parent / "fixtures"


class FakeTask:
    """An asyncio task as far as the integration looks at it: done() and done callbacks."""

    def __init__(self, done=False):
        self._done, self.callbacks = done, []

    def done(self):
        return self._done

    def add_done_callback(self, fn):
        self.callbacks.append(fn)

    def remove_done_callback(self, fn):
        self.callbacks.remove(fn)

    def finish(self):
        self._done = True
        for fn in list(self.callbacks):
            fn(self)


class FakeTopology:
    """zigpy's Topology as far as the integration uses it: listeners, events, and the scan task."""

    def __init__(self, task=None):
        self.listeners = []
        self._scan_task = task

    def add_listener(self, listener):
        self.listeners.append(listener)
        return len(self.listeners)

    def remove_listener(self, listener):
        self.listeners.remove(listener)

    def scan(self):
        raise AssertionError("the integration must never call the topology's scan itself")

    def fire(self, name="neighbors_updated"):
        for listener in list(self.listeners):
            getattr(listener, name)("aa:bb:cc:dd:00:00:00:01", [])


class FollowTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict(sys.modules)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.rec = ha_stubs.install()
        root = str(Path(__file__).resolve().parent.parent)
        sys.path.insert(0, root)
        self.addCleanup(sys.path.remove, root)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.hass = ha_stubs.FakeHass(components={"zha", "matter"}, config_dir=self.tmp.name)
        self.hass.zha_entries = [mock.Mock(entry_id="zha-entry")]
        self.comp = ha_stubs.load()
        self.recorder = ha_stubs.load(".recorder")
        self.topology = FakeTopology()
        self.app = types.SimpleNamespace(config={"topology_scan_period": 360, "topology_scan_enabled": True},
                                         topology=self.topology)
        self.patch(ha_stubs.load(".zha_scan"), "_application", return_value=self.app)
        self.patch(ha_stubs.load(".sources"), "read_routes", return_value={"radio": "x", "devices": []})
        self.patch(ha_stubs.load(".sources"), "read_tables", return_value=[])
        zha = json.loads((FIXTURES / "zha-sample.json").read_text())["responses"]["zha/devices"]
        matter = json.loads((FIXTURES / "matter-sample.json").read_text())["responses"]["matter/network_topology"]
        self.hass.data["websocket_api"] = {"zha/devices": (self.handler(zha), None),
                                           "matter/network_topology": (self.handler(matter), None)}
        self.opts = ha_stubs.load(".options").get_options({})

    def patch(self, target, name, **kw):
        p = mock.patch.object(target, name, **kw)
        p.start()
        self.addCleanup(p.stop)

    @staticmethod
    def handler(answer):
        def handle(hass, connection, msg):
            asyncio.get_running_loop().call_soon(connection.send_result, msg["id"], answer)
        return handle

    def start(self, **options):
        # keep_days far out: the fixtures are dated early 2026 and expiry runs with every record
        self.recording = self.recorder.Recording(self.hass, {**self.opts, "keep_days": 100000, **options})
        stop = self.recording.start()
        self.clock = [1000.0]
        self.history().clock = lambda: self.clock[0]
        self.rec.started[-1](self.hass)  # Home Assistant has started
        return [stop]

    def pending(self):
        return [t for t in self.rec.later if not t.cancelled and t.delay != 30]

    def history(self):
        return self.recorder.get_history(self.hass)

    def networks_on_disk(self):
        folder = self.history().files.folder
        return sorted({p.name.split(".")[0] for p in folder.iterdir()}) if folder.exists() else []

    def quiet(self):
        """Let the newest quiet timer fire (a fired timer is gone)."""
        timer = self.pending()[-1]
        timer.cancelled = True
        ha_stubs.run(timer.action())

    def test_events_mode_attaches_one_listener_and_removes_it_on_stop(self):
        stops = self.start()
        self.assertEqual(len(self.topology.listeners), 1)
        self.assertEqual(self.history().follow_mode, "events")
        self.assertIsNone(self.history().follow_note)
        self.assertEqual(len(self.rec.signals), 1)  # the ZHA reload hook
        for stop in stops:
            stop()
        self.assertEqual(self.topology.listeners, [])
        self.assertEqual((self.rec.signals, self.recording.topology), ([], None))  # nothing of ZHA is kept alive

    def test_unload_before_start_cancels_the_start_hook(self):
        recording = self.recorder.Recording(self.hass, self.opts)
        recording.start()()
        self.assertEqual(self.topology.listeners, [])

    def test_events_are_debounced_and_stop_cancels_the_pending_record(self):
        stops = self.start()
        for name in ("neighbors_updated", "routes_updated", "neighbors_updated"):
            self.topology.fire(name)
        self.assertEqual([t.delay for t in self.pending()], [60])  # each event replaced the timer: one is left
        self.assertEqual(self.networks_on_disk(), [])  # nothing recorded while events keep coming
        for stop in stops:
            stop()
        self.assertEqual(self.pending(), [])

    def test_a_topology_without_a_scan_task_uses_the_longer_quiet_and_says_unknown(self):
        del self.topology._scan_task
        self.start()
        self.topology.fire()
        self.assertEqual([t.delay for t in self.pending()], [300])
        self.assertEqual(ha_stubs.run(self.recorder.async_info(self.hass))["scan_state"], "unknown")

    def test_a_running_scan_is_never_read_and_its_end_dates_the_record(self):
        task = FakeTask()
        self.topology._scan_task = task
        self.start()
        self.topology.fire()
        self.quiet()  # quiet for 60 s, but the scan task has not ended
        self.assertEqual(self.networks_on_disk(), [])
        self.assertEqual(len(task.callbacks), 1)
        self.topology.fire()
        self.quiet()  # more events and another quiet period: still one callback on the task
        self.assertEqual(len(task.callbacks), 1)
        with mock.patch.object(self.recorder.time, "time", return_value=1_800_000_000.0):
            task.finish()  # the scan ends: the quiet period starts again
        self.assertEqual(self.networks_on_disk(), [])
        self.quiet()
        self.assertIn("zha-entry", self.networks_on_disk())
        times = self.history().files.series("zha-entry", "aa:bb:cc:dd:00:00:00:01", "aa:bb:cc:dd:00:00:00:08", 0)
        self.assertEqual(self.history().last_time["zha-entry"], 1_800_000_000.0)  # the scan's end, not the read
        self.assertIsInstance(times, list)

    def test_a_scan_started_during_the_read_drops_the_zigbee_result(self):
        self.start()
        task = FakeTask(done=True)
        self.topology._scan_task = task

        def handle(hass, connection, msg):
            task._done = False  # a scan begins while zha/devices is being answered
            asyncio.get_running_loop().call_soon(connection.send_result, msg["id"], [])

        self.hass.data["websocket_api"]["zha/devices"] = (handle, None)
        self.topology.fire()
        self.quiet()
        self.assertNotIn("zha-entry", self.networks_on_disk())

    def test_the_floor_postpones_instead_of_dropping(self):
        self.start()
        self.topology.fire()
        self.quiet()
        self.assertIn("zha-entry", self.networks_on_disk())
        self.assertEqual(self.history().files.info()["records"], 1)
        self.clock[0] += 100  # a manual scan 100 s later
        self.topology.fire()
        self.quiet()
        self.assertEqual(self.history().files.info()["records"], 1)
        self.assertEqual(round(self.pending()[-1].delay), 500)  # last + 600 s
        self.clock[0] += 500
        self.history().last_time["zha-entry"] -= 1  # (the fixture's tables are unchanged: only the date matters)
        self.quiet()
        self.assertEqual(self.history().files.info()["records"], 2)  # recorded, as a time-only line

    def test_a_scan_that_never_ends_gives_up_after_two_periods(self):
        task = FakeTask()
        self.topology._scan_task = task
        self.start()
        self.topology.fire()
        self.clock[0] += 2 * 360 * 60 + 1
        self.quiet()
        self.assertIn("did not end in time", self.history().problems["zha"])
        self.assertIsNone(self.history().problems["thread"])
        self.assertEqual(self.networks_on_disk(), [])
        self.topology.fire()  # still listening
        self.assertEqual(len(self.pending()), 1)

    def test_a_zha_reload_moves_the_listener_to_the_new_topology(self):
        self.start()
        old, new = self.topology, FakeTopology()
        self.app.topology = new
        self.rec.signals[0]("updated", types.SimpleNamespace(domain="zha"))
        self.assertEqual((old.listeners, len(new.listeners)), ([], 1))
        self.rec.signals[0]("updated", types.SimpleNamespace(domain="other"))
        third = FakeTopology()
        self.app.topology = third  # also noticed by the next tick
        ha_stubs.run(self.rec.intervals[0][1]())
        self.assertEqual((new.listeners, len(third.listeners)), ([], 1))

    def test_zha_loading_after_the_start_upgrades_timer_to_events(self):
        gone = ha_stubs.load(".zigpy_routes").NotSupported("no_gateway", "ZHA has no running gateway")
        with mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone):
            self.start()
            self.assertEqual(self.history().follow_mode, "timer")
        self.rec.signals[0]("updated", types.SimpleNamespace(domain="zha"))
        self.assertEqual(self.history().follow_mode, "events")
        self.assertEqual(len(self.topology.listeners), 1)

    def test_no_zigbee_read_at_start_in_events_mode_and_thread_is_dated_by_the_server(self):
        self.start()
        self.assertEqual(self.rec.later[0].delay, 30)
        ha_stubs.run(self.rec.later[0].action())
        self.assertEqual(self.networks_on_disk(), ["thread-aabbccddeeff0001"])
        self.assertEqual(self.history().last_time["thread-aabbccddeeff0001"], 1767268800.0)
        self.clock[0] += 5000
        ha_stubs.run(self.thread_timer()[1]())  # the same snapshot again: not newer, not written
        self.assertEqual(self.history().files.info()["records"], 1)

    def thread_timer(self):
        """The Thread timer: the interval whose action is Recording._tick_thread."""
        return next(i for i in self.rec.intervals if i[1].__name__ == "_tick_thread")

    def zigbee_timers(self):
        """The Zigbee timers that were not cancelled."""
        return [i for i in self.rec.intervals if i[1].__name__ == "_tick" and i not in self.rec.cancelled_intervals]

    def test_15_thread_timer_runs_every_4_hours_whatever_zha_period_and_does_not_read_zha(self):
        calls = []
        zha = self.hass.data["websocket_api"]["zha/devices"]
        self.hass.data["websocket_api"]["zha/devices"] = (lambda *a: calls.append(a), zha[1])
        self.start()  # ZHA scans every 360 min
        self.assertEqual(self.thread_timer()[0].total_seconds(), 4 * 3600)
        self.assertEqual([t[0].total_seconds() for t in self.zigbee_timers()], [360 * 60])
        ha_stubs.run(self.thread_timer()[1]())
        self.assertEqual(calls, [])
        self.assertEqual(self.networks_on_disk(), ["thread-aabbccddeeff0001"])

    def test_15_thread_only_records_thread_without_a_zha_call_or_warning(self):
        self.hass.config.components, self.hass.zha_entries = {"matter"}, []
        calls = []
        self.hass.data["websocket_api"]["zha/devices"] = (lambda *a: calls.append(a), None)
        gone = ha_stubs.load(".zigpy_routes").NotSupported("zha_not_loaded", "ZHA is not loaded")
        with mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone), \
                self.assertNoLogs(self.recorder._LOGGER, "WARNING"):
            self.start()
            ha_stubs.run(self.rec.later[0].action())  # the first read, 30 s after the start
            ha_stubs.run(self.zigbee_timers()[0][1]())  # the Zigbee timer finds no ZHA: nothing to read
            info = ha_stubs.run(self.recorder.async_info(self.hass))
        self.assertEqual(self.networks_on_disk(), ["thread-aabbccddeeff0001"])
        self.assertEqual(calls, [])
        self.assertEqual((info["problems"], info["last_error"]), ({"zha": None, "thread": None}, None))

    def test_15_the_zigbee_timer_follows_zha_when_it_comes_up_with_another_period(self):
        gone = ha_stubs.load(".zigpy_routes").NotSupported("no_gateway", "ZHA has no running gateway")
        with mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone):
            self.start()
        self.assertEqual([t[0].total_seconds() for t in self.zigbee_timers()], [240 * 60])  # ZHA's default
        self.app.config["topology_scan_period"] = 60
        self.rec.signals[0]("updated", types.SimpleNamespace(domain="zha"))  # ZHA comes up, scanning hourly
        self.assertEqual([t[0].total_seconds() for t in self.zigbee_timers()], [60 * 60])
        self.rec.signals[0]("updated", types.SimpleNamespace(domain="zha"))  # reloaded, same period: same timer
        self.assertEqual(len(self.zigbee_timers()), 1)
        self.assertEqual(self.thread_timer()[0].total_seconds(), 4 * 3600)  # Thread is not ZHA's
        self.recording.stop()
        self.assertEqual(self.zigbee_timers(), [])

    def test_15_zha_gone_sets_the_zigbee_timer_back_to_the_default_period(self):
        self.start()  # ZHA scans every 360 min
        self.assertEqual([t[0].total_seconds() for t in self.zigbee_timers()], [360 * 60])
        gone = ha_stubs.load(".zigpy_routes").NotSupported("zha_not_loaded", "ZHA is not loaded")
        with mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone):
            self.rec.signals[0]("unloaded", types.SimpleNamespace(domain="zha"))
        self.assertEqual([t[0].total_seconds() for t in self.zigbee_timers()], [240 * 60])  # spec 10.2
        self.app.config["topology_scan_enabled"] = False  # ZHA running, its scan off: its period still counts
        self.rec.signals[0]("updated", types.SimpleNamespace(domain="zha"))
        self.assertEqual([t[0].total_seconds() for t in self.zigbee_timers()], [360 * 60])

    def test_15_an_unload_during_the_first_read_leaves_no_timer_and_no_listener(self):
        """rev15: the first read awaits Thread; a stop() meanwhile must not let the Zigbee tick re-attach or restart."""
        collect = self.recorder.collect

        async def stop_during_thread_read(hass, zigbee, thread):
            if thread:
                self.recording.stop()
            return await collect(hass, zigbee, thread)

        self.app.topology = object()  # timer mode: the first read would also read Zigbee
        self.start()
        self.app.topology = self.topology  # ZHA has a listener-capable topology again by the time the tick runs
        with mock.patch.object(self.recorder, "collect", side_effect=stop_during_thread_read):
            ha_stubs.run(self.rec.later[0].action())
        self.assertEqual(self.zigbee_timers(), [])
        self.assertEqual(self.topology.listeners, [])
        self.assertNotIn("zha-entry", self.networks_on_disk())  # no Zigbee record after the unload

    def test_15_problems_are_kept_per_source(self):
        self.hass.data["websocket_api"]["matter/network_topology"] = (mock.Mock(side_effect=KeyError), None)
        self.start()
        with self.assertLogs(self.recorder._LOGGER, "WARNING") as logs:
            ha_stubs.run(self.rec.later[0].action())
        self.assertEqual([r.args[0] for r in logs.records], ["thread"])  # the source, not the log format
        self.topology.fire()
        self.quiet()  # a Zigbee-only record: it must not clear Thread's problem
        info = ha_stubs.run(self.recorder.async_info(self.hass))
        self.assertIn("zha-entry", self.networks_on_disk())
        self.assertIsNone(info["problems"]["zha"])
        self.assertIn("matter", info["problems"]["thread"])
        self.assertEqual(info["last_error"], info["problems"]["thread"])  # the joined field stays for older readers

    def test_timer_fallback_when_the_listener_cannot_be_attached(self):
        self.app.topology = object()  # internals changed
        self.start()
        self.assertEqual(self.history().follow_mode, "timer")
        info = ha_stubs.run(self.recorder.async_info(self.hass))
        self.assertIn("recording on a timer", info["problems"]["zha"])
        self.assertIsNone(info["problems"]["thread"])
        self.assertEqual(self.rec.intervals[0][0].total_seconds(), 360 * 60)
        ha_stubs.run(self.rec.intervals[0][1]())  # the Zigbee timer records Zigbee, dated with the read
        self.assertEqual(self.networks_on_disk(), ["zha-entry"])

    def test_the_fallback_timer_does_not_read_zigbee_during_a_scan(self):
        self.topology._scan_task = FakeTask()
        self.app.config["topology_scan_enabled"] = False  # ZHA says off, yet a task runs: still guarded
        self.start()
        self.assertEqual(self.history().follow_mode, "timer")
        ha_stubs.run(self.rec.intervals[0][1]())
        self.assertEqual(self.networks_on_disk(), [])

    def test_timer_when_zha_scans_are_off_or_zha_is_not_running(self):
        self.app.config["topology_scan_enabled"] = False
        self.start()
        self.assertEqual((self.history().follow_mode, self.history().follow_note), ("timer", None))
        self.assertEqual(self.topology.listeners, [])
        self.rec.intervals.clear()
        gone = ha_stubs.load(".zigpy_routes").NotSupported("zha_not_loaded", "ZHA is not loaded")
        with mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone):
            self.start()
        self.assertEqual(self.rec.intervals[0][0].total_seconds(), 240 * 60)  # ZHA's default

    def test_recording_off_only_prunes_and_attaches_nothing(self):
        self.start(record=False)
        self.assertEqual(self.topology.listeners, [])
        self.assertEqual([i[0].total_seconds() for i in self.rec.intervals], [6 * 3600])
        self.assertIsNone(self.history().follow_mode)

    # -- the optional one-time scan ----------------------------------------------------------------------------

    def forced(self):
        return [t for t in self.rec.later if t.delay == 1800 and not t.cancelled]

    def with_scan_handler(self):
        calls = []
        self.hass.data["websocket_api"]["zha/topology/update"] = (lambda h, c, m: calls.append(m), None)
        return calls

    def run_forced(self, **options):
        stops = self.start(scan_after_start=True, **options)
        timer = self.forced()[0]
        timer.cancelled = True  # a fired timer is gone
        ha_stubs.run(timer.action())
        return stops

    def test_the_scan_is_off_by_default_and_not_scheduled(self):
        self.with_scan_handler()
        self.start()
        self.assertEqual(self.forced(), [])

    def test_the_one_time_scan_asks_zha_through_its_command_handler(self):
        calls = self.with_scan_handler()
        self.run_forced()
        self.assertEqual([c["type"] for c in calls], ["zha/topology/update"])
        self.assertEqual(calls[0].keys(), {"id", "type"})  # no parameters
        info = ha_stubs.run(self.recorder.async_info(self.hass))
        self.assertIsNotNone(info["last_forced_scan"])
        self.assertIsNone(info["forced_scan_note"])

    def test_once_per_run_even_after_a_skip_and_across_reloads(self):
        calls = self.with_scan_handler()
        stops = self.run_forced()
        stops[0]()
        self.start(scan_after_start=True)  # the entry was reloaded
        self.assertEqual(self.forced(), [])
        self.assertEqual(len(calls), 1)
        self.hass.data.pop("meshroute_topology_explorer_forced_scan_done")
        calls.clear()
        self.run_forced(radio_actions=False)  # skipped ...
        self.start(scan_after_start=True)
        self.assertEqual(self.forced(), [])  # ... still counts as the one attempt

    def test_unload_before_the_time_cancels_the_scan(self):
        calls = self.with_scan_handler()
        stops = self.start(scan_after_start=True)
        timer = self.forced()[0]
        stops[0]()
        self.assertTrue(timer.cancelled)
        self.assertEqual(calls, [])
        self.assertNotIn("meshroute_topology_explorer_forced_scan_done", self.hass.data)  # not used up

    def skipped(self, expected, prepare=None, **options):
        calls = self.with_scan_handler()
        if prepare:
            prepare()
        self.run_forced(**options)
        self.assertEqual(calls, [])
        self.assertIn(expected, ha_stubs.run(self.recorder.async_info(self.hass))["forced_scan_note"])

    def test_skip_when_scan_and_attribute_reads_are_off(self):
        self.skipped("scan and attribute reads are off", radio_actions=False)

    def test_skip_when_zha_is_not_running(self):
        gone = ha_stubs.load(".zigpy_routes").NotSupported("no_gateway", "x")
        patch = mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone)
        self.skipped("ZHA is not running", prepare=patch.start)
        patch.stop()

    def test_skip_when_a_scan_is_running_or_unknown(self):
        self.skipped("scan state is running", prepare=lambda: setattr(self.topology, "_scan_task", FakeTask()))

    def test_skip_when_the_scan_state_cannot_be_seen(self):
        self.skipped("scan state is unknown", prepare=lambda: delattr(self.topology, "_scan_task"))

    def test_skip_when_the_last_zigbee_record_is_younger_than_zha_period(self):
        snapshot = ha_stubs.load(".history").Snapshot({("a", "b"): (1, None, None)})

        def record():
            self.history().files.append("zha-entry", time.time() - 600, snapshot)  # 10 min old, period 360 min

        self.skipped("10 min old", prepare=record)

    def test_an_old_zigbee_record_does_not_stop_the_scan(self):
        calls = self.with_scan_handler()
        snapshot = ha_stubs.load(".history").Snapshot({("a", "b"): (1, None, None)})
        self.history().files.append("zha-entry", time.time() - 361 * 60, snapshot)
        self.run_forced()
        self.assertEqual(len(calls), 1)

    def test_a_missing_handler_is_reported_not_raised(self):
        self.run_forced()
        self.assertIn("failed", ha_stubs.run(self.recorder.async_info(self.hass))["forced_scan_note"])

    def test_info_reports_zha_state(self):
        self.start(record=True, keep_days=14)
        info = ha_stubs.run(self.recorder.async_info(self.hass))
        self.assertEqual((info["zha_scan_period"], info["zha_scan_enabled"], info["follow_mode"], info["scan_state"]),
                         (360, True, "events", "idle"))
        self.assertEqual((info["record"], info["keep_days"]), (True, 14))
        # ZHA gone
        gone = ha_stubs.load(".zigpy_routes").NotSupported("no_gateway", "x")
        with mock.patch.object(ha_stubs.load(".zha_scan"), "_application", side_effect=gone):
            info = ha_stubs.run(self.recorder.async_info(self.hass))
        self.assertIsNone(info["zha_scan_period"])
        self.assertNotIn("pending_zha_period", info)

    def test_timer_logs_an_exception_once_per_change(self):
        self.start()
        action = self.thread_timer()[1]
        with mock.patch.object(self.recorder, "collect", side_effect=RuntimeError("boom")), \
                self.assertLogs(self.recorder._LOGGER, "ERROR") as logs:
            ha_stubs.run(action())
            ha_stubs.run(action())
        self.assertEqual(len(logs.records), 1)
        self.assertIn("RuntimeError: boom", self.history().problems["thread"])
        self.assertIsNone(self.history().problems["zha"])


if __name__ == "__main__":
    unittest.main()
