import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const outBinDir = path.join(rootDir, 'dist-bin');

const platformArch = `${process.platform}-${process.arch}`;
const sharpNativeDir = path.join(rootDir, 'node_modules', '@img', `sharp-${platformArch}`, 'lib');

if (!fs.existsSync(sharpNativeDir)) {
  throw new Error(
    `Could not find sharp native binaries at ${sharpNativeDir}. Run "npm install" first.`,
  );
}

fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(outBinDir, { recursive: true });

// 1. Discover native .dll / .node files for sharp and compute cache hash
const nativeFiles = fs
  .readdirSync(sharpNativeDir)
  .filter((name) => name.endsWith('.dll') || name.endsWith('.node') || name.endsWith('.so') || name.endsWith('.dylib'))
  .sort();

const addonFile = nativeFiles.find((name) => name.endsWith('.node'));
if (!addonFile) {
  throw new Error(`No .node addon found in ${sharpNativeDir}`);
}

const hasher = crypto.createHash('sha256');
const assets = {};
const manifestFiles = [];

for (const name of nativeFiles) {
  const fullPath = path.join(sharpNativeDir, name);
  const buf = fs.readFileSync(fullPath);
  hasher.update(name);
  hasher.update(buf);
  const assetKey = `sharp/${name}`;
  assets[assetKey] = fullPath;
  manifestFiles.push({ name, assetKey, size: buf.length });
}

const nativeHash = hasher.digest('hex').slice(0, 12);
const nativeManifestPath = path.join(buildDir, 'native-manifest.json');
fs.writeFileSync(
  nativeManifestPath,
  JSON.stringify({ hash: nativeHash, addon: addonFile, files: manifestFiles }, null, 2),
  'utf8',
);
assets['native-manifest.json'] = nativeManifestPath;

// 2. Bundle CLI + JS dependencies into a single CJS file, swapping sharp/lib/sharp.js -> SEA loader
const bundlePath = path.join(buildDir, 'bundle.cjs');
const seaSharpLoaderPath = path.join(__dirname, 'sea-sharp-loader.cjs');

console.log('1/2 Bundling JavaScript with esbuild...');
await esbuild.build({
  entryPoints: [path.join(rootDir, 'bin', 'aegis-map-packer.mjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: bundlePath,
  plugins: [
    {
      name: 'sea-sharp-loader',
      setup(build) {
        build.onResolve({ filter: /^\.\/sharp$/ }, (args) => {
          if (args.importer.replace(/\\/g, '/').endsWith('/node_modules/sharp/lib/constructor.js') ||
              args.importer.replace(/\\/g, '/').includes('/node_modules/sharp/lib/')) {
            return { path: seaSharpLoaderPath };
          }
          return null;
        });
      },
    },
  ],
});

// 3. Build single executable using Node's native --build-sea
const exeName = process.platform === 'win32' ? 'aegis-map-packer.exe' : 'aegis-map-packer';
const outputExePath = path.join(outBinDir, exeName);
const seaConfigPath = path.join(buildDir, 'sea-config.json');

const seaConfig = {
  main: bundlePath,
  output: outputExePath,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets,
};

fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');

console.log(`2/2 Building single executable via "node --build-sea" (${nativeFiles.length} native sharp assets embedded)...`);
execFileSync(process.execPath, ['--build-sea', seaConfigPath], {
  cwd: rootDir,
  stdio: 'inherit',
});

const exeSizeMb = (fs.statSync(outputExePath).size / (1024 * 1024)).toFixed(1);
console.log(`\nDone! Standalone executable created: ${outputExePath} (${exeSizeMb} MB)`);
