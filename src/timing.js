/** @typedef {{ startMs: number, endMs: number }} Range */
/** @typedef {Range & { outStartMs: number, outEndMs: number, rate: number }} Span */

/** @param {Range[]} cuts @param {number} duration */
export function mergeCuts(cuts, duration) {
  /** @type {Range[]} */
  const merged = [];
  for (const cut of [...cuts].sort((a, b) => a.startMs - b.startMs)) {
    const startMs = Math.max(0, cut.startMs);
    const endMs = Math.min(duration, cut.endMs);
    if (endMs <= startMs) continue;
    const last = merged.at(-1);
    if (last && startMs <= last.endMs) last.endMs = Math.max(last.endMs, endMs);
    else merged.push({ startMs, endMs });
  }
  return merged;
}

/**
 * Match export.rs::build_timeline_spans, including cumulative rounding and
 * first matching ramp precedence. The source ruler stays editable across gaps.
 * @param {Range[]} cuts @param {(Range & {rate:number})[]} ramps @param {number} duration
 */
export function compileTimeline(cuts, ramps, duration) {
  const gaps = mergeCuts(cuts, duration);
  const edges = new Set([0, duration]);
  for (const items of [gaps, ramps]) for (const r of items) {
    edges.add(Math.min(duration, Math.max(0, r.startMs)));
    edges.add(Math.min(duration, Math.max(0, r.endMs)));
  }
  const points = [...edges].sort((a, b) => a - b);
  /** @type {Span[]} */
  const spans = [];
  let elapsed = 0, gap = 0;
  for (let i = 1; i < points.length; ++i) {
    const startMs = points[i - 1], endMs = points[i];
    while (gap < gaps.length && gaps[gap].endMs <= startMs) gap++;
    if (gap < gaps.length && gaps[gap].startMs <= startMs) continue;
    const value = ramps.find(r => r.startMs <= startMs && startMs < r.endMs)?.rate ?? 1;
    const rate = Number.isFinite(value) ? Math.max(.25, Math.min(8, value)) : 1;
    elapsed += (endMs - startMs) / rate;
    const prev = spans.at(-1);
    const outStartMs = prev?.outEndMs ?? 0;
    const outEndMs = Math.max(1, Math.round(elapsed));
    if (prev && prev.rate === rate && prev.endMs === startMs) {
      prev.endMs = endMs;
      prev.outEndMs = outEndMs;
    } else if (outEndMs > outStartMs) {
      spans.push({ startMs, endMs, outStartMs, outEndMs, rate });
    }
  }
  const outputMs = spans.at(-1)?.outEndMs ?? 0;
  /** @param {number} ms @param {'endMs'|'outEndMs'} field */
  function locate(ms, field) {
    let low = 0, high = spans.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (spans[mid][field] <= ms) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  /** @param {number} ms */
  function outputAt(ms) {
    const s = spans[locate(ms, 'endMs')];
    if (!s) return outputMs;
    return Math.min(s.outEndMs, s.outStartMs + Math.max(0, ms - s.startMs) / s.rate);
  }
  /** @param {number} ms */
  function sourceAt(ms) {
    const s = spans[locate(ms, 'outEndMs')];
    if (!s) return duration;
    return Math.min(s.endMs - 1, Math.round(s.startMs + Math.max(0, ms - s.outStartMs) * s.rate));
  }
  /** Unlike outputAt (a scrubber), never snap a deleted action to the seam.
   * @param {number} ms */
  function visibleAt(ms) {
    const s = spans[locate(ms, 'endMs')];
    if (!s || !(ms >= s.startMs && ms < s.endMs)) return null;
    return Math.min(s.outEndMs - 1, Math.round(outputAt(ms)));
  }
  /** Map half-open source ranges, joining adjacent pieces across a deleted gap.
   * @param {Range[]} ranges */
  function visibleIntervals(ranges) {
    /** @type {number[][]} */
    const result = [];
    for (const range of mergeCuts(ranges, duration)) {
      for (let i = locate(range.startMs, 'endMs'); i < spans.length; ++i) {
        const s = spans[i];
        if (s.startMs >= range.endMs) break;
        const start = Math.max(range.startMs, s.startMs);
        const end = Math.min(range.endMs, s.endMs);
        const a = Math.round(outputAt(start));
        const b = end === s.endMs ? s.outEndMs : Math.round(outputAt(end));
        if (b <= a) continue;
        const last = result.at(-1);
        if (last && last[1] === a) last[1] = b;
        else result.push([a,b]);
      }
    }
    return result;
  }
  return { gaps, spans, outputMs, outputAt, sourceAt, visibleAt, visibleIntervals };
}


/** Content-free review. Suppress the entire click during any active mask:
 * the time projection alone cannot know the final crop or composited pixels.
 * @param {ReturnType<typeof compileTimeline>} plan
 * @param {any} edit
 * @param {any[]} events
 * @param {boolean} hasCamera */
export function projectTiming(plan, edit, events, hasCamera) {
  const clicksMs = [];
  const masks = edit.redactions ?? [];
  for (const event of events) {
    if (!['click','rightclick','dblclick'].includes(event.kind) ||
        event.target?.isPassword || event.target?.is_password || !Number.isSafeInteger(event.t)) continue;
    const at = plan.visibleAt(event.t);
    if (at == null || masks.some(r => event.t >= r.startMs && event.t <= r.endMs)) continue;
    clicksMs.push(at);
  }
  const gaps = edit.extensions?.clickCaptureCameraGaps;
  return {
    durationMs: plan.outputMs,
    clicksMs: clicksMs.sort((a,b) => a-b),
    cameraGapsMs: hasCamera && edit.cameraPip?.enabled && Array.isArray(gaps) ? plan.visibleIntervals(gaps) : [],
    hasRedactions: masks.some(r => plan.visibleIntervals([r]).length > 0),
  };
}

export const TIMING_SCHEMA = 'clickvideo.timing/1';

/** Validate a sidecar for an already rendered movie. Never pass through
 * arbitrary JSON, paths or event fields to an agent. */
export function readDeliveryTiming(data, sha256) {
  const valid = (v) => Number.isSafeInteger(v) && v >= 0;
  if (data?.schema !== TIMING_SCHEMA || typeof sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(sha256) || data.videoSha256 !== sha256) throw new Error('TIMING_MISMATCH');
  const { durationMs, clicksMs, cameraGapsMs, hasRedactions } = data;
  if (!valid(durationMs) || !durationMs || typeof hasRedactions !== 'boolean' ||
      !Array.isArray(clicksMs) || !clicksMs.every((v,i) => valid(v) && v < durationMs && (!i || clicksMs[i-1] <= v)) ||
      !Array.isArray(cameraGapsMs) || !cameraGapsMs.every((r,i) => Array.isArray(r) && r.length === 2 &&
        r.every(valid) && r[0] < r[1] && r[1] <= durationMs && (!i || cameraGapsMs[i-1][1] <= r[0]))) {
    throw new Error('INVALID_TIMING');
  }
  return { durationMs, clicksMs, cameraGapsMs, hasRedactions };
}
