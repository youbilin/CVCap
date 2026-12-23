import test from 'node:test';
import assert from 'node:assert/strict';
import * as node from '../index.js';
import * as browser from '../browser.js';

const analyzer = {id:'blocks', version:'1.0', inputDigest:'b'.repeat(64)};
const record = n => ({observationId:'obs-'+n, source:'visual-change',
  sourceRangeMs:[n*100,n*100+50], analyzer, region:{x:0,y:0,w:1,h:1,path:'hidden'},
  confidence:null, privacyScope:'summary',text:'hidden'});
const fixture = {schema:node.EVIDENCE_SCHEMA,assetId:'sample',assetDigest:'a'.repeat(64),
  kind:'mp4',durationMs:2000,records:Array.from({length:13},(_,n)=>record(n)).reverse()};

for (const sdk of [node,browser]) {
  const name = sdk === node ? 'Node' : 'Browser';
  test(name+' project cues separately on each use, preserving exact cut edges',()=>{
    const ref={schema:'clickvideo.media-proxy/1',assetDigest:fixture.assetDigest,proxyDigest:'b'.repeat(64),
      fps:30,videoStream:0,audioStream:1,startFrame:30,frameCount:30};
    const cut=(span,at=2,from=1,count=3)=>sdk.projectProxyCue(ref,span,{at,from,count});
    assert.deepEqual(cut([1033,1134]),{start:2000,end:5000,timeScale:30,from:2,count:3,cutIn:true,cutOut:true});
    assert.deepEqual(cut([1034,1101],40),{start:40020,end:42030,timeScale:30,from:40,count:3,cutIn:false,cutOut:false});
    assert.equal(cut([1033,1034]).end,cut([1033,1034],3).end-1000);
    const span=[1000,1500];
    assert.equal(cut(span).end,cut(span,5,4,2).start);
    assert.equal(cut([0,1000]),null);
    assert.equal(cut([1100,1200],0,1,2),null);
    for(const args of [[1,29,2],[-1],[1,1,0],[Number.MAX_SAFE_INTEGER],[1.5]])
      assert.throws(()=>cut(span,...args));
  });
  test(name+' timed lines require opt-in and flag partial frames across proxy boundaries',()=>{
    const line={...record(0),source:'transcript',cueText:'海风吹过了。'};
    const local={...line,observationId:'private',privacyScope:'local-only',cueText:'local only'};
    const index={...fixture,records:[line,local]};
    const options={source:'transcript',includeCueText:true};
    assert.deepEqual(sdk.queryEvidence(index,options).items.map(i=>i.cueText),[line.cueText]);
    assert.equal(sdk.queryEvidence(index,{...options,local:true}).items.length,2);
    for(const args of [{},{source:'transcript'},{includeCueText:true},{...options,includeCueText:1}])
      assert.ok(!('cueText' in sdk.queryEvidence(index,args).items[0]));
    for(const change of [{source:'ocr'},{cueText:' '},{cueText:'\n'},{cueText:'x'.repeat(241)},{cueText:{}}])
      assert.throws(()=>sdk.validateEvidence({...index,records:[{...line,...change}]}),/cueText/);
    const proxy={schema:'clickvideo.media-proxy/1',assetDigest:index.assetDigest,proxyDigest:'b'.repeat(64),
      fps:30,videoStream:0,audioStream:1,startFrame:30,frameCount:30};
    const map=span=>sdk.proxyCueRange(proxy,span);
    assert.deepEqual(map([999,1034]),{from:0,count:2,cutIn:true,cutOut:false});
    assert.deepEqual(map([1900,2001]),{from:27,count:3,cutIn:false,cutOut:true});
    assert.deepEqual(map([1000,2000]),{from:0,count:30,cutIn:false,cutOut:false});
    for(const span of [[0,1000],[2000,3000]])assert.equal(map(span),null);
    for(const span of [[1,1],[0,1.2],[-1,1],[2,1],null])assert.throws(()=>map(span));
  });
  test(name+' activity is a bounded observation, never confidence or a raw sample',()=>{
    const audio={...record(1),source:'audio-activity',activityPct:0,samples:[12,42]};
    const video={...record(2),activityPct:100};
    const index={...fixture,records:[audio,video,{...audio,observationId:'local',privacyScope:'local-only'}]};
    const page=sdk.queryEvidence(index,{source:'audio-activity',expected:{analyzer}});
    assert.equal(page.total,1);
    assert.equal(page.items[0].confidence,null);
    assert.equal(page.items[0].activityPct,0);
    assert.ok(!('samples' in page.items[0]));
    assert.deepEqual(sdk.queryEvidence(index).items.map(r=>r.activityPct),[0,100]);
    assert.ok(!('activityPct' in sdk.queryEvidence(fixture).items[0]));
    for(const patch of [{activityPct:101},{activityPct:-1},{activityPct:.5},{activityPct:null},
      {source:'user-marker'},{source:'transcript'}])
      assert.throws(()=>sdk.validateEvidence({...index,records:[{...audio,...patch}]}),/activityPct/);
    const corrected={...record(3),source:'user-marker',corrects:audio.observationId,privacyScope:'local-only'};
    assert.equal(sdk.queryEvidence({...index,records:[audio,corrected]},{source:'audio-activity'}).total,0);
  });
  test(name+' evidence has bounded pages, real ranges and explicit provenance',()=>{
    const page = sdk.queryEvidence(fixture,{expected:{analyzer,assetDigest:fixture.assetDigest}});
    assert.equal(page.items.length,6);
    assert.equal(page.items[0].confidence,null);
    assert.equal(page.nextOffset,6);
    assert.equal(JSON.stringify(page).includes('hidden'),false);
    const tail = sdk.queryEvidence(fixture,{offset:12});
    assert.equal(tail.items[0].observationId,'obs-12');
    assert.equal(tail.nextOffset,null);
    assert.equal(sdk.queryEvidence(fixture,{startMs:50,endMs:100}).total,0);
    for (const opts of [{offset:-1},{limit:7},{expected:{assetDigest:'c'.repeat(64)}},
      {expected:{analyzer:{...analyzer,version:'2'}}},{expected:{analyzer:{...analyzer,inputDigest:'f'.repeat(64)}}}])
      assert.throws(()=>sdk.queryEvidence(fixture,opts),/INVALID_EVIDENCE/);
    for(const change of [{source:'recorded-event'},{sourceRangeMs:[0,2001]},{confidence:1.4},
      {region:{x:1,y:0,w:.1,h:.1}},{privacyScope:'public'},{analyzer:null},{corrects:'obs-1'}])
      assert.throws(()=>sdk.validateEvidence({...fixture,records:[{...record(0),...change}]}));
    for (const source of node.VALID_OBSERVATION_SOURCES)
      assert.equal(sdk.queryEvidence({...fixture,kind:'cvcap',records:[{...record(0),source}]},{source}).total,1);
  });
  test(name+' corrections preserve originals, suppress stale results and cannot broaden visibility',()=>{
    const before = {...fixture,records:[record(1)]};
    const fix = {...record(2),source:'user-marker',corrects:'obs-1',privacyScope:'local-only'};
    const after = {...fixture,records:[...before.records,fix]};
    assert.equal(sdk.queryEvidence(after).total,0);
    assert.equal(sdk.queryEvidence(after,{local:true}).items[0].observationId,'obs-2');
    assert.equal(sdk.queryEvidence(after,{local:true,endMs:200}).total,0);
    assert.equal(sdk.queryEvidence(before).items[0].observationId,'obs-1');
    for (const extra of [fix,{...fix,observationId:'obs-3'},
      {...fix,observationId:'obs-4',corrects:'obs-2',privacyScope:'summary'}])
      assert.throws(()=>sdk.queryEvidence({...after,records:[...after.records,extra]}));
  });
}
