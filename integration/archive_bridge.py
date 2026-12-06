"""Archive MQTT telemetry locally as CSV and JSONL. No remote upload is configured."""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from datetime import UTC, datetime

import paho.mqtt.client as mqtt
from common import TELEMETRY_KEYS, decode_payload, load_config

FILE_FORMAT = "telemetry-%Y%m%d"
DEFAULT_ROTATION_BYTES = 5 * 1024 * 1024


def utc_timestamp() -> str:
    """Return an ISO-8601 UTC timestamp with millisecond precision."""
    return (
        datetime.now(UTC)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


class Archive:
    """Write CSV and JSONL files with daily and size-based rotation."""

    def __init__(
        self,
        directory: str,
        prefix: str = "telemetry",
        rotation_bytes: int = DEFAULT_ROTATION_BYTES,
    ) -> None:
        self.directory = directory
        self.prefix = prefix
        self.rotation_bytes = rotation_bytes
        self.day = ""
        self.index = 0
        self.csv_file = None
        self.jsonl_file = None
        self.csv_writer = None
        self.rows = 0
        os.makedirs(self.directory, exist_ok=True)

    def _paths(self, day: str) -> tuple[str, str]:
        suffix = f"-{self.index}" if self.index else ""
        return (
            os.path.join(self.directory, f"{self.prefix}-{day}{suffix}.csv"),
            os.path.join(self.directory, f"{self.prefix}-{day}{suffix}.jsonl"),
        )

    def _open(self) -> None:
        day = datetime.now(UTC).strftime("%Y%m%d")
        if day != self.day:
            self.close()
            self.day = day
            self.index = 0
        csv_path, jsonl_path = self._paths(day)
        new_file = not os.path.exists(csv_path)
        self.csv_file = open(csv_path, "a", encoding="utf-8", newline="")  # noqa: SIM115 - long-lived archive handle
        try:
            self.jsonl_file = open(jsonl_path, "a", encoding="utf-8")  # noqa: SIM115 - long-lived archive handle
        except Exception:
            self.csv_file.close()
            self.csv_file = None
            raise
        self.csv_writer = csv.writer(self.csv_file, lineterminator="\n")
        if new_file:
            self.csv_writer.writerow(["timestamp", *TELEMETRY_KEYS, "dormant"])
        self.csv_path = csv_path
        self.jsonl_path = jsonl_path

    def _rotate_if_needed(self) -> None:
        if os.path.getsize(self.csv_path) < self.rotation_bytes:
            return
        self.close()
        self.index += 1
        self._open()

    def close(self) -> None:
        for file_handle in (self.csv_file, self.jsonl_file):
            if file_handle:
                file_handle.close()
        self.csv_file = self.jsonl_file = None
        self.csv_writer = None

    def write(self, telemetry) -> None:
        """Append one message; null values become empty CSV cells."""
        if self.csv_file is None:
            self._open()
        row = [utc_timestamp()]
        for key in TELEMETRY_KEYS:
            value = getattr(telemetry, key)
            if value is None:
                row.append("")
            elif key == "geo":
                row.append(
                    json.dumps(value, ensure_ascii=False, separators=(",", ":"))
                )
            else:
                row.append(repr(value))
        row.append(";".join(telemetry.dormant()))
        self.csv_writer.writerow(row)

        try:
            payload = json.loads(telemetry.raw) if telemetry.raw else None
        except (json.JSONDecodeError, TypeError):
            payload = {"_raw": telemetry.raw}
        if not isinstance(payload, dict):
            payload = {"_raw": telemetry.raw}
        self.jsonl_file.write(
            json.dumps(
                {"t": row[0], "topic": "telemetry", "payload": payload},
                ensure_ascii=False,
            )
            + "\n"
        )
        self.csv_file.flush()
        self.jsonl_file.flush()
        self.rows += 1
        self._rotate_if_needed()

    def __enter__(self):
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()


class Bridge:
    """MQTT subscription to the local archive."""

    def __init__(self, config, verbose: bool = False) -> None:
        self.config = config
        self.verbose = verbose
        mqtt_config = config["mqtt"]
        archive_config = config["archive"]
        self.topic = mqtt_config.get("topic")
        self.archive = Archive(
            archive_config.get("directory"),
            archive_config.get("prefix", "telemetry"),
            int(float(archive_config.get("size_mb", "5")) * 1024 * 1024),
        )
        self.client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=mqtt_config.get("client_id") + "-archive",
        )
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message
        self.received = 0
        self.rejected = 0

    def _on_connect(self, client, userdata, flags, reason, properties=None) -> None:
        if reason == 0:
            client.subscribe(self.topic, qos=1)
            print(
                f"[MQTT] Subscribed to {self.topic}; archive: "
                f"{self.archive.directory}/"
            )
        else:
            print(f"[MQTT] Connection refused: {reason}", file=sys.stderr)

    def _on_message(self, client, userdata, message) -> None:
        self.received += 1
        telemetry = decode_payload(message.payload.decode("utf-8", "replace"))
        if telemetry.rejected:
            self.rejected += 1
            return
        self.archive.write(telemetry)
        if self.verbose:
            print(f"[Archive] {telemetry.summary()}")

    def run(self) -> None:
        mqtt_config = self.config["mqtt"]
        self.client.connect(
            mqtt_config.get("host"), int(mqtt_config.get("port")), keepalive=60
        )
        self.client.loop_start()
        print("[Archive] Listening; press Ctrl+C to stop")
        try:
            while True:
                time.sleep(1.0)
        except KeyboardInterrupt:
            print("\n[Archive] Stop requested")
        finally:
            self.client.loop_stop()
            self.client.disconnect()
            self.archive.close()
            print(
                f"[Archive] {self.received} message(s), {self.rejected} rejected, "
                f"{self.archive.rows} row(s) written"
            )


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="bridge.conf")
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args(argv)
    config = load_config(args.config)
    Bridge(config, verbose=args.verbose).run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
