import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Slices a square master map image into a 256x256 WebP tile pyramid
 * at `<outDir>/<z>/<x>/<y>.webp` for zoom levels `minZoom..maxZoom`.
 */
export async function sliceImageToWebpTiles({
  sourceImagePath,
  outDir,
  tileSize = 256,
  minZoom = 0,
  maxZoom = 5,
  quality = 82,
  onProgress,
}) {
  const meta = await sharp(sourceImagePath, { limitInputPixels: false }).metadata();
  if (!meta.width || !meta.height) {
    throw new Error(`Could not read dimensions of ${sourceImagePath}`);
  }
  if (meta.width !== meta.height) {
    throw new Error(
      `Source map image must be square (got ${meta.width}x${meta.height}). Crop it strictly to [0..worldSizeMeters].`,
    );
  }

  let totalTiles = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const grid = 1 << z;
    totalTiles += grid * grid;
  }

  let done = 0;
  const concurrency = Math.max(2, Math.min(os.cpus().length, 8));

  for (let z = minZoom; z <= maxZoom; z++) {
    const grid = 1 << z;
    const zoomPx = grid * tileSize;

    // Resize once per zoom level into an uncompressed raw buffer (or PNG temp for very large zooms)
    // For z <= 5 (<= 8192px, ~256 MB RGBA) a raw buffer in memory is super fast.
    // For z >= 6 (16384px, ~1 GB RGBA), write a temporary lossless PNG to avoid RAM spikes.
    const useTempFile = zoomPx > 8192;
    const tempLevelPath = path.join(outDir, `_zoom_${z}.png`);

    let levelSource;
    if (useTempFile) {
      fs.mkdirSync(outDir, { recursive: true });
      await sharp(sourceImagePath, { limitInputPixels: false })
        .resize(zoomPx, zoomPx, { kernel: sharp.kernel.lanczos3 })
        .png({ compressionLevel: 1 })
        .toFile(tempLevelPath);
      levelSource = tempLevelPath;
    } else {
      const rawBuf = await sharp(sourceImagePath, { limitInputPixels: false })
        .resize(zoomPx, zoomPx, { kernel: sharp.kernel.lanczos3 })
        .ensureAlpha()
        .raw()
        .toBuffer();
      levelSource = {
        input: rawBuf,
        raw: { width: zoomPx, height: zoomPx, channels: 4 },
      };
    }

    const tasks = [];
    for (let x = 0; x < grid; x++) {
      const colDir = path.join(outDir, String(z), String(x));
      fs.mkdirSync(colDir, { recursive: true });
      for (let y = 0; y < grid; y++) {
        tasks.push({ x, y, target: path.join(colDir, `${y}.webp`) });
      }
    }

    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor++];
        const pipeline = useTempFile
          ? sharp(levelSource, { limitInputPixels: false })
          : sharp(levelSource.input, { raw: levelSource.raw, limitInputPixels: false });

        await pipeline
          .extract({
            left: task.x * tileSize,
            top: task.y * tileSize,
            width: tileSize,
            height: tileSize,
          })
          .webp({ quality })
          .toFile(task.target);

        done++;
        if (onProgress && (done % 32 === 0 || done === totalTiles)) {
          onProgress(done, totalTiles, z);
        }
      }
    });

    await Promise.all(workers);

    if (useTempFile && fs.existsSync(tempLevelPath)) {
      fs.unlinkSync(tempLevelPath);
    }
  }

  return { totalTiles, sourceWidth: meta.width, sourceHeight: meta.height };
}
