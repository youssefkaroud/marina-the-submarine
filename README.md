# Sous-marin IoT — ESP32 ROV

Integrated four-module ROV demonstration project. This repository is organized to let a supervisor build the firmware, open the Wokwi model, run the local 3D simulation, and optionally connect the MQTT bridges.

## Project contents

```text
firmware/      ESP32 firmware, Wokwi diagram/custom chip, and XML/XSD interface contract
simulation/    Local 3D interface and its bundled runtime libraries
integration/   Optional Blynk, ThingSpeak, archive, and replay bridges
platformio.ini ESP32 Dev Module build configuration
```

The integrated source tree is the run target: all modules are brought together by the firmware and shared telemetry contract. Module branches are for contribution and review; they are not separate runnable products.

## Contributors

- [Youssef Karoud](https://github.com/youssefkaroud) — M1, bridge integration, and Wokwi skeleton
- [Hazem Ben Ali](https://github.com/Hazembn) — M2
- [Mouadh Chebbi](https://github.com/MouadhChebbi) — M3
- [Mohamed Aziz Bejawi](https://github.com/aziz23-11) — M4

See [`CONTRIBUTORS.md`](CONTRIBUTORS.md) for team-confirmed roles and profile links, and [`CONTRIBUTING.md`](CONTRIBUTING.md) for the branch map and contribution workflow.

## Hardware modules

| Module | Function | Main interface |
|---|---|---|
| M1 | Sonar, servos, buzzer, status LED, and control | ESP32 GPIO |
| M2 | Attitude and magnetic heading | MPU6050 and QMC5883L over I²C |
| M3 | Pressure and depth | Pressure converter / ADS1115 model over I²C |
| M4 | Water temperature | NTC divider on ESP32 ADC1 |

Shared I²C: SDA GPIO 21, SCL GPIO 22. The HC-SR04 ECHO line requires the documented voltage divider. Check the wiring and component ratings before connecting physical hardware.

## 1. Build the firmware

Install Python and PlatformIO, then run from the repository root:

```sh
python -m pip install platformio
python -m platformio run
```

To upload to a connected board:

```sh
python -m platformio run --target upload
python -m platformio device monitor --baud 115200
```

The supplied firmware defaults to Wokwi's `Wokwi-GUEST` Wi-Fi network. For hardware, configure the local Wi-Fi values in `firmware/sketch.ino`; do not commit private credentials. The public MQTT broker in the sample configuration is for demonstration only—do not use it for confidential data.

## 2. Open the Wokwi project

The project diagram and custom chip are under `firmware/`. Follow [`firmware/WOKWI_IMPORT.md`](firmware/WOKWI_IMPORT.md) to create and import the custom chip through Wokwi's editor.

## 3. Run the local 3D simulation

From the `simulation/` directory:

```sh
python -m http.server 8903
```

Open <http://localhost:8903>. The local server is needed for the JavaScript modules. The browser simulation connects to the configured MQTT-over-WebSocket broker and can also display archived/replayed data.

## 4. Optional MQTT bridges

Install the Python dependency:

```sh
python -m pip install -r integration/requirements.txt
```

Set service credentials in the shell environment—never in `bridge.conf` or source control:

```sh
# macOS/Linux
export BLYNK_TOKEN="your-device-token"
export THINGSPEAK_WRITE_KEY="your-write-key"
```

```powershell
# Windows PowerShell
$env:BLYNK_TOKEN = "your-device-token"
$env:THINGSPEAK_WRITE_KEY = "your-write-key"
```

Then, from `integration/`, run only the bridge you need:

```sh
python blynk_bridge.py --verbose
python thingspeak_bridge.py --verbose
python archive_bridge.py --verbose
python replay_dive.py --dry-run
```

The bridges use `integration/bridge.conf` for non-secret settings. Blynk V1 is reserved for an attitude/heading summary—not a GPS position. The current hardware has no GPS. Optional map/location output requires real coordinates and explicit configuration; ThingSpeak location fields are off by default.

## Shared interface

The firmware publishes on `sousmarin_iot_equipe4/telemetrie`. The canonical interface is `firmware/contrat.xml`, with validation rules in `firmware/contrat.xsd`. Changes shared between modules should be reflected in that contract before integration.

The `geo` object contains attitude/heading values (`pitch`, `roll`, `yaw`, and optional `cap_magnetique`). A distinct `lat`/`lon` pair is only meaningful when supplied by a genuine GPS source; this hardware build has none. `null` means unavailable; zero remains a valid measurement. The simulation and bridges must not reinterpret attitude as coordinates.

## Validation status

- `firmware/contrat.xml` is checked against `firmware/contrat.xsd`.
- Python and JavaScript syntax checks are run for the delivered source.
- Test files are intentionally excluded from this repository.
- A fresh PlatformIO firmware build, Wokwi execution, live broker integration, and physical qualification have **not** been verified as part of this cleanup.

## Licensing

Project-authored code is licensed under MIT; bundled libraries retain their own terms. See [`LICENSE`](LICENSE) and [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

## Contribution flow

Keep `main` as the integrated, supervisor-runnable branch. Use module branches for isolated contributions and review, then merge them into `main` through the shared XML/XSD contract. Branch and commit authorship should reflect the actual contributors; see [`CONTRIBUTING.md`](CONTRIBUTING.md) for the proposed workflow.
