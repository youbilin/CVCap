import { VALID_OBSERVATION_SOURCES } from './media-ref.js';

export const EVIDENCE_SCHEMA = 'clickvideo.evidence/1';
const integer = v => Number.isSafeInteger(v) && v >= 0;
const key = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const check = (ok, field) => { if (!ok) throw new Error('INVALID_EVIDENCE ' + field); };

// The container binds all records to one asset. No decoder, path or permission
// is part of this format. Input fingerprints include upstream dependencies.
export function validateEvidence(index, expected = {}) {
  check(index?.schema === EVIDENCE_SCHEMA && Array.isArray(index.records), 'schema');
  const {assetId, assetDigest, kind, durationMs, records} = index;
  check(key(assetId) && digest(assetDigest) && ['mp4','cvcap'].includes(kind), 'asset');
  check(integer(durationMs) && durationMs > 0, 'durationMs');
  for (const name of ['assetId','assetDigest','kind','durationMs']) {
    if (expected[name] !== undefined) check(index[name] === expected[name], 'stale ' + name);
  }
  const seen = new Map(), replaced = new Set();
  for (const r of records) {
    check(key(r?.observationId) && !seen.has(r.observationId), 'observationId');
    check(VALID_OBSERVATION_SOURCES.includes(r.source) &&
      (r.source !== 'recorded-event' || kind === 'cvcap'), 'source');
    const a = r.analyzer;
    check(key(a?.id) && key(a.version) && digest(a.inputDigest), 'analyzer');
    if (expected.analyzer) {
      for (const field of ['id','version','inputDigest'])
        check(a[field] === expected.analyzer[field], 'stale analyzer');
    }
    const span = r.sourceRangeMs;
    check(Array.isArray(span) && span.length === 2 && span.every(integer) &&
      span[0] < span[1] && span[1] <= durationMs, 'sourceRangeMs');
    if (r.region != null) {
      const {x,y,w,h} = r.region;
      check([x,y,w,h].every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0 &&
        x+w <= 1 && y+h <= 1, 'region');
    }
    check(r.confidence === null ||
      (Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1), 'confidence');
    // A measured fraction of active samples, independent of confidence.
    // An omitted measurement is distinct from a measured zero.
    if (r.activityPct !== undefined)
      check(['visual-change','audio-activity'].includes(r.source) &&
        integer(r.activityPct) && r.activityPct <= 100, 'activityPct');
    if (r.cueText !== undefined)
      check(r.source === 'transcript' && typeof r.cueText === 'string' &&
        r.cueText.trim().length > 0 && r.cueText.length <= 240 &&
        !/[\u0000-\u001f\u007f]/u.test(r.cueText), 'cueText');
    check(['local-only','summary'].includes(r.privacyScope), 'privacyScope');
    if (r.corrects != null) {
      const old = seen.get(r.corrects);
      check(r.source === 'user-marker' && old && !replaced.has(r.corrects) &&
        !(old.privacyScope === 'local-only' && r.privacyScope !== 'local-only'), 'corrects');
      replaced.add(r.corrects);
    }
    seen.set(r.observationId,r);
  }
  return index;
}

// Selection precedes projection. A correction supersedes the entire original
// even when the correction is outside the window or private. Keep history in
// the local input, never include unrecognized properties in a query result.
export function queryEvidence(index, {expected, startMs = 0, endMs = index?.durationMs,
  source, observationId, offset = 0, limit = 6, local = false, includeCueText = false} = {}) {
  const {records,durationMs} = validateEvidence(index,expected);
  check(integer(startMs) && integer(endMs) && startMs < endMs && endMs <= durationMs, 'window');
  check(integer(offset) && integer(limit) && limit >= 1 && limit <= 6, 'page');
  check(source === undefined || VALID_OBSERVATION_SOURCES.includes(source), 'source');
  check(observationId === undefined || key(observationId), 'observationId');
  const replaced = new Set(records.map(r => r.corrects));
  const hits = records.filter(r => (local === true || r.privacyScope === 'summary') &&
    !replaced.has(r.observationId) && (!source || r.source === source) &&
    (!observationId || r.observationId === observationId) &&
    r.sourceRangeMs[0] < endMs && r.sourceRangeMs[1] > startMs)
    .sort((a,b) => a.sourceRangeMs[0] - b.sourceRangeMs[0]);
  const showText = includeCueText === true && source === 'transcript';
  const items = hits.slice(offset,offset+limit).map(r => {
    const {observationId,source,sourceRangeMs,confidence,region,analyzer:{id,version,inputDigest}} = r;
    return {observationId,source,sourceRangeMs:[...sourceRangeMs],confidence,
      ...(r.activityPct !== undefined && {activityPct:r.activityPct}),
      ...(showText && r.cueText !== undefined && {cueText:r.cueText}),
      analyzer:{id,version,inputDigest}, ...(region && {region:{x:region.x,y:region.y,w:region.w,h:region.h}})};
  });
  return {items,total:hits.length,nextOffset:offset+limit<hits.length ? offset+limit : null};
}
