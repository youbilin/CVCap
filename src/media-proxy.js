import {readDeliveryTiming} from './timing.js';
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

// Plan only the parts of a source needed by an ordered edit. Ranges are
// half-open on the same frame grid as proxySourceRange. One window per
// touched grid cell keeps repeated and out-of-order selections reusable.
export function planProxyWindows(ranges,{frames,windowFrames=900,handles=0}={}){
  if(!natural(frames)||!frames||!natural(frames*1000)||!natural(windowFrames)||!windowFrames||
    !natural(handles)||handles>windowFrames||!Array.isArray(ranges)||!ranges.length||ranges.length>256)
    throw new RangeError('Invalid window plan');
  const cells=new Map(),pieces=[];
  let total=0;
  for(const [range,pair] of ranges.entries()){
    if(!Array.isArray(pair)||pair.length!==2||!pair.every(natural)||pair[0]>=pair[1]||pair[1]>frames)
      throw new RangeError('Invalid source range');
    let pos=pair[0];
    while(pos<pair[1]){
      if(pieces.length>=256)throw new RangeError('Too many window pieces');
      const base=pos-pos%windowFrames,end=Math.min(frames,base+windowFrames);
      const until=Math.min(end,pair[1]);
      let cell=cells.get(base);
      if(!cell){
        cell={start:end,end:base,id:cells.size};
        cells.set(base,cell);
      }
      cell.start=Math.min(cell.start,Math.max(base,pos-handles));
      cell.end=Math.max(cell.end,Math.min(end,until+handles));
      pieces.push({cell,pos,range,count:until-pos,at:total});
      total+=until-pos;
      pos=until;
    }
  }
  if(!natural(total*1000))throw new RangeError('Invalid composition length');
  return {frames:total,
    windows:Array.from(cells.values(),c=>({startFrame:c.start,frameCount:c.end-c.start})),
    cuts:pieces.map(({cell,pos,range,count,at})=>({window:cell.id,from:pos-cell.start,count,range,at}))};
}

// Map timing observations for one occurrence of an approved recording.
// Ticks are exact output milliseconds times fps. Events on the right
// edge belong only to the following cut, even across proxy boundaries.
export function projectDeliveryTiming(data,ref,{from,count,at}){
  const range=proxySourceRange(ref,from,count);
  if(!natural(at)||!natural((at+count)*1000))throw new RangeError('Invalid timeline position');
  const index=readDeliveryTiming(data,ref.assetDigest);
  const {start,end,timeScale}=range;
  if(!natural(index.durationMs*timeScale)||end>index.durationMs*timeScale+999)
    throw new RangeError('Timing does not cover source cut');
  const offset=at*1000-start;
  const clicks=[],gaps=[];
  for(const ms of index.clicksMs){
    const tick=ms*timeScale;
    if(tick>=end)break;
    if(tick>=start)clicks.push(tick+offset);
  }
  for(const [a,b] of index.cameraGapsMs){
    const left=Math.max(start,a*timeScale),right=Math.min(end,b*timeScale);
    if(left<right)gaps.push([left+offset,right+offset]);
    if(left>=end)break;
  }
  return {timeScale,clicks,gaps,hasRedactions:index.hasRedactions};
}

// Retain the recording's absolute audio stream identity. These intervals
// indicate signal above threshold, never inferred speaker identity.
export function projectAudioActivity(data,ref,cut){
  validateMediaProxy(ref);
  if(data?.schema!=='clickvideo.audio-activity/1'||ref.assetDigest!==data.assetDigest||
    !natural(ref.audioStream)||ref.audioStream!==data.streamIndex||
    !Number.isFinite(data.thresholdDb)||data.thresholdDb>=0||data.thresholdDb< -120||
    !Array.isArray(data.rangesMs)||data.rangesMs.length>4096)
    throw new TypeError('Invalid audio activity source');
  proxySourceRange(ref,cut.from,cut.count);
  const result=[];
  let last=0;
  for(const span of data.rangesMs){
    const hit=projectProxyCue(ref,span,cut);
    if(span[0]<last)throw new RangeError('Unordered audio activity');
    last=span[1];
    if(!hit)continue;
    const end=hit.from+hit.count,prior=result.at(-1);
    if(prior&&hit.from<=prior[1])prior[1]=Math.max(prior[1],end);
    else result.push([hit.from,end]);
  }
  return result;
}
