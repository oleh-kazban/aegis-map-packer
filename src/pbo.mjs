import fs from 'node:fs';
import path from 'node:path';

const VERS_PACKING = 0x56657273; // 'sreV' little-endian ('Vers')

/**
 * Pure-JS PBO reader that indexes entries from the archive header and extracts
 * only the requested files — avoiding unpacking 10,000+ unrelated assets.
 */
export function indexPbo(pboPath) {
  const fd = fs.openSync(pboPath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    // PBO headers are typically < 2 MB; cap at 16 MB for very large modded PBOs.
    const probeSize = Math.min(stat.size, 16 * 1024 * 1024);
    const buf = Buffer.alloc(probeSize);
    fs.readSync(fd, buf, 0, probeSize, 0);

    let pos = 0;
    const readCString = () => {
      const end = buf.indexOf(0, pos);
      if (end === -1) {
        throw new Error(`Malformed PBO header (unterminated string) in ${pboPath}`);
      }
      const str = buf.toString('utf8', pos, end);
      pos = end + 1;
      return str;
    };

    const properties = {};
    const rawEntries = [];

    while (pos < probeSize) {
      const name = readCString();
      const packing = buf.readUInt32LE(pos);
      const origSize = buf.readUInt32LE(pos + 4);
      // reserved (4 bytes) + timestamp (4 bytes)
      const dataSize = buf.readUInt32LE(pos + 16);
      pos += 20;

      if (packing === VERS_PACKING) {
        while (true) {
          const key = readCString();
          if (key.length === 0) break;
          const value = readCString();
          properties[key] = value;
        }
        continue;
      }

      if (name.length === 0 && dataSize === 0) {
        break;
      }

      rawEntries.push({ name, packing, origSize, dataSize });
    }

    let offset = pos;
    const entries = rawEntries.map((e) => {
      const entry = { ...e, offset };
      offset += e.dataSize;
      return entry;
    });

    return { pboPath, properties, entries };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Reads the raw bytes of a single PBO entry.
 * Throws if the entry is LZSS-packed (packing === 0x43707273) so caller can fall back to BankRev.
 */
export function readPboEntry(pboPath, entry) {
  if (entry.packing !== 0) {
    throw new Error(
      `Entry "${entry.name}" in ${path.basename(pboPath)} uses packing 0x${entry.packing.toString(16)}; BankRev fallback required.`,
    );
  }
  const fd = fs.openSync(pboPath, 'r');
  try {
    const out = Buffer.alloc(entry.dataSize);
    fs.readSync(fd, out, 0, entry.dataSize, entry.offset);
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Extracts matching entries from a PBO into outDir (flattened or preserving relative subdirs).
 */
export function extractPboEntries(pboPath, entries, outDir, mapFilename = (n) => n) {
  fs.mkdirSync(outDir, { recursive: true });
  const fd = fs.openSync(pboPath, 'r');
  const written = [];
  try {
    for (const entry of entries) {
      if (entry.packing !== 0) {
        throw new Error(
          `Entry "${entry.name}" uses packing 0x${entry.packing.toString(16)}; unpack with BankRev.`,
        );
      }
      const rel = mapFilename(entry.name.replace(/\\/g, '/'));
      const target = path.join(outDir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const buf = Buffer.alloc(entry.dataSize);
      fs.readSync(fd, buf, 0, entry.dataSize, entry.offset);
      fs.writeFileSync(target, buf);
      written.push({ entry, filePath: target });
    }
    return written;
  } finally {
    fs.closeSync(fd);
  }
}
