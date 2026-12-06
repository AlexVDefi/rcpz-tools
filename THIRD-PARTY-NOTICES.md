# Third-party notices

rcpz-tools (PZ Icon Maker and PZ Survivor Studio) is licensed under the MIT
License (see `LICENSE`). It bundles and/or depends on the following third-party
software.

| Component | License | Notes |
|---|---|---|
| [Open Asset Import Library (assimp)](https://github.com/assimp/assimp) | BSD-3-Clause | Binary bundled at `vendor/assimp/`. Full text: `vendor/assimp/LICENSE.assimp` |
| [three.js](https://github.com/mrdoob/three.js) | MIT | 3D rendering |
| [sharp](https://github.com/lovell/sharp) | Apache-2.0 | image post-processing |
| [koffi](https://github.com/Koromix/koffi) | MIT | calls the assimp C API |
| [Electron](https://github.com/electron/electron) | MIT | app runtime, bundled in the release binary |

## assimp

The assimp shared library is redistributed unmodified under the BSD 3-Clause
license. Its full license text is included at `vendor/assimp/LICENSE.assimp`.

## Project Zomboid

Project Zomboid is a trademark of The Indie Stone. This project is an unofficial,
fan-made modding tool and is not affiliated with or endorsed by The Indie Stone.

It ships **no** game assets. It reads models and textures from a mod folder and,
optionally, from a Project Zomboid installation that you already own and point it at.

## Auto pose model

The Auto pose network (`web/src/autopose/weights/`) was trained on joint positions from the
[CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu) and from Project Zomboid
animation clips. It holds network weights only, no motion data or game assets.

The CMU data used in this project was obtained from mocap.cs.cmu.edu. The database was
created with funding from NSF EIA-0196217.
