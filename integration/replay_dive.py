"""Replay archived telemetry on the shared MQTT topic."""

from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import time
from datetime import datetime

import paho.mqtt.client as mqtt
from common import TELEMETRY_KEYS, load_config


def read_jsonl(path: str) -> list[dict]:
    """Read archived messages in order, ignoring unreadable lines."""
    messages = []
    with open(path, encoding="utf-8") as file_handle:
        for line_number, line in enumerate(file_handle, 1):
            line = line.strip()
            if not line:
                continue
            try:
                data = json.loads(line)
            except json.JSONDecodeError:
                print(f"  ! Unreadable line {line_number}; ignored", file=sys.stderr)
                continue
            payload = data.get("payload")
            if not isinstance(payload, dict):
                print(f"  ! Line {line_number} has no payload; ignored", file=sys.stderr)
                continue
            messages.append({"t": data.get("t"), "payload": payload})
    return messages


def timestamp_to_seconds(value: str | None) -> float | None:
    """Convert an ISO-8601 timestamp to epoch seconds."""
    if not value:
        return None
    try:
        return datetime.fromisoformat(value).timestamp()
    except (ValueError, TypeError):
        return None


def list_archives(directory: str) -> list[str]:
    """Return JSONL archives from newest to oldest."""
    files = glob.glob(os.path.join(directory, "*.jsonl"))
    return sorted(files, key=os.path.getmtime, reverse=True)


def summarize(messages: list[dict]) -> str:
    """Summarize duration, message count and dormant modules."""
    if not messages:
        return "empty archive"
    timestamps = [timestamp_to_seconds(message["t"]) for message in messages]
    timestamps = [value for value in timestamps if value is not None]
    duration = (
        f"{timestamps[-1] - timestamps[0]:.0f} s"
        if len(timestamps) > 1
        else "instantaneous"
    )
    dormant = set()
    for message in messages:
        payload = message.get("payload")
        if isinstance(payload, dict):
            for key in TELEMETRY_KEYS:
                if payload.get(key) is None:
                    dormant.add(key)
    text = f"{len(messages)} message(s) over {duration}"
    if dormant:
        text += " · never published: " + ", ".join(sorted(dormant))
    return text


def replay(
    messages: list[dict],
    config,
    speed: float = 1.0,
    interval: float = 0.0,
    loop: bool = False,
    verbose: bool = False,
) -> int:
    """Republish messages and return the number published."""
    mqtt_config = config["mqtt"]
    topic = mqtt_config.get("topic")
    client = mqtt.Client(
        mqtt.CallbackAPIVersion.VERSION2,
        client_id=mqtt_config.get("client_id") + "-replay",
    )
    client.connect(
        mqtt_config.get("host"), int(mqtt_config.get("port")), keepalive=60
    )
    client.loop_start()
    published = 0
    previous_timestamp = None
    try:
        while True:
            for message in messages:
                timestamp = timestamp_to_seconds(message["t"])
                if interval > 0:
                    wait = interval
                elif previous_timestamp is not None and timestamp is not None:
                    wait = max(
                        0.0,
                        min(
                            5.0,
                            (timestamp - previous_timestamp) / max(speed, 0.01),
                        ),
                    )
                else:
                    wait = 0.0
                if wait > 0:
                    time.sleep(wait)
                if timestamp is not None:
                    previous_timestamp = timestamp
                payload = message["payload"]
                client.publish(
                    topic, json.dumps(payload, ensure_ascii=False), qos=0
                )
                published += 1
                if verbose and published % 10 == 0:
                    print(f"  {published} message(s) replayed")
            if not loop:
                break
            print("  — loop: restarting from the beginning —")
            previous_timestamp = None
    except KeyboardInterrupt:
        print("\n[Replay] Stop requested")
    finally:
        time.sleep(0.5)
        client.loop_stop()
        client.disconnect()
    return published


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "file", nargs="?", help="JSONL archive (default: most recent)"
    )
    parser.add_argument("--config", default="bridge.conf")
    parser.add_argument("--directory", default=None, help="Archive directory")
    parser.add_argument(
        "--speed", type=float, default=1.0, help=">1 accelerates replay"
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=0.0,
        help="Send one message every N seconds, ignoring original timing",
    )
    parser.add_argument("--loop", action="store_true", help="Replay continuously")
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument(
        "--dry-run", action="store_true", help="Show archive contents without publishing"
    )
    args = parser.parse_args(argv)

    config = load_config(args.config)
    directory = args.directory or config["archive"].get("directory", "logs")
    path = args.file
    if not path:
        archives = list_archives(directory)
        if not archives:
            print(
                f"No archive found in {directory}/. Run archive_bridge.py first.",
                file=sys.stderr,
            )
            return 1
        path = archives[0]
        print(f"Most recent archive: {path}")
    if not os.path.exists(path):
        print(f"File not found: {path}", file=sys.stderr)
        return 1

    messages = read_jsonl(path)
    print(f"{len(messages)} message(s) · {summarize(messages)}")
    if args.dry_run:
        for message in messages[:5]:
            print(f"  {message['t']}  {json.dumps(message['payload'], ensure_ascii=False)}")
        if len(messages) > 5:
            print(f"  … and {len(messages) - 5} more")
        return 0
    if not messages:
        print("Nothing to replay.", file=sys.stderr)
        return 1

    mode = (
        f"every {args.interval} s"
        if args.interval > 0
        else f"speed ×{args.speed}"
    )
    print(
        f"Publishing on {config['mqtt'].get('topic')} — {mode}"
        f"{' — looping' if args.loop else ''}"
    )
    published = replay(
        messages,
        config,
        speed=args.speed,
        interval=args.interval,
        loop=args.loop,
        verbose=args.verbose,
    )
    print(f"[Replay] {published} message(s) published")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
