import archiver from 'archiver';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Writes `manifest.json`, optional `landmarks.json`, and packs the staged directory
 * into an Aegis-compatible `<id>.zip` Map Pack archive.
 */
export async function buildMapPackZip({
  stagingDir,
  outZipPath,
  manifest,
  landmarks,
}) {
  fs.mkdirSync(stagingDir, { recursive: true });
  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });

  fs.writeFileSync(
    path.join(stagingDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );

  if (landmarks && landmarks.length > 0) {
    fs.writeFileSync(
      path.join(stagingDir, 'landmarks.json'),
      JSON.stringify(landmarks, null, 2) + '\n',
      'utf8',
    );
  }

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outZipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });

    output.on('close', () => {
      resolve({ outZipPath, bytes: archive.pointer() });
    });
    archive.on('error', reject);
    output.on('error', reject);

    archive.pipe(output);
    archive.directory(stagingDir, false);
    archive.finalize();
  });
}
