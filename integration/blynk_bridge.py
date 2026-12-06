"""Forward validated MQTT telemetry to Blynk datastreams V0-V4."""

from __future__ import annotations

import argparse
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import paho.mqtt.client as mqtt
from common import (
    BLYNK_DATASTREAMS,
    DECIMALS,
    GEO_MAP_PIN,
    Telemetry,
    decode_payload,
    format_geo_summary,
    geo_coordinates,
    load_config,
)

MIN_INTERVAL_S = 1.0
DEFAULT_INTERVAL_S = 5.0
SILENCE_WARNING_S = 15.0


class BlynkClient:
    """Minimal HTTPS client for the Blynk update API."""

    def __init__(
        self,
        token: str,
        server: str = "blynk.cloud",
        port: int = 443,
        timeout: float = 5.0,
    ) -> None:
        if not token:
            raise ValueError(
                "Missing Blynk token. Set BLYNK_TOKEN or [blynk] token in bridge.conf."
            )
        self.token = token
        self.base = f"https://{server}:{port}/external/api"

    def send(self, pin: str, value: object) -> bool:
        """Send one value to a virtual pin."""
        if isinstance(value, float):
            decimals = DECIMALS.get(
                next(
                    (
                        key
                        for key, stream in BLYNK_DATASTREAMS.items()
                        if stream == pin
                    ),
                    ""
                ),
                1,
            )
            value = f"{value:.{decimals}f}"
        elif not isinstance(value, (str, int)):
            value = str(value)
        query = urllib.parse.urlencode({"token": self.token, pin: value})
        url = f"{self.base}/update?{query}"
        try:
            with urllib.request.urlopen(url, timeout=5.0) as response:
                return response.status == 200
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "replace")[:200]
            print(f"[Blynk] HTTP {error.code}: {detail}", file=sys.stderr)
        except (urllib.error.URLError, OSError) as error:
            print(f"[Blynk] Send failed: {error}", file=sys.stderr)
        return False


class BlynkPresence:
    """Keep Blynk's native device status Online without changing datastream writes."""

    def __init__(
        self,
        token: str,
        server: str = "blynk.cloud",
        port: int = 8883,
    ) -> None:
        if not token:
            raise ValueError("Missing Blynk token for presence connection")
        self.token = token
        self.server = server
        self.port = port
        self.connected = False
        self._redirects = 0
        self.client = self._make_client(token)

    def _make_client(self, token: str):
        client_id = f"submarine-bridge-{os.getpid()}"
        client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=client_id,
            clean_session=True,
            protocol=mqtt.MQTTv311,
        )
        client.username_pw_set("device", token)
        client.tls_set()
        client.reconnect_delay_set(min_delay=1, max_delay=30)
        client.on_connect = self._on_connect
        client.on_disconnect = self._on_disconnect
        client.on_message = self._on_message
        return client

    def start(self) -> None:
        self.client.connect_async(self.server, self.port, keepalive=45)
        self.client.loop_start()

    def stop(self) -> None:
        self.connected = False
        self.client.loop_stop()
        self.client.disconnect()

    def _on_connect(self, client, userdata, flags, reason, properties=None) -> None:
        if reason == 0:
            self.connected = True
            client.subscribe("downlink/#", qos=0)
            print("[Blynk] Presence connected; native device status should be Online")
        else:
            self.connected = False
            print(f"[Blynk] Presence connection refused: {reason}", file=sys.stderr)

    def _on_disconnect(self, client, userdata, flags, reason, properties=None) -> None:
        self.connected = False
        if reason != 0:
            print(f"[Blynk] Presence disconnected: {reason}; reconnecting", file=sys.stderr)

    def _on_message(self, client, userdata, message) -> None:
        if message.topic != "downlink/redirect" or self._redirects >= 3:
            return
        try:
            target = urllib.parse.urlparse(message.payload.decode("utf-8", "replace"))
            host = target.hostname
            port = target.port or (8883 if target.scheme == "mqtts" else 1883)
        except ValueError:
            return
        if not host or target.scheme not in {"mqtt", "mqtts"}:
            return
        self._redirects += 1
        print(f"[Blynk] Presence redirect to {host}:{port}")
        threading.Timer(0.1, self._restart, args=(host, port)).start()

    def _restart(self, host: str, port: int) -> None:
        self.connected = False
        self.client.loop_stop()
        self.client.disconnect()
        self.server, self.port = host, port
        self.client = self._make_client(self.token)
        self.start()


