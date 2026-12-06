"""Shared telemetry decoding, validation and configuration for the MQTT bridges."""

from __future__ import annotations

import configparser
import json
import math
import os
from dataclasses import dataclass
from typing import Any

TELEMETRY_KEYS = ("sonar_cm", "geo", "profondeur_m", "pression_bar", "temp_c")
NUMERIC_KEYS = ("sonar_cm", "profondeur_m", "pression_bar", "temp_c")
CHECKED_KEYS = NUMERIC_KEYS + ("geo",)

LABELS = {
    "sonar_cm": "Sonar (cm)",
    "geo": "Attitude / heading",
    "profondeur_m": "Depth (m)",
    "pression_bar": "Pressure (bar)",
    "temp_c": "Temperature (°C)",
}

BLYNK_DATASTREAMS = {
    "sonar_cm": "V0",
    "geo": "V1",
    "profondeur_m": "V2",
    "pression_bar": "V3",
    "temp_c": "V4",
}

DECIMALS = {
    "sonar_cm": 1,
    "profondeur_m": 2,
    "pression_bar": 3,
    "temp_c": 1,
}

GEO_MAP_PIN = "V5"
GEO_ATTITUDE_FIELDS = ("pitch", "roll", "yaw", "cap_magnetique")


@dataclass
class Telemetry:
    """A decoded telemetry message and the availability of each module."""

    sonar_cm: float | None = None
    geo: dict[str, float] | None = None
    profondeur_m: float | None = None
    pression_bar: float | None = None
    temp_c: float | None = None
    modules_actifs: list[str] | None = None
    raw: str = ""
    received_at: str = ""
    rejected: str = ""

    def values(self) -> dict[str, Any]:
        """Return the five contract keys, using None for unavailable modules."""
        return {key: getattr(self, key) for key in TELEMETRY_KEYS}

    def dormant(self) -> list[str]:
        """Return keys whose value is null."""
        return [key for key in TELEMETRY_KEYS if getattr(self, key) is None]

    def summary(self) -> str:
        """Return a compact human-readable summary."""
        parts = []
        for key in TELEMETRY_KEYS:
            value = getattr(self, key)
            if value is None:
                parts.append(f"{LABELS[key]}: dormant")
            elif key == "geo":
                attitude = format_geo_summary(value)
                if attitude:
                    parts.append(f"Attitude / heading: {attitude}")
                else:
                    coordinates = geo_coordinates(value)
                    if coordinates is None:
                        parts.append("Attitude / heading: unavailable")
                    else:
                        parts.append(
                            f"Position (GPS): {coordinates[0]:.6f}, {coordinates[1]:.6f}"
                        )
            else:
                parts.append(f"{LABELS[key]}: {value:g}")
        if self.modules_actifs is not None:
            parts.append(f"Active modules: {len(self.modules_actifs)}/4")
        return " · ".join(parts)


