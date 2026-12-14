# Changelog

## Unreleased

- **All values of a Thread link on the map** (#36): a label has a line each for the average, the last packet and the
  LQI, because some battery devices report an average that is far too good. Choose the lines in the View tab under
  "Values on the map". Details and the label's card always show all values, and map, card, neighbours and route now
  always agree. Device names step aside for the labels. **Fixed:** on a crowded map the label of one link could stand
  beside another link; grey labels without a place of their own are now left out. Frontend only.
- **Why a Thread value is missing** (#37): towards a border router the map shows the LQI with an i instead of "– dBm";
  the label's card and the route card give the reason, and "About these values" says for each type of device which
  values it can have. The route card notes where average and last packet are far apart, and an unavailable sleeping
  device shows its last values with the day they were read. Frontend only.
- **Last packet and the border router's direction in the Thread history** (#38): each record also keeps the RSSI of the
  last packet beside the average, as some battery devices report an average that is far too good. Towards a receiver
  whose table cannot be read, such as a border router outside Matter, the LQI it told the sender is recorded, so that
  direction is no longer empty. The "Direct link" tab draws the average as a line and the last packet as hollow points,
  its table lists all values, and a direction without values says why. Records written before stay readable and have no
  last packet. No radio traffic. Needs a restart of Home Assistant.
- **One cursor through both charts of "Direct link"** (#39): pointing at a chart marks the nearest record in all of them and
  shows its time and values beside the line. A tap holds the cursor on a phone, the arrow keys, Home, End and Esc
  work, and a screen reader reads the values. "direct link not used yet" is now "no readings yet", which is all the records
  say. Frontend only.
- **Direct link history names the right direction** (#40): the text under the charts and the table had the two
  directions the wrong way round (Zigbee and Thread, since 0.2.0); the legend and the colours were right. Frontend only.

## 0.3.1 – 2026-11-18

- **Online demo** at https://fabcoded.github.io/meshroute-topology-explorer/ shows the panel on an invented house, in
  the browser and without Home Assistant. It is updated with every release.
- **Debug mode explained** (#26): in the View tab the checkbox moved to the end of the "Communication paths" group and
  got an info button that says what debug mode shows; "Scan topology …" (ZHA) sits right under it while debug is on.
  Frontend only.

## 0.3.0 – 2026-11-16

- **Thread routes, part one** (#11): selecting a Thread device draws its route to the border router with the lowest
  path cost, there and back, with RSSI and LQI at each hop and the weakest hop marked. Details list the hops, the path
  cost and when each table was read, amber where a value may be older than 4 hours. Optional "Unused routes" in the
  View tab. Routes are not recorded in the history yet. No radio traffic. Needs a restart of Home Assistant.
- **Every Thread border router, with its own name** (#20): border routers Home Assistant's Thread integration knows
  are shown by their mDNS name, also those no device lists as a neighbour (drawn without lanes, Details say why).
  The status pill says "1 of 2 border routers" in amber when one is missing; Details mark the preferred border router.
  Devices with equal names now carry a distinguishing suffix. Frontend only.
- **Thread partitions** (#21): Details show the partition and leader router a device last reported, with a note that
  the read time is unknown. Where border routers advertise different partitions, the status pill says so in amber, with
  an explanation (a split network, or a border router that is off while its advertisement is still cached). Needs a
  restart of Home Assistant.
- **Tables beside Thread Details** (#25): a "Tables" button opens the neighbours and the route as full tables beside
  the drawer (a sheet on a phone), with explanations of the values. Closes with ×, Esc or the button again. In the
  drawer the neighbours card now comes before the route card. Frontend only.
- **History to gateway** (#24): the Details button is named "History to gateway", says in its tooltip which device it
  opens, and appears only where it means one connection. Frontend only.
- **Route card without the wide table** (#22): the hops of a Thread route are a list, so long device names wrap and
  no longer make Details scroll sideways. Frontend only.
- **Wider status menu** (#23): the menu above the status pill is wider, so its notes wrap far less, and it fits beside
  Home Assistant's sidebar. Frontend only.

## 0.2.1 – 2026-11-08

- **Fixed:** on Android with three-button navigation the status pill and the fit button sat under the navigation bar; the panel now keeps clear of the system insets Home Assistant reports, and the phone's history window too (#4). Frontend only.

## 0.2.0 – 2026-11-08

- **Breaking: requires Home Assistant 2026.10 or newer.** The options form uses `probatio`, which replaced `voluptuous` in Home Assistant's forms and websocket validation in 2026.10.
- **Faster first load:** the panel is served as one readable file, `frontend/dist/panel.js` (generated by Rollup from
  the sources, comments kept), instead of about 100 modules, so a browser needs one request for the panel after each
  update instead of about 100 (#16). The sources stay in the folder. Needs a restart of Home Assistant.
- **Fixed:** the history window's partner menu showed "Coordinator Coordinator"; the role beside a name is now left out when it equals the name, ignoring case and spaces (#5). Frontend only.
- **Fixed:** Thread-only and Zigbee-only setups (#15). The options form shows the Zigbee section (with "Allow scan and
  attribute reads in the panel", formerly "Allow radio actions", and the one-time scan) only when ZHA is set up, and
  keeps its stored values while it is hidden (ignored or disabled ZHA entries do not count). Without any network the
  panel names each set-up source's reason ("Zigbee cannot be shown: …", "Thread cannot be shown: …", including an
  integration that is set up but not running, with its state), and only with neither set up says "No Zigbee or Thread
  network: set up ZHA or Matter". A ZHA read error or a ZHA that is not running no longer hides a readable Thread
  network, nor the reverse: the entry of the network switch is greyed with its reason. The reception history keeps problems per network
  (`history/info` gains `problems`), records Thread every 4 hours on its own timer instead of at ZHA's period, and
  follows a changed ZHA period (240 min once ZHA is gone). The integration loads after Matter as well as ZHA. Needs a restart of Home Assistant.
- **Fixed:** the Thread status line called the snapshot time "read"; it now says "snapshot" and notes that the
  Thread tables in it can be many hours old, with an unreported read time (#13). Frontend only.
- **Path history:** select a device and click the "?" badge at another one to open the pair's window: Timeline (route bands and the weakest hop's rank over time), Route (Metro-Map or Mesh with a time slider, earlier routes as ghosts) and Direct link (both directions of one hop as LQI, Thread with RSSI below); Details' "Heard by · hears" rows get a 48 h sparkline. Thread pairs show their direct link and neighbours. Needs the reception history (administrators).
- **Route tab, stable structure:** Metro-Map and Mesh lay out the union of all devices on the pair's routes in the range once; the time slider only moves the highlight (current route solid, other devices faded, earlier routes as ghosts), so nothing appears or jumps while scrubbing. Frontend only.
- **History in one click:** a click on a reception value on the map opens a small "Direct link" card at it (both directions with value, rank and a 48 h line; buttons "Direct link history ⇄" and "Route history" open the pair window; the selection stays); Details gets a "History" button next to the device's name (partner: the coordinator, Thread the strongest border router; for those themselves the strongest neighbour) and "history ↗" on the path lines; the window's second name is a partner menu (coordinator, neighbours by reception, search) that keeps tab and range. The window's tab "Lane" is now "Direct link". The weakest hop is marked only on routes of at least 2 hops. Frontend only.
- **Options:** "Configure" on the integration (administrators) offers: show in the sidebar, a reception history, and,
  with ZHA set up, allow scan and attribute reads in the panel (off hides the scan control and the attribute read; a
  panel switch, not a lock). Saving reloads the integration, not Home Assistant.
- **Reception history:** records the neighbour-table values (Zigbee LQI; Thread LQI and RSSI), Zigbee routing entries and
  route records and parent links after each of ZHA's own topology scans (a listener on its events; a timer at ZHA's
  period where that is not possible) and Thread every 4 hours, from what ZHA and the Matter server already hold, never starting
  a scan, in the integration's own day files (kept 30 days, 1 to 90). The options show ZHA's scan period with a note
  how to change it in configuration.yaml (the integration never writes it). New administrator commands
  `history/series`, `history/records`, `history/info`, shown in the pair-history window (below). An optional, default-off "scan once 30 minutes after Home Assistant starts" asks ZHA for one topology scan
  when scan and attribute reads are allowed and the last record is older than ZHA's period. English translations only.
- **Status pill:** the status line at the bottom is now a pill floating at the bottom centre of the map: a round arrow
  button, the network's name over its data state ("29/29 router tables · unchanged since 15:50"), and a dot last (green:
  all tables read; amber: something missing or old; red: connection lost). It is the network menu; the menu also holds
  the full data state and a Settings link to Home Assistant's page of the integration (administrators only), repeated at
  the end of the View tab. The map gains the status row's height; on narrow maps only the short name and the dot show.
- **Values in the lane:** a lane's reception value is an upright number in a small pill that interrupts the lane, near the
  arrowhead (a quarter of the lane or 4 symbol diameters back, whichever is less; the middle on short lanes). The "RX:"
  prefix is gone; the legend explains the number once.

## 0.1.1 – Custom spread, direct delivery to neighbours

- **Custom spread:** a fourth node distance "Custom" with its own steps (25 % each, ×0.6 to ×8) in the View tab, a
  Spread button pair above the zoom buttons, keys `[` and `]`. The preset "Spread" is now labelled "Wide"; stored
  settings keep working.
- **Routing table view:** a router without a table entry for a destination in its own neighbour table delivers to it
  directly, as the Zigbee network layer does ("direct to a neighbour (no table entry needed)"). Return walks to the
  coordinator's neighbours no longer end in "?".
- **Drawing:** the selected device's lanes and values are drawn above other devices' symbols, so a device lying on a
  lane no longer hides it.
- **Names:** from medium density on, names are shortened only when longer than 28 characters.
- **Updates:** the panel's files are served under a hash of their content, so browsers load a new version without a
  forced reload.

## 0.1.0 – Zigbee map (ZHA), Thread preview

First public release.

- **Zigbee through ZHA:** a read-only map of the network from the tables ZHA holds. Who hears whom and how well,
  each reading ranked among what the receiving device reports; the paths the tables support, to the coordinator and
  back, along the routing table, or to all devices; line style states the evidence (read from a table, assumed,
  computed, heard only), the same in every view.
- **Data status first:** the status line says how many router tables were read and when; a device without data is
  marked unknown, never weak. Findings name the table entries they rest on.
- **Thread through Matter (preview):** neighbours and parents from the Matter server's cached topology, device
  pictures from the devices' Home Assistant entities.
- **Radio actions only on request:** a topology scan and a one-time read of a cluster's attribute values, both
  started by the user.
- Requirements: Home Assistant 2026.9 or newer with ZHA set up; the panel is for administrators. English only.
- Known limits: route records come from an internal zigpy interface and may report "not supported" after a Home
  Assistant update; no Zigbee2MQTT yet.
- Provenance: built from a written specification with AI assistance, commit by commit (see `docs/provenance.md`);
  a structure comparison against the force-graph and d3 packages, ha-zigbee-map 2.11.0 and Home Assistant's network
  map found no shared code above the threshold.
