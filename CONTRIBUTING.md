# Contribution workflow

## Branch model

- `main` is the integrated, supervisor-runnable branch. It contains all modules, simulation, Wokwi files, and optional bridges after their work branches are merged.
- Module branches use `module/<module-id>-<owner-slug>`; keep cross-cutting work on a separately named branch. Suggested branch map:

| Branch | Scope / owner |
|---|---|
| `module/m1-youssefkaroud` | M1 — Youssef Karoud |
| `module/m2-hazem-ben-ali` | M2 — [Hazem Ben Ali](https://github.com/Hazembn) |
| `module/m3-mouadh-chebbi` | M3 — [Mouadh Chebbi](https://github.com/MouadhChebbi) |
| `module/m4-aziz-2311` | M4 — [Mohamed Aziz Bejawi](https://github.com/aziz23-11) |
| `integration/bridges-youssefkaroud` | MQTT bridge code — Youssef Karoud |
| `wokwi/youssefkaroud` | Wokwi code skeleton — Youssef Karoud |

- The current contract uses modules M1–M4. A prior reference to M0/M5 is not mapped to these IDs here.
- Work branches are for contribution and review, not standalone releases. Merge reviewed work into `main`; do not remove modules from `main` after integration.
- The repository is initialized. Current module branches are scaffolds pointing to the imported baseline; branch existence alone is not evidence of contribution. Contributors should commit from their own accounts; do not manufacture commit history.

## Integration contract

Before merging a change that affects a shared topic or payload:

1. Update `firmware/contrat.xml` and `firmware/contrat.xsd` together when the interface changes.
2. Validate the XML contract against the XSD.
3. Confirm firmware, simulation, and bridges use the same field names, units, null semantics, and MQTT topics. Blynk V1 is attitude/heading, not GPS; never convert pitch, roll, or yaw to coordinates.
4. Have the responsible contributor review the integrated project before merging.

## Authorship and secrets

- Each contributor should use their own GitHub account for commits and reviews. Do not manufacture commit history or attribute commits to someone who did not author them.
- Never commit Wi-Fi passwords, Blynk tokens, ThingSpeak keys, or private broker credentials. Keep secrets in local environment variables.
- Do not commit generated PlatformIO output, local logs, or editor state; `.gitignore` covers common local artifacts.
