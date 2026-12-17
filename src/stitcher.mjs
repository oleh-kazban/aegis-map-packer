import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

import { convertPaaToPng, decompileConfigBin } from './dayz-tools.mjs';
import { extractPboEntries, indexPbo } from './pbo.mjs';

const LAYER_PREFIXES = [
  { id: 'sat', label: 'Satellite', regex: /(?:^|[\\/])layers[\\/]s_(\d+)_(\d+)_lco\.paa$/i },
  { id: 'topo', label: 'Topographic', regex: /(?:^|[\\/])usermap[\\/]s_(\d+)_(\d+)_lco\.paa$/i },
];

/**
 * Inspects a DayZ world *_data.pbo to find available tile layers (`sat`, `topo`)
 * and any sample `p_000-000_*.rvmat` for uvTransform overlap detection.
 */
export function discoverDataPboLayers(dataPboPath) {
  const index = indexPbo(dataPboPath);
  const layers = [];

  for (const def of LAYER_PREFIXES) {
    const tiles = [];
    let maxX = -1;
    let maxY = -1;
    for (const entry of index.entries) {
      const m = def.regex.exec(entry.name);
      if (!m) continue;
      const x = Number(m[1]);
      const y = Number(m[2]);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      tiles.push({ x, y, entry });
    }
    if (tiles.length > 0) {
      layers.push({
        id: def.id,
        label: def.label,
        gridX: maxX + 1,
        gridY: maxY + 1,
        tiles,
      });
    }
  }

  const sampleRvmat = index.entries.find((e) => /(?:^|[\\/])layers[\\/]p_000-000_.*\.rvmat$/i.test(e.name));
  return { layers, sampleRvmat };
}

/**
 * Parses `TexGen3.uvTransform` from a decompiled `p_000-000_*.rvmat` to extract
 * `uvAside` (1 / tileMeters) and `uvPosX` (overlapPx / tilePx).
 */
