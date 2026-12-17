import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function readWindowsSteamPath() {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const match = /SteamPath\s+REG_SZ\s+(.+)/i.exec(out);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

function findSteamLibraries() {
  const candidates = [
    readWindowsSteamPath(),
    'C:/Program Files (x86)/Steam',
    'C:/Program Files/Steam',
    'D:/Steam',
    'D:/SteamLibrary',
    'E:/SteamLibrary',
  ].filter(Boolean);

  const found = new Set();
  for (const base of candidates) {
    const vdf = path.join(base, 'config', 'libraryfolders.vdf');
    if (fs.existsSync(vdf)) {
      const content = fs.readFileSync(vdf, 'utf8');
      for (const match of content.matchAll(/"path"\s+"([^"]+)"/g)) {
        found.add(match[1].replace(/\\\\/g, '/'));
      }
    }
    if (fs.existsSync(path.join(base, 'steamapps', 'common'))) {
      found.add(base);
    }
  }
  return [...found];
}

function validateDayzDir(dirPath) {
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`DayZ installation directory does not exist: ${resolved}`);
  }
  const addonsDir = path.join(resolved, 'Addons');
  if (!fs.existsSync(addonsDir) || !fs.statSync(addonsDir).isDirectory()) {
    throw new Error(
      `Invalid DayZ installation directory (missing "Addons" folder): ${resolved}\n` +
        `Expected the DayZ client folder (e.g. "...\\steamapps\\common\\DayZ").`,
    );
  }
  return resolved;
}

function validateToolsDir(dirPath) {
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`DayZ Tools directory does not exist: ${resolved}`);
  }

  const cfgConvert = path.join(resolved, 'Bin', 'CfgConvert', 'CfgConvert.exe');
  const imageToPaa = path.join(resolved, 'Bin', 'ImageToPAA', 'ImageToPAA.exe');
  const bankRev = path.join(resolved, 'Bin', 'PboUtils', 'BankRev.exe');

  const missing = [];
  if (!fs.existsSync(cfgConvert)) missing.push(`Bin/CfgConvert/CfgConvert.exe`);
  if (!fs.existsSync(imageToPaa)) missing.push(`Bin/ImageToPAA/ImageToPAA.exe`);
  if (!fs.existsSync(bankRev)) missing.push(`Bin/PboUtils/BankRev.exe`);

  if (missing.length > 0) {
    throw new Error(
      `Invalid DayZ Tools directory: ${resolved}\n` +
        `Missing required binaries:\n  - ${missing.join('\n  - ')}`,
    );
  }

  return {
    toolsPath: resolved,
    bins: { cfgConvert, imageToPaa, bankRev },
  };
}

export function readDayzVersion(dayzPath) {
  if (!dayzPath || process.platform !== 'win32') return null;
  const exePath = path.join(dayzPath, 'DayZ_x64.exe');
  if (!fs.existsSync(exePath)) return null;
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-Item -LiteralPath $env:AEGIS_DAYZ_EXE).VersionInfo.ProductVersion',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, AEGIS_DAYZ_EXE: exePath },
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
    if (!out) return null;
    const shortMatch = /^(\d+\.\d+)/.exec(out);
    return {
      full: out,
      short: shortMatch ? shortMatch[1] : out,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves and validates DayZ + DayZ Tools paths.
 * Priority: explicit CLI flag -> env var (DAYZ_PATH / DAYZ_TOOLS_PATH) -> Steam auto-discovery.
 */
export function discoverPaths({ dayzPath, toolsPath, requireDayz = false } = {}) {
  const explicitDayz = dayzPath || process.env.DAYZ_PATH || null;
  const explicitTools = toolsPath || process.env.DAYZ_TOOLS_PATH || null;
  const libs = explicitDayz && explicitTools ? [] : findSteamLibraries();

  let resolvedDayz = explicitDayz;
  if (!resolvedDayz) {
    for (const lib of libs) {
      const p = path.join(lib, 'steamapps', 'common', 'DayZ');
      if (fs.existsSync(path.join(p, 'Addons'))) {
        resolvedDayz = p;
        break;
      }
    }
  }

  if (resolvedDayz) {
    resolvedDayz = validateDayzDir(resolvedDayz);
  } else if (requireDayz) {
    throw new Error(
      'DayZ client installation not found. Pass --dayz "<path-to-DayZ>" or set DAYZ_PATH.',
    );
  }

  let resolvedTools = explicitTools;
  if (!resolvedTools) {
    for (const lib of libs) {
      const p = path.join(lib, 'steamapps', 'common', 'DayZ Tools');
      if (fs.existsSync(path.join(p, 'Bin'))) {
        resolvedTools = p;
        break;
      }
    }
  }

  if (!resolvedTools) {
    throw new Error(
      'DayZ Tools not found. Install "DayZ Tools" on Steam, pass --tools "<path-to-DayZ Tools>", or set DAYZ_TOOLS_PATH.',
    );
  }

  const validatedTools = validateToolsDir(resolvedTools);
  const dayzVersion = readDayzVersion(resolvedDayz);

  return {
    dayzPath: resolvedDayz,
    dayzVersion,
    toolsPath: validatedTools.toolsPath,
    bins: validatedTools.bins,
  };
}

export function decompileConfigBin(cfgConvertBin, binPath, outTxtPath) {
  execFileSync(cfgConvertBin, ['-txt', '-dst', outTxtPath, binPath], { stdio: 'pipe' });
  return fs.readFileSync(outTxtPath, 'utf8');
}

export async function convertPaaToPng(imageToPaaBin, paaPath, pngPath) {
  await execFileAsync(imageToPaaBin, [paaPath, pngPath], { windowsHide: true });
}

export function unpackPboWithBankRev(bankRevBin, pboPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  execFileSync(bankRevBin, ['-f', destDir, pboPath], { stdio: 'pipe' });
}
