import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as node from '../index.js';
import * as browser from '../browser.js';
const read=suffix=>JSON.parse(fs.readFileSync(new URL('../fixtures/media-index'+suffix+'.json',import.meta.url)));
for(const sdk of [node,browser]) test((sdk===node?'Node':'Browser')+' stream clocks, orientation, gaps and malformed inventories',()=>{
  const i=sdk.validateMediaIndex(read('')), v=i.streams[1];
  assert.equal(sdk.mediaTimeMs(i,2,'9702'),120);
  const locate=ms=>sdk.locateMediaFrame(i,0,['16384','16896','17920'],ms,'18944');
  assert.equal(locate(999).offset,0);
  assert.equal(locate(1000).startMs,1000);
  assert.equal(locate(1900),null);
  assert.equal(locate(800),null);
  assert.throws(()=>sdk.locateMediaFrame(i,0,['123','123'],0,'124'));
  assert.throws(()=>sdk.validateMediaIndex(read('-invalid')),/streamIndex/);
  assert.throws(()=>sdk.validateMediaIndex(i,'wrong'),/assetDigest/);
  for(const bad of [{timeBase:['0','1']},{rotationDeg:45},{displaySize:[320,180]},{startPts:3}]){
    assert.throws(()=>sdk.validateMediaIndex({...i,streams:[{...v,...bad}]}));
  }
  assert.equal(sdk.validateMediaIndex({...i,streams:[v],durationMs:null}).streams.length,1);
  for(const rotationDeg of [0,90,180,270]){
    const s={...v,rotationDeg};
    for(const point of [[0,0],[320,180],[43,76]]){
      const back=sdk.mapMediaPoint(s,sdk.mapMediaPoint(s,point),true);
      assert.ok(point.every((n,j)=>Math.abs(n-back[j])<1e-8));
    }
  }
  assert.deepEqual(sdk.mapMediaPoint(v,[320,0]),[0,0]);
  assert.equal(sdk.mediaTimeMs({...i,originUs:'9007199254740992000',streams:[{...v,timeBase:['1','1000000']}]},
    0,'9007199254740992001'),.001);
});
