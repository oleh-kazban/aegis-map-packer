#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { decompileConfigBin, discoverPaths, unpackPboWithBankRev } from '../src/dayz-tools.mjs';
import { parseLandmarksFromConfigCpp } from '../src/landmarks.mjs';
import { buildMapPackZip } from '../src/packer.mjs';
import { extractPboEntries, indexPbo } from '../src/pbo.mjs';
import { OFFICIAL_PRESETS, resolvePreset } from '../src/presets.mjs';
import { discoverDataPboLayers, stitchPboLayerToMasterPng } from '../src/stitcher.mjs';
import { sliceImageToWebpTiles } from '../src/tiler.mjs';

const HELP = `
aegis-map-packer — Build Aegis DayZ Map Pack (.zip) archives

COMMANDS:
  inspect       Detect local DayZ / DayZ Tools paths and inspect available official map PBOs
  extract       Extract landmarks + satellite/topo tiles directly from DayZ PBOs -> <id>.zip
  from-image    Slice one or more square PNG/WebP map images into an Aegis Map Pack -> <id>.zip

EXAMPLES:
  # 1. Check detected DayZ & DayZ Tools paths
  node bin/aegis-map-packer.mjs inspect

  # 2. Build Chernarus+ Map Pack (auto-detects DayZ & DayZ Tools)
  node bin/aegis-map-packer.mjs extract --map chernarusplus --max-zoom 5 --out ./dist

  # 3. Build Livonia or Sakhal with explicit paths
  node bin/aegis-map-packer.mjs extract --map enoch --dayz "C:/Program Files (x86)/Steam/steamapps/common/DayZ" --tools "D:/SteamLibrary/steamapps/common/DayZ Tools"

  # 4. Build from a custom modded map's PBOs
  node bin/aegis-map-packer.mjs extract --id deerisle --name "Deer Isle" --world-size 16384 --world-pbo "path/to/deerisle.pbo" --data-pbo "path/to/deerisle_data.pbo"

  # 5. Build from a single high-res PNG/JPG/WebP image
  node bin/aegis-map-packer.mjs from-image --id deerisle --name "Deer Isle" --world-size 16384 --topo ./deerisle_topo.png --sat ./deerisle_sat.png --out ./dist

OPTIONS:
  --map <name>          Official preset: chernarusplus | enoch (livonia) | sakhal
  --id <id>             Map pack ID (lowercase slug, e.g. deerisle)
  --name <label>        Display name (e.g. "Deer Isle")
  --world-names <csv>   Comma-separated DayZ world names for auto-detection (defaults to --id)
  --world-size <meters> Square world size in meters (e.g. 15360, 12800, 16384)
  --dayz <dir>          Path to DayZ client install (auto-detected via Steam if omitted)
  --tools <dir>         Path to DayZ Tools install (auto-detected via Steam if omitted)
  --world-pbo <file>    Path to world PBO containing config.bin (for custom PBO extract)
  --data-pbo <file>     Path to world data PBO containing layers/s_*_lco.paa
  --layers <csv>        Filter layers to extract (e.g. sat,topo; default: all available)
  --topo <file>         Topographic master PNG/JPG/WebP (for from-image)
  --sat <file>          Satellite master PNG/JPG/WebP (for from-image)
  --landmarks <file>    Optional pre-built landmarks.json (for from-image)
  --min-zoom <n>        Min Leaflet zoom level (default: 0; e.g. 2 => 1024px floor)
  --max-zoom <n>        Max Leaflet zoom level (default: 5 => 8192px; 6 => 16384px)
  --quality <1-100>     WebP quality (default: 82)
  --map-version <ver>   Optional custom map version tag (e.g. 5.9; defaults to DayZ minor version)
  --out <dir>           Output directory (default: ./dist)
  --keep-master         Save stitched master PNG(s) next to the .zip
`;

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

function formatFileTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`,
  ].join('_');
}

function sanitizeVersionTag(ver) {
  return String(ver)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveArchivePath(outDir, id, versionTag) {
  const mapOutDir = path.join(outDir, id);
  const safeVer = versionTag ? sanitizeVersionTag(versionTag) : '';
  const fileName = safeVer
    ? `${id}-${safeVer}-${formatFileTimestamp()}.zip`
    : `${id}-${formatFileTimestamp()}.zip`;
  return { mapOutDir, outZipPath: path.join(mapOutDir, fileName) };
}

function progressLine(label, done, total) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 100;
  process.stdout.write(`\r  ${label}: ${done}/${total} (${pct}%)   `);
  if (done >= total) process.stdout.write('\n');
}

function extractLandmarksFromWorldPbos(worldPbos, cfgConvertBin, bankRevBin, workDir) {
  const lmDir = path.join(workDir, 'landmarks');
  fs.mkdirSync(lmDir, { recursive: true });

  for (const pboPath of worldPbos) {
    if (!fs.existsSync(pboPath)) continue;
    const index = indexPbo(pboPath);
    const cfgEntry = index.entries.find((e) => /(?:^|[\\/])config\.bin$/i.test(e.name));
    if (!cfgEntry) continue;

    let binFilePath;
    if (cfgEntry.packing === 0) {
      const [extracted] = extractPboEntries(pboPath, [cfgEntry], lmDir, () => 'config.bin');
      binFilePath = extracted.filePath;
    } else {
      const unpackedDir = path.join(lmDir, 'unpacked');
      unpackPboWithBankRev(bankRevBin, pboPath, unpackedDir);
      const subDir = path.join(unpackedDir, path.basename(pboPath, '.pbo'));
      binFilePath = path.join(subDir, cfgEntry.name);
    }

    const txtPath = path.join(lmDir, `${path.basename(pboPath, '.pbo')}_config.cpp`);
    const cpp = decompileConfigBin(cfgConvertBin, binFilePath, txtPath);
    const landmarks = parseLandmarksFromConfigCpp(cpp);
    if (landmarks.length > 0) {
      return { landmarks, sourcePbo: pboPath };
    }
  }

  return { landmarks: [], sourcePbo: null };
}

async function cmdInspect(values) {
  const paths = discoverPaths({ dayzPath: values.dayz, toolsPath: values.tools });
  log(`DayZ Tools : ${paths.toolsPath}`);
  log(`DayZ Client: ${paths.dayzPath ?? '(not found — pass --dayz)'}`);
  if (paths.dayzVersion) {
    log(`DayZ Ver.  : ${paths.dayzVersion.full} (${paths.dayzVersion.short})`);
  }
  if (!paths.dayzPath) return;

  log('\nOfficial map PBOs:');
  for (const preset of Object.values(OFFICIAL_PRESETS)) {
    const dataPbo = path.join(paths.dayzPath, preset.dataPbo);
    if (!fs.existsSync(dataPbo)) {
      log(`  - ${preset.id} (${preset.displayName}): NOT FOUND (${preset.dataPbo})`);
      continue;
    }
    const { layers } = discoverDataPboLayers(dataPbo);
    const layerSummary = layers
      .map((l) => `${l.id} (${l.gridX}x${l.gridY}, ${l.tiles.length} tiles)`)
      .join(', ');
    log(`  - ${preset.id} (${preset.displayName}, ${preset.worldSizeMeters}m): ${layerSummary}`);
  }
}

function parseZoomRange(values) {
  const minZoom = Number(values['min-zoom'] ?? 0);
  const maxZoom = Number(values['max-zoom'] ?? 5);
  if (!Number.isInteger(minZoom) || minZoom < 0 || minZoom > 10) {
    throw new Error(`Invalid --min-zoom "${values['min-zoom']}". Must be an integer from 0 to 10.`);
  }
  if (!Number.isInteger(maxZoom) || maxZoom < 0 || maxZoom > 10) {
    throw new Error(`Invalid --max-zoom "${values['max-zoom']}". Must be an integer from 0 to 10.`);
  }
  if (minZoom > maxZoom) {
    throw new Error(`--min-zoom (${minZoom}) cannot be greater than --max-zoom (${maxZoom}).`);
  }
  return { minZoom, maxZoom };
}

async function cmdExtract(values) {
  const paths = discoverPaths({
    dayzPath: values.dayz,
    toolsPath: values.tools,
    requireDayz: Boolean(values.map),
  });
  const { minZoom, maxZoom } = parseZoomRange(values);
  const quality = Number(values.quality ?? 82);
  const outDir = path.resolve(values.out ?? './dist');
  const layerFilter = values.layers
    ? new Set(values.layers.split(',').map((s) => s.trim().toLowerCase()))
    : null;

  let id;
  let displayName;
  let worldNames;
  let worldSizeMeters;
  let worldPbos;
  let dataPbo;

  if (values.map) {
    const preset = resolvePreset(values.map);
    if (!preset) {
      throw new Error(`Unknown preset "${values.map}". Valid: chernarusplus, enoch (livonia), sakhal`);
    }
    if (!paths.dayzPath) {
      throw new Error('DayZ client install not found. Pass --dayz "<path-to-DayZ>".');
    }
    id = preset.id;
    displayName = preset.displayName;
    worldNames = preset.worldNames;
    worldSizeMeters = Number(values['world-size'] ?? preset.worldSizeMeters);
    worldPbos = preset.worldPbos.map((rel) => path.join(paths.dayzPath, rel));
    dataPbo = path.join(paths.dayzPath, preset.dataPbo);
  } else {
    id = values.id;
    displayName = values.name ?? id;
    worldSizeMeters = Number(values['world-size']);
    worldNames = values['world-names']
      ? values['world-names'].split(',').map((s) => s.trim().toLowerCase())
      : [id];
    worldPbos = values['world-pbo'] ? [path.resolve(values['world-pbo'])] : [];
    dataPbo = values['data-pbo'] ? path.resolve(values['data-pbo']) : null;

    if (!id || !worldSizeMeters || !dataPbo) {
      throw new Error('Custom extract requires --id, --world-size, and --data-pbo.');
    }
  }

  if (!fs.existsSync(dataPbo)) {
    throw new Error(`Data PBO not found: ${dataPbo}`);
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-map-${id}-`));
  const stagingDir = path.join(workDir, 'staging');
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    log(`Building Aegis Map Pack: ${displayName} (${id}, ${worldSizeMeters}m, zoom=${minZoom}..${maxZoom})`);

    // 1. Landmarks
    log('1/4 Extracting landmarks from world config.bin...');
    const { landmarks, sourcePbo } = extractLandmarksFromWorldPbos(
      worldPbos,
      paths.bins.cfgConvert,
      paths.bins.bankRev,
      workDir,
    );
    log(
      landmarks.length > 0
        ? `  Found ${landmarks.length} landmarks from ${path.basename(sourcePbo)}`
        : '  No class Names landmarks found (continuing without landmarks.json)',
    );

    // 2. Discover layers in data PBO
    log('2/4 Inspecting data PBO layers...');
    const { layers: availableLayers, sampleRvmat } = discoverDataPboLayers(dataPbo);
    const selectedLayers = layerFilter
      ? availableLayers.filter((l) => layerFilter.has(l.id))
      : availableLayers;

    if (selectedLayers.length === 0) {
      throw new Error(`No matching tile layers found in ${dataPbo}`);
    }

    const manifestLayers = [];
    for (const layer of selectedLayers) {
      log(`3/4 Stitching layer "${layer.id}" (${layer.gridX}x${layer.gridY} tiles)...`);
      const stitched = await stitchPboLayerToMasterPng({
        dataPboPath: dataPbo,
        layer,
        sampleRvmat,
        worldSizeMeters,
        bins: paths.bins,
        workDir,
        onProgress: (phase, done, total) => {
          progressLine(phase === 'decode' ? 'Decoding PAA -> PNG' : 'Stitching rows', done, total);
        },
      });
      log(
        `  Master ${layer.id}: ${stitched.width}x${stitched.height}px (tile=${stitched.tilePx}px, overlap=${stitched.overlapPx}px)`,
      );

      if (values['keep-master']) {
        const mapOutDir = path.join(outDir, id);
        fs.mkdirSync(mapOutDir, { recursive: true });
        fs.copyFileSync(stitched.masterPath, path.join(mapOutDir, `${id}_${layer.id}_master.png`));
      }

      log(`  Slicing "${layer.id}" into 256x256 WebP tiles (z=${minZoom}..${maxZoom})...`);
      const tileOutDir = path.join(stagingDir, 'tiles', layer.id);
      const tiled = await sliceImageToWebpTiles({
        sourceImagePath: stitched.masterPath,
        outDir: tileOutDir,
        tileSize: 256,
        minZoom,
        maxZoom,
        quality,
        onProgress: (done, total, z) => progressLine(`WebP tiles (z=${z})`, done, total),
      });
      log(`  Wrote ${tiled.totalTiles} WebP tiles for layer "${layer.id}"`);

      manifestLayers.push({
        id: layer.id,
        label: layer.label,
        default: layer.id === 'topo' || selectedLayers.length === 1,
      });
    }

    // Ensure exactly one default layer
    if (!manifestLayers.some((l) => l.default) && manifestLayers.length > 0) {
      manifestLayers[0].default = true;
    }

    // 4. Pack zip
    log('4/4 Packing Map Pack archive...');
    const source = {};
    if (paths.dayzVersion) {
      source.dayzVersion = paths.dayzVersion.full;
      source.dayzMinorVersion = paths.dayzVersion.short;
    }
    if (values['map-version']) {
      source.mapVersion = values['map-version'];
    }

    const manifest = {
      schemaVersion: 1,
      id,
      displayName,
      worldNames,
      worldSizeMeters,
      tileSize: 256,
      minZoom,
      maxZoom,
      layers: manifestLayers,
      ...(Object.keys(source).length > 0 ? { source } : {}),
      generatedAt: new Date().toISOString(),
      generator: 'aegis-map-packer/0.1.0',
    };

    const versionTag = values['map-version'] ?? paths.dayzVersion?.short ?? null;
    const { outZipPath } = resolveArchivePath(outDir, id, versionTag);
    const packed = await buildMapPackZip({ stagingDir, outZipPath, manifest, landmarks });
    const sizeMb = (packed.bytes / (1024 * 1024)).toFixed(2);
    log(`\nDone! Created ${packed.outZipPath} (${sizeMb} MB)`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function cmdFromImage(values) {
  const id = values.id;
  const displayName = values.name ?? id;
  const worldSizeMeters = Number(values['world-size']);
  const { minZoom, maxZoom } = parseZoomRange(values);
  const quality = Number(values.quality ?? 82);
  const outDir = path.resolve(values.out ?? './dist');
  const worldNames = values['world-names']
    ? values['world-names'].split(',').map((s) => s.trim().toLowerCase())
    : [id];

  const inputLayers = [];
  if (values.topo) inputLayers.push({ id: 'topo', label: 'Topographic', file: path.resolve(values.topo) });
  if (values.sat) inputLayers.push({ id: 'sat', label: 'Satellite', file: path.resolve(values.sat) });

  if (!id || !worldSizeMeters || inputLayers.length === 0) {
    throw new Error('from-image requires --id, --world-size, and at least one of --topo or --sat.');
  }

  let landmarks = [];
  if (values.landmarks) {
    landmarks = JSON.parse(fs.readFileSync(path.resolve(values.landmarks), 'utf8'));
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-map-${id}-`));
  const stagingDir = path.join(workDir, 'staging');
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    const manifestLayers = [];
    for (let i = 0; i < inputLayers.length; i++) {
      const layer = inputLayers[i];
      log(`Slicing "${layer.id}" from ${layer.file} (z=${minZoom}..${maxZoom})...`);
      const tiled = await sliceImageToWebpTiles({
        sourceImagePath: layer.file,
        outDir: path.join(stagingDir, 'tiles', layer.id),
        tileSize: 256,
        minZoom,
        maxZoom,
        quality,
        onProgress: (done, total, z) => progressLine(`WebP tiles (z=${z})`, done, total),
      });
      log(`  Wrote ${tiled.totalTiles} WebP tiles (${tiled.sourceWidth}x${tiled.sourceHeight}px source)`);
      manifestLayers.push({ id: layer.id, label: layer.label, default: i === 0 });
    }

    const manifest = {
      schemaVersion: 1,
      id,
      displayName,
      worldNames,
      worldSizeMeters,
      tileSize: 256,
      minZoom,
      maxZoom,
      layers: manifestLayers,
      ...(values['map-version'] ? { source: { mapVersion: values['map-version'] } } : {}),
      generatedAt: new Date().toISOString(),
      generator: 'aegis-map-packer/0.1.0',
    };

    const { outZipPath } = resolveArchivePath(outDir, id, values['map-version'] ?? null);
    const packed = await buildMapPackZip({ stagingDir, outZipPath, manifest, landmarks });
    const sizeMb = (packed.bytes / (1024 * 1024)).toFixed(2);
    log(`\nDone! Created ${packed.outZipPath} (${sizeMb} MB)`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '-h' || command === '--help') {
    log(HELP.trim());
    return;
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      map: { type: 'string' },
      id: { type: 'string' },
      name: { type: 'string' },
      'world-names': { type: 'string' },
      'world-size': { type: 'string' },
      dayz: { type: 'string' },
      tools: { type: 'string' },
      'world-pbo': { type: 'string' },
      'data-pbo': { type: 'string' },
      layers: { type: 'string' },
      topo: { type: 'string' },
      sat: { type: 'string' },
      landmarks: { type: 'string' },
      'min-zoom': { type: 'string' },
      'max-zoom': { type: 'string' },
      quality: { type: 'string' },
      'map-version': { type: 'string' },
      out: { type: 'string' },
      'keep-master': { type: 'boolean', default: false },
    },
    strict: true,
  });

  if (command === 'inspect') {
    await cmdInspect(values);
  } else if (command === 'extract') {
    await cmdExtract(values);
  } else if (command === 'from-image') {
    await cmdFromImage(values);
  } else {
    throw new Error(`Unknown command "${command}". Run with --help for usage.`);
  }
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