def to_blynk(telemetry: Telemetry, geo_pin: str = "") -> list[tuple[str, object]]:
    """Map values to Blynk; V1 is reserved strictly for attitude/heading."""
    pairs: list[tuple[str, object]] = []
    for key, pin in BLYNK_DATASTREAMS.items():
        value = getattr(telemetry, key)
        if value is None:
            continue
        if key == "geo":
            value = format_geo_summary(value)
            if not value:
                continue
        pairs.append((pin, value))

    coordinates = geo_coordinates(telemetry.geo)
    map_pin = geo_pin.strip().upper()
    # Coordinate output is allowed only on a separate, explicitly configured pin.
    if (
        map_pin.startswith("V")
        and map_pin[1:].isdigit()
        and int(map_pin[1:]) >= int(GEO_MAP_PIN[1:])
        and coordinates is not None
    ):
        latitude, longitude = coordinates
        pairs.append((map_pin, f"{latitude:.6f},{longitude:.6f}"))
    return pairs


class Bridge:
    """MQTT subscription and rate-limited Blynk forwarding."""

    def __init__(self, config, verbose: bool = False) -> None:
        self.config = config
        self.verbose = verbose
        mqtt_config = config["mqtt"]
        self.topic = mqtt_config.get("topic")
        self.client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=mqtt_config.get("client_id") + "-blynk",
        )
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message

        blynk_config = config["blynk"]
        self.blynk = BlynkClient(
            blynk_config.get("token"),
            blynk_config.get("server", "blynk.cloud"),
            int(blynk_config.get("port", "443")),
        )
        self.geo_pin = blynk_config.get("geo_pin", "").strip()
        presence_enabled = str(blynk_config.get("presence", "true")).strip().lower() in {
            "1", "true", "yes", "on"
        }
        self.presence = (
            BlynkPresence(
                blynk_config.get("token"),
                blynk_config.get("mqtt_server", blynk_config.get("server", "blynk.cloud")),
                int(blynk_config.get("mqtt_port", "8883")),
            )
            if presence_enabled
            else None
        )
        self.interval = max(
            MIN_INTERVAL_S, float(blynk_config.get("interval_s", DEFAULT_INTERVAL_S))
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
        if now - self.last_sent < self.interval:
            return
        self.last_sent = now
        pairs = to_blynk(self.latest, self.geo_pin)
        for pin, value in pairs:
            if self.blynk.send(pin, value):
                self.sent += 1
                if self.verbose:
                    print(f"[Blynk] {pin} = {value}")
        self.latest = None

    def run(self) -> None:
        mqtt_config = self.config["mqtt"]
        self.client.connect(
            mqtt_config.get("host"), int(mqtt_config.get("port")), keepalive=60
        )
        self.client.loop_start()
        if self.presence is not None:
            self.presence.start()
        print(f"[Blynk] Listening; one update every {self.interval:.1f} s at most")
        try:
            while True:
                time.sleep(0.5)
                self.send_if_due()
                if self.last_message and time.monotonic() - self.last_message > SILENCE_WARNING_S:
                    print("[Blynk] No telemetry received recently")
                    self.last_message = 0.0
        except KeyboardInterrupt:
            print("\n[Blynk] Stop requested")
        finally:
            if self.presence is not None:
                self.presence.stop()
            self.client.loop_stop()
            self.client.disconnect()
            print(
                f"[Blynk] {self.received} message(s), {self.sent} value(s) sent, "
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
        print(f"[Blynk] {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
