# aegis-map-packer

Standalone CLI tool to build **Aegis Map Pack (`.zip`)** archives directly from your local **DayZ** + **DayZ Tools** installation (official or modded PBOs) or from any custom square PNG/JPG/WebP map image.

No third-party scraping or redistributed copyrighted tiles — every asset is generated locally from your own DayZ files.

## Prerequisites

- **Node.js 20+**
- For `extract` mode: **DayZ** and **DayZ Tools** (free on Steam, AppID `830640`) installed locally.
- For `from-image` mode: only Node.js is required.

## Install

```bash
cd aegis-map-packer
npm install
```

## Usage

### 1. Inspect detected DayZ & DayZ Tools paths

```powershell
# Auto-detect via Steam registry & libraryfolders.vdf
node bin/aegis-map-packer.mjs inspect

# Validate custom installation paths before extracting
node bin/aegis-map-packer.mjs inspect `
  --dayz "E:\Games\Steam\steamapps\common\DayZ" `
  --tools "E:\Games\Steam\steamapps\common\DayZ Tools"
```

### 2. Build an Official Map Pack (Chernarus+, Livonia, Sakhal)

```powershell
# Chernarus+ (15360m, satellite + landmarks, default zoom 5)
node bin/aegis-map-packer.mjs extract --map chernarusplus --out ./dist

# Livonia (12800m, packs both satellite + topographic usermap + landmarks)
node bin/aegis-map-packer.mjs extract --map enoch --out ./dist

# Sakhal (15360m, packs both satellite + topographic usermap + landmarks)
node bin/aegis-map-packer.mjs extract --map sakhal --out ./dist
```

#### Common `extract` Option Combinations

```powershell
# High-detail zoom 6 (16384x16384, ~0.94 m/px) with higher WebP quality (90)
node bin/aegis-map-packer.mjs extract --map chernarusplus --max-zoom 6 --quality 90 --out ./dist

# Extract ONLY the topographic layer of Livonia (skip satellite to cut build time & zip size in half)
node bin/aegis-map-packer.mjs extract --map enoch --layers topo --out ./dist

# Extract ONLY satellite and keep the stitched full-res master PNG next to the zip
node bin/aegis-map-packer.mjs extract --map sakhal --layers sat --keep-master --out ./dist

# Fast lightweight preview pack (zoom 4, quality 75, ~5 MB)
node bin/aegis-map-packer.mjs extract --map chernarusplus --max-zoom 4 --quality 75 --out ./dist

# Explicit DayZ & DayZ Tools paths via CLI flags
node bin/aegis-map-packer.mjs extract --map chernarusplus `
  --dayz "C:\Program Files (x86)\Steam\steamapps\common\DayZ" `
  --tools "D:\SteamLibrary\steamapps\common\DayZ Tools" `
  --out ./dist

# Explicit paths via environment variables (great for repeated runs in one shell)
$env:DAYZ_PATH = "E:\SteamLibrary\steamapps\common\DayZ"
$env:DAYZ_TOOLS_PATH = "E:\SteamLibrary\steamapps\common\DayZ Tools"
node bin/aegis-map-packer.mjs extract --map chernarusplus --out ./dist
node bin/aegis-map-packer.mjs extract --map enoch --out ./dist
node bin/aegis-map-packer.mjs extract --map sakhal --out ./dist
```

### 3. Build a Custom Map Pack from Modded PBOs

```powershell
# Deer Isle (with custom version tag and world name aliases)
node bin/aegis-map-packer.mjs extract `
  --id deerisle `
  --name "Deer Isle" `
  --world-names "deerisle" `
  --world-size 16384 `
  --map-version 5.9 `
  --world-pbo "D:\SteamLibrary\steamapps\workshop\content\221100\1602372402\addons\deerisle.pbo" `
  --data-pbo "D:\SteamLibrary\steamapps\workshop\content\221100\1602372402\addons\deerisle_data.pbo" `
  --max-zoom 5 --out ./dist

