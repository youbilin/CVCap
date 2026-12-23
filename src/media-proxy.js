import {validateMediaIndex} from './media-index.js';

// A constant-rate, 1x view of one source window. Frame 0 of the source
// grid coincides with the inventory origin, even on a variable-rate stream.
const digest=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const natural=v=>Number.isSafeInteger(v)&&v>=0;
export function validateMediaProxy(ref,index){
  if(ref?.schema!=='clickvideo.media-proxy/1' || !digest(ref.assetDigest) || !digest(ref.proxyDigest) ||
    !natural(ref.fps) || ref.fps<1 || ref.fps>1000 || !natural(ref.startFrame) ||
    !natural(ref.frameCount) || ref.frameCount<1 || !natural((ref.startFrame+ref.frameCount)*1000) ||
    !natural(ref.videoStream) || !(ref.audioStream==='mute' || natural(ref.audioStream) && ref.audioStream!==ref.videoStream))
    throw new TypeError('Invalid media proxy');
  if(index!==undefined){
    validateMediaIndex(index,ref.assetDigest);
    const has=(id,kind)=>index.streams.some(s=>s.streamIndex===id && s.kind===kind);
    if(!has(ref.videoStream,'video') || ref.audioStream!=='mute' && !has(ref.audioStream,'audio'))
      throw new TypeError('Invalid proxy stream');
    if(index.durationMs!==null && (ref.startFrame+ref.frameCount)*1000>index.durationMs*ref.fps)
      throw new RangeError('Invalid proxy duration');
  }
  return ref;
}

// The coordinates are exact milliseconds divided by timeScale. Out points
// are exclusive. This is a sample time, never an inferred original frame ID.
export function proxySourceRange(ref,offset,count=1){
  validateMediaProxy(ref);
  if(!natural(offset)||!natural(count)||!count||offset+count>ref.frameCount)
    throw new RangeError('Outside media proxy');
  const start=(ref.startFrame+offset)*1000;
  return {start,end:start+count*1000,timeScale:ref.fps};
}

// Outward rounding covers all intersecting frames. Keep evidence that a
// window edge cuts the cue, even if the clipped part is less than a frame.
export function proxyCueRange(ref,sourceRangeMs){
  validateMediaProxy(ref);
  if(!Array.isArray(sourceRangeMs)||sourceRangeMs.length!==2||
      !sourceRangeMs.every(n=>natural(n)&&natural(n*ref.fps))||sourceRangeMs[0]>=sourceRangeMs[1])
    throw new RangeError('Invalid cue interval');
  const [a,b]=sourceRangeMs.map(n=>n*ref.fps-ref.startFrame*1000);
  if(b<=0||a>=ref.frameCount*1000)return null;
  const from=Math.max(0,Math.floor(a/1000)),end=Math.min(ref.frameCount,Math.ceil(b/1000));
  return {from,count:end-from,cutIn:a<0,cutOut:b>ref.frameCount*1000};
}

// Intersect in source ticks, translate once into the output timeline.
// start/end are milliseconds divided by timeScale, like proxySourceRange.
// from/count cover the intersecting output frames, including partial ones.
export function projectProxyCue(ref,sourceRangeMs,{from,count,at}){
  if(!natural(count)||!natural(at)||!natural((at+count)*1000))
    throw new RangeError('Invalid timeline interval');
  const range=proxySourceRange(ref,from,count);
  const hit=proxyCueRange(ref,sourceRangeMs);
  if(!hit)return null;
  const left=Math.max(hit.from,from),right=Math.min(hit.from+hit.count,from+count);
  if(right<=left)return null;
  const [a,b]=sourceRangeMs.map(ms=>ms*ref.fps);
  const start=at*1000+(Math.max(a,range.start)-range.start);
  const end=at*1000+(Math.min(b,range.end)-range.start);
  return {start,end,timeScale:ref.fps,from:at+(left-from),count:right-left,
    cutIn:a<range.start,cutOut:b>range.end};
}

// Identity of the original samples requested by a cut. Rebuilding a proxy
// or moving its window does not change the dependency on the original.
export function proxySourceSlice(ref,kind,offset,count=1){
  const range=proxySourceRange(ref,offset,count);
  if(kind!=='video' && kind!=='audio')throw new TypeError('Invalid media kind');
  const streamIndex=kind==='video'?ref.videoStream:ref.audioStream;
  if(streamIndex==='mute')throw new RangeError('No selected audio stream');
  return {assetDigest:ref.assetDigest,kind,streamIndex,...range};
}

export function diagnoseMediaProxy(ref,{assetDigest,proxyDigest}){
  validateMediaProxy(ref);
  const issues=[];
  if(assetDigest!==ref.assetDigest)issues.push(assetDigest==null?'SOURCE_MISSING':'SOURCE_CHANGED');
  if(proxyDigest!==ref.proxyDigest)issues.push(proxyDigest==null?'PROXY_MISSING':'PROXY_CHANGED');
  return issues;
}
