"""Forward validated MQTT telemetry to ThingSpeak fields 1-4."""

from __future__ import annotations

import argparse
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import paho.mqtt.client as mqtt
from common import (
    DECIMALS,
    NUMERIC_KEYS,
    Telemetry,
    decode_payload,
    geo_coordinates,
    load_config,
)

FIELDS = {
    "sonar_cm": "field1",
    "profondeur_m": "field2",
    "pression_bar": "field3",
    "temp_c": "field4",
}
MIN_INTERVAL_S = 15.0
SILENCE_WARNING_S = 30.0


class ThingSpeakClient:
    """Minimal client for the ThingSpeak write API."""

    def __init__(
        self,
        write_key: str,
        url: str = "https://api.thingspeak.com/update",
    ) -> None:
        if not write_key:
            raise ValueError(
                "Missing ThingSpeak write key. Set THINGSPEAK_WRITE_KEY or "
                "[thingspeak] write_key in bridge.conf."
            )
        self.write_key = write_key
        self.url = url

    def send(self, fields: dict[str, object]) -> int:
        """Send one update and return the entry id, or 0 when refused."""
        params = {"api_key": self.write_key}
        params.update({key: str(value) for key, value in fields.items()})
        url = f"{self.url}?{urllib.parse.urlencode(params)}"
        try:
            with urllib.request.urlopen(url, timeout=10) as response:
                body = response.read().decode("utf-8", "replace").strip()
        except urllib.error.HTTPError as error:
            details = {
                429: "update rate too high (15 s minimum)",
                401: "write key refused",
                403: "access forbidden",
                400: "request refused (empty fields?)",
            }.get(error.code, f"HTTP {error.code}")
            print(f"[ThingSpeak] {details}", file=sys.stderr)
            return 0
        except (urllib.error.URLError, OSError) as error:
            print(f"[ThingSpeak] Send failed: {error}", file=sys.stderr)
            return 0
        try:
            return int(body)
        except ValueError:
            print(f"[ThingSpeak] Unexpected response: {body!r}", file=sys.stderr)
            return 0


def to_thingspeak(
    telemetry: Telemetry, include_location: bool = False
) -> dict[str, object]:
    """Map numeric telemetry to fields 1-4; GPS location fields are opt-in."""
    params: dict[str, object] = {}
    for key in NUMERIC_KEYS:
        value = getattr(telemetry, key)
        if value is not None:
            params[FIELDS[key]] = f"{value:.{DECIMALS[key]}f}"

    coordinates = geo_coordinates(telemetry.geo) if include_location else None
    if coordinates is not None:
        latitude, longitude = coordinates
        params["lat"] = f"{latitude:.6f}"
        params["long"] = f"{longitude:.6f}"

    dormant = telemetry.dormant()
    params["status"] = "dormant: " + ",".join(dormant) if dormant else "ok"
    return params


class Bridge:
    """MQTT subscription with the ThingSpeak free-tier rate limit."""

    def __init__(self, config, verbose: bool = False) -> None:
        self.config = config
        self.verbose = verbose
        mqtt_config = config["mqtt"]
        self.topic = mqtt_config.get("topic")
        self.client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=mqtt_config.get("client_id") + "-thingspeak",
        )
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message
        thingspeak_config = config["thingspeak"]
        self.thingspeak = ThingSpeakClient(
            thingspeak_config.get("write_key"),
            thingspeak_config.get("url", "https://api.thingspeak.com/update"),
        )
        self.include_location = thingspeak_config.getboolean(
            "include_location", fallback=False
        )
        self.latest: Telemetry | None = None
        self.last_sent = 0.0
        self.last_message = 0.0
        self.received = 0
        self.sent = 0
        self.rejected = 0

    def _on_connect(self, client, userdata, flags, reason, properties=None) -> None:
        if reason == 0:
            client.subscribe(self.topic, qos=0)
            print(f"[MQTT] Subscribed to {self.topic}")
        else:
            print(f"[MQTT] Connection refused: {reason}", file=sys.stderr)

    def _on_message(self, client, userdata, message) -> None:
        self.received += 1
        self.last_message = time.monotonic()
        telemetry = decode_payload(message.payload.decode("utf-8", "replace"))
        if telemetry.rejected:
            self.rejected += 1
            return
        self.latest = telemetry

    def send_if_due(self) -> None:
        if self.latest is None:
            return
        now = time.monotonic()
        if now - self.last_sent < MIN_INTERVAL_S:
            return
        self.last_sent = now
        params = to_thingspeak(self.latest, include_location=self.include_location)
        entry_id = self.thingspeak.send(params)
        if entry_id:
            self.sent += 1
            if self.verbose:
                print(f"[ThingSpeak] Entry {entry_id}: {params['status']}")
        self.latest = None

    def run(self) -> None:
        mqtt_config = self.config["mqtt"]
        self.client.connect(
            mqtt_config.get("host"), int(mqtt_config.get("port")), keepalive=60
        )
        self.client.loop_start()
        print(f"[ThingSpeak] Listening; one update every {MIN_INTERVAL_S:.0f} s at most")
        try:
            while True:
                time.sleep(0.5)
                self.send_if_due()
                if self.last_message and time.monotonic() - self.last_message > SILENCE_WARNING_S:
                    print("[ThingSpeak] No telemetry received recently")
                    self.last_message = 0.0
        except KeyboardInterrupt:
            print("\n[ThingSpeak] Stop requested")
        finally:
            self.client.loop_stop()
            self.client.disconnect()
            print(
                f"[ThingSpeak] {self.received} message(s), {self.sent} update(s), "
                f"{self.rejected} rejected"
            )


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="bridge.conf")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args(argv)
    config = load_config(args.config)
    try:
        Bridge(config, verbose=args.verbose).run()
    except ValueError as error:
        print(f"[ThingSpeak] {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
