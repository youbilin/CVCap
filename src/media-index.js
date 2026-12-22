// Pure data operations. PTS are decimal strings, never converted via average FPS.
const int = v => typeof v==='string' && /^-?(0|[1-9]\d{0,29})$/.test(v);
const pos = v => Number.isSafeInteger(v) && v>0;
const pair = (a,ok) => Array.isArray(a) && a.length===2 && a.every(ok);
const ratio = a => pair(a,v=>int(v)&&BigInt(v)>0n);
const check = (ok,key) => { if (!ok) throw new TypeError('Invalid media index: '+key); };

export function displaySize({codedSize,pixelAspect,rotationDeg}) {
  check(pair(codedSize,pos),'codedSize');
  if (rotationDeg===null || pixelAspect===null) return null;
  check([0,90,180,270].includes(rotationDeg) && ratio(pixelAspect),'display transform');
  const [w,h]=codedSize, [n,d]=pixelAspect;
  const width=Math.round(w*Number(n)/Number(d));
  check(pos(width),'display width');
  return rotationDeg%180 ? [h,width] : [width,h];
}

// Continuous edge coordinates. Rotation follows the counterclockwise display matrix.
export function mapMediaPoint(stream,[x,y],inverse=false) {
  const size=displaySize(stream);
  check(size && Number.isFinite(x) && Number.isFinite(y),'point');
  const [w,h]=inverse?size:stream.codedSize;
  const [a,b]=inverse?stream.codedSize:size;
  const u=x/w, v=y/h;
  const turn=((inverse?360-stream.rotationDeg:stream.rotationDeg)%360)/90;
  const [i,j]=[[u,v],[v,1-u],[1-u,1-v],[1-v,u]][turn];
  return [a*i,b*j];
}

export function validateMediaIndex(index,expectedDigest) {
  check(index?.schema==='clickvideo.media-index/1','schema');
  for (const k of ['assetId','generator','parameters']) check(typeof index[k]==='string' && index[k].trim(),k);
  check(typeof index.assetDigest==='string' && /^[0-9a-f]{64}$/.test(index.assetDigest) &&
    (expectedDigest===undefined || expectedDigest===index.assetDigest),'assetDigest');
  check(index.originUs===null || int(index.originUs),'originUs');
  check(index.durationMs===null || pos(index.durationMs),'durationMs');
  check(Array.isArray(index.streams)&&index.streams.length,'streams');
  const ids=new Set();
  for (const s of index.streams) {
    check(Number.isSafeInteger(s.streamIndex) && s.streamIndex>=0 && !ids.has(s.streamIndex),'streamIndex');
    ids.add(s.streamIndex);
    check(['video','audio','cover','subtitle','data','unknown'].includes(s.kind) &&
      typeof s.codec==='string' && s.codec && typeof s.default==='boolean','kind, codec or default');
    check(s.timeBase===null || ratio(s.timeBase),'timeBase');
    check(s.startPts===null || int(s.startPts),'startPts');
    check(s.durationPts===null || (int(s.durationPts)&&BigInt(s.durationPts)>0n),'durationPts');
    if(s.kind==='video'){
      check(s.rotationDeg===null||[0,90,180,270].includes(s.rotationDeg),'rotationDeg');
      check(s.pixelAspect===null||ratio(s.pixelAspect),'pixelAspect');
      check(JSON.stringify(displaySize(s))===JSON.stringify(s.displaySize),'displaySize');
      check(['unknown','constant','variable'].includes(s.frameRateMode),'frameRateMode');
    }
    if(s.kind==='audio'){
      check((s.sampleRate===null||pos(s.sampleRate)) && (s.channels===null||pos(s.channels)) &&
        (s.layout===null||typeof s.layout==='string'),'audio');
    }
  }
  return index;
}

function clock(index,streamIndex) {
  const s=index.streams.find(v=>v.streamIndex===streamIndex);
  check(ratio(s?.timeBase)&&int(index.originUs),'clock');
  const [n,d]=s.timeBase.map(BigInt);
  return {s,d,us:pts=>{
    check(int(pts),'pts');
    return BigInt(pts)*n*1000000n-BigInt(index.originUs)*d;
  }};
}
export function mediaTimeMs(index,streamIndex,pts) {
  const {us,d}=clock(index,streamIndex);
  return Number(us(pts))/Number(d)/1000;
}

// A local list must include the next presentation timestamp or an explicit
// end for the last sample. Never bridge missing coverage at the right edge.
export function locateMediaFrame(index,streamIndex,pts,timeMs,endPts,timeScale=1) {
  const {s,us,d}=clock(index,streamIndex);
  check(s.kind==='video' && Number.isSafeInteger(timeMs) && timeMs>=0 && pos(timeScale),'video time');
  check(Array.isArray(pts)&&pts.length && int(endPts),'frame coverage');
  const scale=BigInt(timeScale);
  const t=BigInt(timeMs)*1000n*d;
  const times=[...pts,endPts].map(us);
  check(times.every((v,i)=>i===0 || v>times[i-1]),'presentation order');
  const end=s.startPts!==null && s.durationPts!==null ? us(String(BigInt(s.startPts)+BigInt(s.durationPts))) : null;
  if((index.durationMs!==null && BigInt(timeMs)>=BigInt(index.durationMs)*scale) || (end!==null && t>=end*scale) ||
     (s.startPts!==null && t<us(s.startPts)*scale) || t<times[0]*scale || t>=times.at(-1)*scale) return null;
  const i=times.findIndex(v=>v*scale>t)-1;
  return {offset:i,pts:pts[i],startMs:Number(times[i])/Number(d)/1000,
    endMs:Number(end!==null && times[i+1]>end ? end : times[i+1])/Number(d)/1000};
}