def finite_number(value: Any) -> float | None:
    """Return a finite float, or None for an unavailable or invalid value."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        value = value.strip()
        if value.lower() in ("", "null", "nan"):
            return None
        if "," in value and "." not in value:
            value = value.replace(",", ".")
        try:
            value = float(value)
        except ValueError:
            return None
    if isinstance(value, dict):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def geo_coordinates(geo: dict[str, float] | None) -> tuple[float, float] | None:
    """Return valid GPS coordinates only when an explicit lat/lon pair exists."""
    if not isinstance(geo, dict):
        return None
    latitude = finite_number(geo.get("lat"))
    longitude = finite_number(geo.get("lon"))
    if latitude is None or longitude is None:
        return None
    if not -90.0 <= latitude <= 90.0 or not -180.0 <= longitude <= 180.0:
        return None
    return latitude, longitude


def format_geo_summary(geo: dict[str, float] | None) -> str:
    """Format attitude and heading fields without treating them as coordinates."""
    if not isinstance(geo, dict):
        return ""
    parts = []
    for key, label in (
        ("pitch", "P"),
        ("roll", "R"),
        ("yaw", "Y"),
        ("cap_magnetique", "H"),
    ):
        value = finite_number(geo.get(key))
        if value is not None:
            parts.append(f"{label}={value:.1f}°")
    return " | ".join(parts)


def _decode_geo(value: Any) -> dict[str, float] | None:
    """Decode attitude/heading, plus a separate explicit GPS pair if present."""
    if not isinstance(value, dict):
        return None
    decoded: dict[str, float] = {}
    for key in GEO_ATTITUDE_FIELDS:
        if key in value:
            number = finite_number(value[key])
            if number is not None:
                decoded[key] = number
    if "lat" in value or "lon" in value:
        coordinates = geo_coordinates(value)
        if coordinates is not None:
            decoded["lat"], decoded["lon"] = coordinates
    return decoded or None


def _contains_non_finite(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, float):
        return not math.isfinite(value)
    if isinstance(value, int):
        return False
    if isinstance(value, str):
        return value.strip().lower().lstrip("+-") in (
            "nan",
            "inf",
            "infinity",
        )
    if isinstance(value, dict):
        return any(_contains_non_finite(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_contains_non_finite(item) for item in value)
    return False


def _non_finite_key(data: dict[str, Any]) -> str | None:
    for key in CHECKED_KEYS:
        if key not in data or data[key] is None:
            continue
        value = data[key]
        if isinstance(value, bool):
            return key
        if isinstance(value, (int, float)):
            try:
                finite = math.isfinite(float(value))
            except (OverflowError, ValueError):
                return key
            if not finite:
                return key
        if isinstance(value, str) and value.strip().lower().lstrip("+-") in (
            "nan",
            "inf",
            "infinity",
        ):
            return key
        if isinstance(value, (dict, list)) and _contains_non_finite(value):
            return key
    return None


def decode_payload(text: str) -> Telemetry:
    """Decode one MQTT payload without inventing missing measurements."""
    telemetry = Telemetry(raw=text)
    try:
        data = json.loads(text)
    except (json.JSONDecodeError, TypeError):
        return telemetry
    if not isinstance(data, dict):
        return telemetry

    invalid_key = _non_finite_key(data)
    if invalid_key is not None:
        telemetry.rejected = f"non-finite number in {invalid_key}"
        return telemetry

    telemetry.sonar_cm = finite_number(data.get("sonar_cm"))
    telemetry.profondeur_m = finite_number(data.get("profondeur_m"))
    telemetry.pression_bar = finite_number(data.get("pression_bar"))
    telemetry.temp_c = finite_number(data.get("temp_c"))

    active = data.get("modules_actifs")
    if isinstance(active, list) and all(isinstance(item, str) for item in active):
        telemetry.modules_actifs = list(active)

    telemetry.geo = _decode_geo(data.get("geo"))
    return telemetry


def load_config(path: str) -> configparser.ConfigParser:
    """Load bridge configuration and apply safe defaults and environment tokens."""
    config = configparser.ConfigParser()
    if os.path.exists(path):
        config.read(path, encoding="utf-8")

    if not config.has_section("mqtt"):
        config.add_section("mqtt")
    config["mqtt"].setdefault("host", "broker.hivemq.com")
    config["mqtt"].setdefault("port", "1883")
    config["mqtt"].setdefault("topic", "sousmarin_iot_equipe4/telemetrie")
    config["mqtt"].setdefault("client_id", "submarine-bridge")

    for section in ("blynk", "thingspeak", "archive"):
        if not config.has_section(section):
            config.add_section(section)

    for section, key, variable in (
        ("blynk", "token", "BLYNK_TOKEN"),
        ("thingspeak", "write_key", "THINGSPEAK_WRITE_KEY"),
    ):
        if not config[section].get(key, "").strip() and os.environ.get(variable):
            config[section][key] = os.environ[variable].strip()

    config["blynk"].setdefault("token", "")
    config["blynk"].setdefault("server", "blynk.cloud")
    config["blynk"].setdefault("port", "443")
    config["blynk"].setdefault("geo_pin", "")
    config["blynk"].setdefault("interval_s", "5.0")
    config["thingspeak"].setdefault("write_key", "")
    config["thingspeak"].setdefault(
        "url", "https://api.thingspeak.com/update"
    )
    config["archive"].setdefault("directory", "logs")
    config["archive"].setdefault("prefix", "telemetry")
    config["archive"].setdefault("size_mb", "5")
    config["archive"].setdefault("distant_commande", "")
    return config