# Namalsk (12800m, explicit tools path, keep stitched master PNG)
node bin/aegis-map-packer.mjs extract `
  --id namalsk `
  --name "Namalsk" `
  --world-size 12800 `
  --map-version 1.15 `
  --world-pbo "D:\Mods\@Namalsk Island\addons\ns_terrain.pbo" `
  --data-pbo "D:\Mods\@Namalsk Island\addons\ns_terrain_data.pbo" `
  --tools "D:\SteamLibrary\steamapps\common\DayZ Tools" `
  --keep-master --out ./dist
```

### 4. Build a Custom Map Pack from a Square PNG/JPG/WebP Image

No DayZ or DayZ Tools installation is required for `from-image`:

```powershell
# Dual-layer (topographic + satellite) with custom version tag and landmarks.json
node bin/aegis-map-packer.mjs from-image `
  --id deerisle `
  --name "Deer Isle" `
  --world-names "deerisle" `
  --world-size 16384 `
  --map-version 5.9 `
  --topo ./deerisle_topo.png `
  --sat ./deerisle_sat.png `
  --landmarks ./deerisle_landmarks.json `
  --max-zoom 5 --quality 85 --out ./dist

# Single-layer custom clan map (satellite only)
node bin/aegis-map-packer.mjs from-image `
  --id banov `
  --name "Banov" `
  --world-size 15360 `
  --sat ./banov_8192.png `
  --out ./dist
```

> **Important:** Source images for `from-image` must be square and cropped strictly to `[0..worldSizeMeters] × [0..worldSizeMeters]` with no margins or borders.

## CLI Options Reference

| Option                  | Commands                | Default                  | Description                                                                                 |
| :---------------------- | :---------------------- | :----------------------- | :------------------------------------------------------------------------------------------ |
| `--map <preset>`        | `extract`               | —                        | Official preset: `chernarusplus` (alias `chernarus`), `enoch` (alias `livonia`), `sakhal`.  |
| `--id <slug>`           | `extract`, `from-image` | preset id                | Map pack ID used for folder/file naming and manifest `id`.                                  |
| `--name <label>`        | `extract`, `from-image` | `--id`                   | Human-readable display name shown in Aegis.                                                 |
| `--world-names <csv>`   | `extract`, `from-image` | `--id`                   | Comma-separated DayZ mission world suffixes (`serverDZ.cfg` `template`) for auto-detection. |
| `--world-size <meters>` | `extract`, `from-image` | preset size              | Square world size in meters (e.g. `15360`, `12800`, `16384`).                               |
| `--dayz <dir>`          | `inspect`, `extract`    | auto / `DAYZ_PATH`       | Path to the DayZ client directory (must contain `Addons/`).                                 |
| `--tools <dir>`         | `inspect`, `extract`    | auto / `DAYZ_TOOLS_PATH` | Path to DayZ Tools (must contain `CfgConvert.exe`, `ImageToPAA.exe`, `BankRev.exe`).        |
| `--world-pbo <file>`    | `extract`               | preset                   | Path to the world PBO containing `config.bin` (`class Names` landmarks).                    |
| `--data-pbo <file>`     | `extract`               | preset                   | Path to the world data PBO containing `layers/s_*_lco.paa` (and optional `usermap/`).       |
| `--layers <csv>`        | `extract`               | all found                | Subset of layers to extract, e.g. `sat`, `topo`, or `sat,topo`.                             |
| `--topo <file>`         | `from-image`            | —                        | Path to a square topographic PNG/JPG/WebP master image.                                     |
| `--sat <file>`          | `from-image`            | —                        | Path to a square satellite PNG/JPG/WebP master image.                                       |
| `--landmarks <file>`    | `from-image`            | —                        | Optional path to a pre-built `landmarks.json`.                                              |
| `--map-version <ver>`   | `extract`, `from-image` | DayZ minor ver           | Custom version tag included in `manifest.json` and the `.zip` filename.                     |
| `--min-zoom <n>`        | `extract`, `from-image` | `0`                      | Lowest Leaflet zoom level (`2` = 1024px floor; skips generating lower zoom tiles).          |
| `--max-zoom <n>`        | `extract`, `from-image` | `5`                      | Highest Leaflet zoom level (`4` = 4096px, `5` = 8192px, `6` = 16384px).                     |
| `--quality <1-100>`     | `extract`, `from-image` | `82`                     | WebP encoding quality.                                                                      |
| `--out <dir>`           | `extract`, `from-image` | `./dist`                 | Output root directory (archives are saved to `<out>/<id>/<id>-<ver>-<datetime>.zip`).       |
| `--keep-master`         | `extract`               | `false`                  | Copy the stitched lossless master PNG(s) into `<out>/<id>/` alongside the `.zip`.           |

## Output Archive Format (`<out>/<id>/<id>-<version>-<YYYY-MM-DD_HH-mm-ss>.zip`)

Each build is saved inside a map-specific subfolder so repeated runs never overwrite older packs, e.g. `dist/chernarusplus/chernarusplus-1.30-2026-12-15_21-30-00.zip` (DayZ minor version is auto-detected from `DayZ_x64.exe`, or pass `--map-version` for custom maps):

```text
chernarusplus-1.30-2026-12-15_21-30-00.zip
├── manifest.json         # Map Pack schema v1 (id, worldNames, worldSizeMeters, layers, zoom, source.dayzVersion)
├── landmarks.json        # Town/POI names & exact [x, z] coordinates from CfgWorlds
└── tiles/
    ├── sat/0..5/{x}/{y}.webp
    └── topo/0..5/{x}/{y}.webp   # (when present)
