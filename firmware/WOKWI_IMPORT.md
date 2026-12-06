# Importing the project into Wokwi

The M3-CaptoProf is a custom Wokwi chip. In the web editor, create the chip through the Wokwi panel first, then replace the generated JSON and C files with the versions in this folder. Uploading only the two chip files can leave the diagram part unregistered or invalid.

## Recommended import order

1. Open <https://wokwi.com/projects/new/esp32>.
2. In the diagram editor, click the blue **+** button.
3. Select **Custom Chip**.
4. Enter the name `m3-ads` and choose **C**.
5. Click **Create Chip**.
6. Wokwi creates `m3-ads.chip.json` and `m3-ads.chip.c` and adds a `chip-m3-ads` part to the diagram.
7. Replace the contents of those two generated files with:
   - `firmware/m3-ads.chip.json`
   - `firmware/m3-ads.chip.c`
8. Import or paste the remaining project files:
   - `firmware/diagram.json`
   - `firmware/sketch.ino`
   - `firmware/compat.h`
   - `firmware/module2.h`
   - `firmware/module2.cpp`
   - `firmware/module3.h`
   - `firmware/config_module3.h`
   - `firmware/libraries.txt`
9. Save the project and restart the simulation.

## Important naming rule

The diagram part type must match the chip filename:

```json
{
  "type": "chip-m3-ads",
  "id": "capteurM3"
}
```

This requires the chip files to be named:

```text
m3-ads.chip.json
m3-ads.chip.c
```

If Wokwi generates another name, either rename the generated files to `m3-ads.chip.json` and `m3-ads.chip.c`, or change the diagram part type to `chip-<generated-name>`.

## If the chip is shown as invalid

- Delete the invalid `chip-m3-ads` part from the diagram.
- Create a new custom chip named `m3-ads` through the **Custom Chip** panel.
- Replace the generated JSON and C contents with the delivered files.
- Reconnect the chip pins if Wokwi does not preserve the connections:
  - `VCC` to 3V3
  - `GND` to GND
  - `SCL` to GPIO 22
  - `SDA` to GPIO 21
- Save and restart.

## Alternative: VS Code or Wokwi CLI

The VS Code extension and CLI use a different custom-chip path: the C source must be compiled to WebAssembly and registered in `wokwi.toml` with a `[[chip]]` section. The delivered `.chip.c` is intended for the Wokwi web editor's C-chip workflow.

Reference: [Wokwi Custom Chips getting started](https://docs.wokwi.com/chips-api/getting-started).
