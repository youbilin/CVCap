import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as node from '../index.js';
import * as browser from '../browser.js';

const index=JSON.parse(fs.readFileSync(new URL('../fixtures/media-index.json',import.meta.url)));
const ref={schema:'clickvideo.media-proxy/1',assetDigest:index.assetDigest,proxyDigest:'e'.repeat(64),
  fps:30,startFrame:10,frameCount:45,videoStream:0,audioStream:2};
for(const sdk of [node,browser]){
  test((sdk===node?'Node':'Browser')+' cut identity follows the chosen original stream across proxies',()=>{
    const moved={...ref,startFrame:17,frameCount:38,proxyDigest:'b'.repeat(64),audioStream:1};
    const first=sdk.proxySourceSlice(ref,'video',7,38);
    assert.deepEqual(first,{assetDigest:index.assetDigest,kind:'video',streamIndex:0,start:17000,end:55000,timeScale:30});
    assert.deepEqual(first,sdk.proxySourceSlice(moved,'video',0,38));
    assert.notDeepEqual(sdk.proxySourceSlice(ref,'audio',7,38),sdk.proxySourceSlice(moved,'audio',0,38));
    assert.notDeepEqual(first,sdk.proxySourceSlice({...moved,assetDigest:'a'.repeat(64)},'video',0,38));
    assert.throws(()=>sdk.proxySourceSlice(moved,'video',1,38),/Outside/);
    assert.throws(()=>sdk.proxySourceSlice({...ref,audioStream:'mute'},'audio',0),/No selected/);
    assert.throws(()=>sdk.proxySourceSlice(ref,'other',0),/kind/);
  });
  test((sdk===node?'Node':'Browser')+' reusable windows preserve the source clock and version',()=>{
    assert.equal(sdk.validateMediaProxy(ref,index),ref);
    assert.deepEqual(sdk.proxySourceRange(ref,0,15),{start:10000,end:25000,timeScale:30});
    assert.equal(sdk.proxySourceRange(ref,15,30).start,25000);
    const range=sdk.proxySourceRange(ref,20);
    const locate=n=>sdk.locateMediaFrame(index,0,['16384','16896','17920'],n,'18944',range.timeScale);
    assert.equal(locate(range.start-1).pts,'16384');
    assert.equal(locate(range.start).pts,'16896');
    for(const args of [[45],[44,2],[0,0],[-1],[1.5]])assert.throws(()=>sdk.proxySourceRange(ref,...args));
    for(const bad of [{audioStream:3},{videoStream:1},{assetDigest:'0'.repeat(64)},
      {fps:0},{frameCount:51},{startFrame:1e14},{proxyDigest:0}])
      assert.throws(()=>sdk.validateMediaProxy({...ref,...bad},index));
    assert.deepEqual(sdk.diagnoseMediaProxy(ref,ref),[]);
    assert.deepEqual(sdk.diagnoseMediaProxy(ref,{proxyDigest:'a'.repeat(64)}),['SOURCE_MISSING','PROXY_CHANGED']);
    assert.deepEqual(sdk.diagnoseMediaProxy(ref,{assetDigest:'a'.repeat(64)}),['SOURCE_CHANGED','PROXY_MISSING']);
    assert.throws(()=>sdk.locateMediaFrame(index,0,['16384'],1,'18944',0));
  });
}
