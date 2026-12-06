# Local 3D simulation

The local browser interface renders the ROV scene and consumes telemetry from the MQTT broker. It can also display replayed telemetry when the ESP32 is not connected.

## Run locally

From this directory:

```sh
python -m http.server 8903
```

Open <http://localhost:8903>. Serve the files over HTTP because the interface uses JavaScript modules. Three.js and MQTT.js are included under `vendor/`; the page does not require a CDN.

## Data source

- MQTT-over-WebSocket broker: `wss://broker.hivemq.com:8884/mqtt`
- Telemetry topic: `sousmarin_iot_equipe4/telemetrie`
- Buzzer-event topic: `sousmarin_iot_equipe4/module1/alarme`

The simulation follows the shared XML/XSD contract in `../firmware/contrat.xml` and `../firmware/contrat.xsd`. Missing values remain unavailable; the page does not fabricate zeroes. Values marked `SIM` are scene data, not ESP32 measurements. Attitude and compass heading are read from the `geo` object; the map is not a live GPS feed.

## Troubleshooting

If the interface opens but shows no live values, confirm the firmware is connected to MQTT, check that the topic matches the contract, and check the browser console for the WebSocket connection. Stop any replay process that may be publishing old data. The QMC5883L is not present in the Wokwi model, so a compass heading may be unavailable there.
