# Third-party software notices

The repository-level [`LICENSE`](LICENSE) applies only to project-authored files. The bundled libraries below retain their separate terms. Their notices are provided here and in the referenced license files; do not treat the root MIT license as relicensing these components.

| Component | Included files | License / notice |
|---|---|---|
| Three.js r160 | `simulation/vendor/three/three.module.js` and its `examples/jsm/` modules | MIT; copyright notice and full text in [`LICENSES/THREEJS-MIT.txt`](LICENSES/THREEJS-MIT.txt). |
| KTX-Parse | `simulation/vendor/three/examples/jsm/libs/ktx-parse.module.js` | MIT, copyright (c) 2020 Don McCurdy; [`LICENSES/KTX-PARSE-MIT.txt`](LICENSES/KTX-PARSE-MIT.txt). |
| meshoptimizer decoder (0.18) | `simulation/vendor/three/examples/jsm/libs/meshopt_decoder.module.js` | MIT, copyright (c) 2016–2022 Arseny Kapoulkine; [`LICENSES/MESHOPTIMIZER-MIT.md`](LICENSES/MESHOPTIMIZER-MIT.md). |
| zstddec / Zstandard | `simulation/vendor/three/examples/jsm/libs/zstddec.module.js` | zstddec MIT and Zstandard BSD terms in [`LICENSES/ZSTDDEC-MIT-and-Zstandard-BSD.txt`](LICENSES/ZSTDDEC-MIT-and-Zstandard-BSD.txt). |
| Draco | `simulation/vendor/three/examples/jsm/libs/draco_decoder.js`, `draco_wasm_wrapper.js`, and `simulation/draco_encoder.js` | Apache License 2.0; see [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) and the [Google Draco project](https://github.com/google/draco). |
| Basis Universal transcoder | `simulation/vendor/three/examples/jsm/libs/basis_transcoder.js` | Apache License 2.0; see [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) and the [Basis Universal project](https://github.com/BinomialLLC/basis_universal). |
| MQTT.js browser bundle | `simulation/vendor/mqtt/mqtt.min.js` | MIT; [`simulation/LICENSE.md`](simulation/LICENSE.md). The bundle's license comment also identifies the bundled `ieee754` component. |
| ieee754 | Included within `simulation/vendor/mqtt/mqtt.min.js` | BSD 3-Clause; [`LICENSES/IEEE754-BSD-3-Clause.txt`](LICENSES/IEEE754-BSD-3-Clause.txt). |

PlatformIO firmware libraries are fetched by PlatformIO from their package sources as listed in `platformio.ini`; their licenses remain with their respective upstream packages.
