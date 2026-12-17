/**
 * Extracts `class Names { ... }` landmarks from a decompiled DayZ world config.cpp.
 *
 * Skips Bohemia internal unnamed markers (e.g. `ViewPoint_1..57`, `LocalOffice_*`)
 * that have an empty `name=""` in `config.cpp` and are never rendered as map labels.
 */
export function parseLandmarksFromConfigCpp(configCppText) {
  const namesMatch = /\bclass\s+Names\s*\{/m.exec(configCppText);
  if (!namesMatch) return [];

  const bodyStart = namesMatch.index + namesMatch[0].length;
  const block = extractBalancedBlock(configCppText, bodyStart);
  if (!block) return [];

  const landmarks = [];
  const classHeaderRe = /\bclass\s+([A-Za-z0-9_]+)\s*\{/g;

  let match;
  while ((match = classHeaderRe.exec(block)) !== null) {
    const id = match[1];
    const entryStart = match.index + match[0].length;
    const body = extractBalancedBlock(block, entryStart);
    if (body === null) break;
    // Advance regex past this class body so nested blocks are never re-matched
    classHeaderRe.lastIndex = entryStart + body.length + 1;

    const nativeName = /name\s*=\s*"([^"]*)"/.exec(body)?.[1]?.trim() ?? '';
    // Unnamed entries (LocalOffice_*, ViewPoint_1..57, etc.) are internal markers, not map labels.
    if (!nativeName) continue;

    const posMatch = /position\[\]\s*=\s*\{\s*([-0-9.eE+]+)\s*,\s*([-0-9.eE+]+)/.exec(body);
    if (!posMatch) continue;

    const x = round2(Number(posMatch[1]));
    const z = round2(Number(posMatch[2]));
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;

    const type = /type\s*=\s*"([^"]*)"/.exec(body)?.[1]?.trim() || 'Local';
    const label = formatClassIdAsLabel(id);
    const name = label && !/^\d+$/.test(label) ? label : nativeName;

    landmarks.push({
      id,
      name,
      nativeName,
      type,
      x,
      z,
    });
  }

  return landmarks;
}

function extractBalancedBlock(text, startAfterOpenBrace) {
  let depth = 1;
  for (let i = startAfterOpenBrace; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(startAfterOpenBrace, i);
    }
  }
  return null;
}

function formatClassIdAsLabel(id) {
  const stripped = id.replace(
    /^(Settlement|Local|Hill|Marine|Camp|Ruin|RailroadStation|ViewPoint|Military)_/i,
    '',
  );
  return stripped
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
