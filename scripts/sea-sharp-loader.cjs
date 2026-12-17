'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const sea = require('node:sea');

if (!sea.isSea()) {
  throw new Error('sea-sharp-loader.cjs should only be loaded inside a Node SEA bundle.');
}

const manifest = JSON.parse(sea.getAsset('native-manifest.json', 'utf8'));
const baseCacheDir = process.env.LOCALAPPDATA || os.tmpdir();
const cacheDir = path.join(baseCacheDir, 'aegis-map-packer', 'native', manifest.hash);
fs.mkdirSync(cacheDir, { recursive: true });

for (const file of manifest.files) {
  const targetPath = path.join(cacheDir, file.name);
  let needsWrite = true;
  if (fs.existsSync(targetPath)) {
    try {
      const stat = fs.statSync(targetPath);
      if (stat.size === file.size) {
        needsWrite = false;
      }
    } catch {
      needsWrite = true;
    }
  }
  if (needsWrite) {
    const raw = Buffer.from(sea.getRawAsset(file.assetKey));
    const tmpPath = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, raw);
    try {
      fs.renameSync(tmpPath, targetPath);
    } catch {
      // Another concurrent process may have already written the cached file.
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
    }
  }
}

const addonPath = path.join(cacheDir, manifest.addon);
// Load native addon via native Node require (not bundled esbuild require)
const nativeRequire = createRequire(addonPath);
module.exports = nativeRequire(addonPath);
