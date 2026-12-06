# MQTT bridges

These optional Python processes subscribe to `sousmarin_iot_equipe4/telemetrie`. They do not run inside the firmware; a cloud outage must not block the ROV's local control.

## Install and configure

From the repository root:

```sh
python -m pip install -r integration/requirements.txt
```

Set only the credentials for services you plan to use:

- `BLYNK_TOKEN`
- `THINGSPEAK_WRITE_KEY`

`bridge.conf` contains non-secret defaults. Keep credentials out of this file and out of Git.

## Run a bridge

Run these commands from `integration/`:

```sh
python blynk_bridge.py --verbose
python thingspeak_bridge.py --verbose
python archive_bridge.py --verbose
```

To inspect or publish an archived dive:

```sh
python replay_dive.py --dry-run
python replay_dive.py --interval 0.5 --loop
```

The local archive writes CSV and JSONL under `integration/logs/`; remote archive upload is not configured.

## Blynk mapping

| Datastream | Value |
|---|---|
| V0 | Sonar, cm |
| V1 | Attitude/heading summary: pitch, roll, yaw, optional compass heading |
| V2 | Depth, m |
| V3 | Pressure, bar |
| V4 | Temperature, °C |

V1 is never a GPS position. The supplied hardware has no GPS. A map widget, if used with a future genuine coordinate source, must use a separately configured virtual pin V5 or later; leave `geo_pin` blank for this hardware.

The bridge defaults to a five-second update interval. Its Blynk presence connection keeps the native device state online while running; set `presence = false` in `bridge.conf` to use HTTP-only updates.

## ThingSpeak mapping

| Field | Value |
|---|---|
| field1 | Sonar, cm |
| field2 | Depth, m |
| field3 | Pressure, bar |
| field4 | Temperature, °C |

The bridge respects the 15-second minimum interval. Optional `lat` and `long` location fields are disabled by default (`include_location = false`); only enable them when valid GPS coordinates are supplied.

## Telemetry handling

- `null` remains unavailable and is not replaced with zero;
- non-finite input is rejected;
- `geo` is decoded as attitude/heading and is never inferred to be a location;
- CSV stores the decoded fields, while JSONL preserves the received payload for replay.