export function parseRvmatUvTransform(rvmatText) {
  const texGen3 = /\bclass\s+TexGen3\b[\s\S]*?\bclass\s+uvTransform\s*\{([^}]*)\}/m.exec(rvmatText);
  if (!texGen3) return null;

  const block = texGen3[1];
  const asideMatch = /aside\[\]\s*=\s*\{\s*([-0-9.eE+]+)/.exec(block);
  const posMatch = /pos\[\]\s*=\s*\{\s*([-0-9.eE+]+)\s*,\s*([-0-9.eE+]+)/.exec(block);
  if (!asideMatch || !posMatch) return null;

  return {
    asideX: Number(asideMatch[1]),
    posX: Number(posMatch[1]),
    posY: Number(posMatch[2]),
  };
}

/**
 * Extracts, decodes (.paa -> .png via ImageToPAA.exe), crops overlap margins,
 * and stitches a single DayZ tile layer into a lossless square master PNG on disk.
 */
export async function stitchPboLayerToMasterPng({
  dataPboPath,
  layer,
  sampleRvmat,
  worldSizeMeters,
  bins,
  workDir,
  onProgress,
}) {
  const layerWorkDir = path.join(workDir, `layer_${layer.id}`);
  const paaDir = path.join(layerWorkDir, 'paa');
  const pngDir = path.join(layerWorkDir, 'png');
  const stripsDir = path.join(layerWorkDir, 'strips');
  fs.mkdirSync(paaDir, { recursive: true });
  fs.mkdirSync(pngDir, { recursive: true });
  fs.mkdirSync(stripsDir, { recursive: true });

  // 1. Extract only this layer's s_XXX_YYY_lco.paa entries from the PBO
  extractPboEntries(
    dataPboPath,
    layer.tiles.map((t) => t.entry),
    paaDir,
    (rel) => path.basename(rel),
  );

  // 2. Determine tile dimensions & overlap
  let uvTransform = null;
  if (sampleRvmat && layer.id === 'sat') {
    const rvmatDir = path.join(layerWorkDir, 'rvmat');
    const [extractedRvmat] = extractPboEntries(dataPboPath, [sampleRvmat], rvmatDir, (rel) =>
      path.basename(rel),
    );
    const txtPath = path.join(rvmatDir, 'sample.rvmat.txt');
    const rvmatText = decompileConfigBin(bins.cfgConvert, extractedRvmat.filePath, txtPath);
    uvTransform = parseRvmatUvTransform(rvmatText);
  }

  // 3. Convert .paa -> .png in parallel using official ImageToPAA.exe
  const concurrency = Math.max(2, Math.min(os.cpus().length, 8));
  let converted = 0;
  let cursor = 0;

  const tileItems = layer.tiles.map((t) => {
    const base = path.basename(t.entry.name.replace(/\\/g, '/'));
    const paaPath = path.join(paaDir, base);
    const pngPath = path.join(pngDir, `${t.x}_${t.y}.png`);
    return { ...t, paaPath, pngPath };
  });

  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < tileItems.length) {
      const item = tileItems[cursor++];
      await convertPaaToPng(bins.imageToPaa, item.paaPath, item.pngPath);
      converted++;
      if (onProgress && (converted % 32 === 0 || converted === tileItems.length)) {
        onProgress('decode', converted, tileItems.length);
      }
    }
  });
  await Promise.all(workers);

  // 4. Inspect first decoded PNG to get exact tile pixel size
  const firstTile = tileItems[0];
  const tileMeta = await sharp(firstTile.pngPath).metadata();
  const tilePx = tileMeta.width;
  if (!tilePx || tileMeta.width !== tileMeta.height) {
    throw new Error(`Unexpected tile dimensions ${tileMeta.width}x${tileMeta.height} for ${firstTile.pngPath}`);
  }

  // Compute overlap pixels (typically 16 px on 512 px tiles).
  // For `usermap` (topo), tiles also use standard 16 px overlap on 512 px grids in DayZ.
  let overlapPx = Math.round(tilePx * 0.03125); // 16 px for 512 px tile
  if (uvTransform && uvTransform.posX > 0 && uvTransform.posX < 0.25) {
    overlapPx = Math.round(uvTransform.posX * tilePx);
  }
  const stridePx = tilePx - overlapPx * 2;
  const fullWidth = layer.gridX * stridePx;
  const fullHeight = layer.gridY * stridePx;

  // Build lookup map by (x, y)
  const tileMap = new Map();
  for (const item of tileItems) {
    tileMap.set(`${item.x}_${item.y}`, item.pngPath);
  }

  // 5. Stitch row-by-row into horizontal strips (keeps peak RAM low)
  const stripPaths = [];
  for (let y = 0; y < layer.gridY; y++) {
    const composites = [];
    for (let x = 0; x < layer.gridX; x++) {
      const pngPath = tileMap.get(`${x}_${y}`);
      if (!pngPath) continue;
      const cropped = await sharp(pngPath)
        .extract({ left: overlapPx, top: overlapPx, width: stridePx, height: stridePx })
        .toBuffer();
      composites.push({ input: cropped, left: x * stridePx, top: 0 });
    }

    const stripPath = path.join(stripsDir, `row_${String(y).padStart(3, '0')}.png`);
    await sharp({
      create: {
        width: fullWidth,
        height: stridePx,
        channels: 4,
        background: { r: 18, g: 24, b: 32, alpha: 1 },
      },
      limitInputPixels: false,
    })
      .composite(composites)
      .png({ compressionLevel: 1 })
      .toFile(stripPath);

    stripPaths.push({ y, stripPath });
    if (onProgress) {
      onProgress('stitch', y + 1, layer.gridY);
    }
  }

  // 6. Combine row strips into the master PNG, clamping to exact square worldSize if needed
  let targetSizePx = Math.min(fullWidth, fullHeight);
  if (uvTransform && uvTransform.asideX > 0 && worldSizeMeters > 0) {
    const pxPerMeter = tilePx * uvTransform.asideX;
    const exactWorldPx = Math.round(worldSizeMeters * pxPerMeter);
    if (exactWorldPx > 0 && exactWorldPx <= targetSizePx) {
      targetSizePx = exactWorldPx;
    }
  }

  const masterPath = path.join(layerWorkDir, `master_${layer.id}.png`);
  const composed = sharp({
    create: {
      width: fullWidth,
      height: fullHeight,
      channels: 4,
      background: { r: 18, g: 24, b: 32, alpha: 1 },
    },
    limitInputPixels: false,
  }).composite(stripPaths.map((s) => ({ input: s.stripPath, left: 0, top: s.y * stridePx })));

  if (targetSizePx < fullWidth || targetSizePx < fullHeight) {
    // Write full first, then extract exact [0, 0, targetSizePx, targetSizePx] (North-West anchored)
    const rawMaster = path.join(layerWorkDir, `master_${layer.id}_raw.png`);
    await composed.png({ compressionLevel: 1 }).toFile(rawMaster);
    await sharp(rawMaster, { limitInputPixels: false })
      .extract({ left: 0, top: 0, width: targetSizePx, height: targetSizePx })
      .png({ compressionLevel: 1 })
      .toFile(masterPath);
    fs.unlinkSync(rawMaster);
  } else {
    await composed.png({ compressionLevel: 1 }).toFile(masterPath);
  }

  return {
    masterPath,
    width: targetSizePx,
    height: targetSizePx,
    tilePx,
    overlapPx,
    stridePx,
  };
}
