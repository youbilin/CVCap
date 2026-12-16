import { CVCAP_SCHEMA_V2 } from './constants.js';

// Fixed v1 paths are aliases for the four primary sources. Missing legacy
// files carry no evidence about the requested device or its failure mode.
const primary = [
  ['screen', 'video', 'screen', 'screenStream'],
  ['mic', 'audio', 'microphone', 'micAudio'],
  ['system', 'audio', 'system', 'systemAudio'],
  ['camera', 'video', 'camera', 'camera'],
];

export function primaryTracks(manifest) {
  return primary.map(([id, kind, role, key]) => {
    const path = manifest.tracks[key] || (id === 'screen' && manifest.tracks.screenMkv) || null;
    return { id, kind, role, path, status: path ? 'recorded' : 'unknown',
      durationMs: path ? manifest.video.durationMs : 0 };
  });
}

export function listMediaTracks(manifest) {
  return manifest.schema === CVCAP_SCHEMA_V2 ? manifest.mediaTracks : primaryTracks(manifest);
}

function localPath(path) {
  return typeof path === 'string' && !/[\\:%?#\x00-\x1f]/.test(path)
    && path.split('/').every(p => p && !/[. ]$/.test(p));
}

export function validateTracks(manifest, errors) {
  const rows = manifest.mediaTracks;
  if (manifest.timeBase !== '1/1000') errors.push('Unsupported timeBase');
  const size = manifest.sourceSize;
  if (size != null && ![size.width, size.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384)) errors.push('Invalid sourceSize');
  if (!Array.isArray(rows)) { errors.push('Expected mediaTracks'); return; }
  const ids = new Set();
  const paths = new Set();
  const expected = new Map(primaryTracks(manifest).map(t => [t.id, t]));
  for (const t of rows) {
    if (!t || typeof t.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(t.id) || ids.has(t.id)) {
      errors.push('Invalid or duplicate track id');
      continue;
    }
    ids.add(t.id);
    const p = expected.get(t.id);
    if (p ? p.kind !== t.kind || p.role !== t.role || p.path !== t.path
      : t.kind !== 'audio' || !['application','narration','microphone','system'].includes(t.role)) {
      errors.push('Unsupported track or alias mismatch: ' + t.id);
    }
    const saved = ['recorded','silent','interrupted'].includes(t.status);
    if (!saved && !['unknown','disabled','failed','no-data'].includes(t.status)
        || (t.id === 'screen' && !saved)
        || (saved ? !localPath(t.path) || paths.has(t.path.toLowerCase()) : t.path !== null)
        || t.durationMs !== (saved ? manifest.video.durationMs : 0)
        || (t.issue != null && (typeof t.issue !== 'string' || !t.issue))
        || (t.atMs != null && (!Number.isSafeInteger(t.atMs) || t.atMs < 0 || t.atMs > manifest.video.durationMs))) {
      errors.push('Invalid track data: ' + t.id);
    }
    if (typeof t.path === 'string') paths.add(t.path.toLowerCase());
  }
  for (const key of expected.keys()) if (!ids.has(key)) errors.push('Missing track: ' + key);
  for (const key of ['screenStream','screenMkv','framesIndex','cursor','events','edit']) {
    const rel = manifest.tracks[key];
    if (rel != null && !localPath(rel)) errors.push('Invalid package path: ' + key);
  }
}
