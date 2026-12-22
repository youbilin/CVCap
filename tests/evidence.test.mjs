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