```

### Path Resolution & Validation

Paths are resolved in order:

1. CLI flags (`--dayz`, `--tools`)
2. Environment variables (`DAYZ_PATH`, `DAYZ_TOOLS_PATH`)
3. Automatic Steam discovery via Windows Registry (`HKCU\Software\Valve\Steam`) + `libraryfolders.vdf`

Both paths are validated upfront before any extraction begins (`Addons/` for DayZ; `CfgConvert.exe`, `ImageToPAA.exe`, and `BankRev.exe` for DayZ Tools).

## Zoom Level Guide

|  `--max-zoom`   | Max resolution  | Detail (on 15.36 km map) | Approx. WebP size per layer |
| :-------------: | :-------------: | :----------------------: | :-------------------------: |
|       `4`       |  `4096 × 4096`  |       `3.75 m/px`        |           ~4–8 MB           |
| `5` _(default)_ |  `8192 × 8192`  |       `1.88 m/px`        |          ~12–22 MB          |
|       `6`       | `16384 × 16384` |       `0.94 m/px`        |          ~30–50 MB          |

## Building a Standalone Single Executable (`.exe`)

Requires **Node.js 25.5+ / 26+** (`node --build-sea`):

```powershell
npm install
npm run build:exe
```

This bundles all JavaScript with `esbuild`, embeds `sharp`'s native `.node`/`.dll` binaries inside the executable via Node SEA, and outputs a single standalone binary at `dist-bin/aegis-map-packer.exe`.

On first run on a target machine, the embedded native `sharp` binaries are cached once under `%LOCALAPPDATA%\aegis-map-packer\native\<hash>\` — no Node.js installation is required to run `aegis-map-packer.exe`:

```powershell
.\dist-bin\aegis-map-packer.exe inspect
.\dist-bin\aegis-map-packer.exe extract --map chernarusplus --out ./dist
```

## Related

- [Aegis Console](https://github.com/oleh-kazban/aegis-console) — Self-hosted web control panel for DayZ Dedicated Servers.

## License

This project is licensed under the [Aegis Non-Commercial License](LICENSE) — free for personal and non-commercial use; commercial use, resale, and paid hosting require prior written permission.
