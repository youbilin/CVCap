import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileTimeline, projectTiming, readDeliveryTiming, TIMING_SCHEMA } from '../index.js';
import { compileTimeline as browser } from '../browser.js';

const { edit, durationMs, events, expected } = JSON.parse(readFileSync(new URL('../fixtures/timing.json', import.meta.url)));
const plan = compileTimeline(edit.cuts, edit.speedRamps, durationMs);

test('review drops deleted events, keeps exclusive seams and rebases the camera outage', () => {
  assert.equal(browser, compileTimeline);
  assert.deepEqual(projectTiming(plan, edit, events, true), expected);
  assert.deepEqual([0,1999,2000,3999,4000,9999,10000,13000].map(plan.visibleAt), [0,1999,null,null,2000,5999,6000,null]);
  assert.deepEqual(plan.visibleIntervals([{ startMs: 1500, endMs: 7200 }]), [[1500,4600]]);
  assert.deepEqual(plan.visibleIntervals(edit.cuts), []);
  assert.equal(plan.sourceAt(5750),9500);
  assert.equal(compileTimeline([{startMs:0,endMs:99}],[],99).visibleAt(9),null);
});

test('omit sensitive events, masks and all arbitrary content', () => {
  const masked = { ...edit, redactions: [{startMs:5000,endMs:6600}] };
  const extras = [{t:0,kind:'key',keys:'secret'}, {t:50,kind:'click',target:{isPassword:true}}];
  assert.deepEqual(projectTiming(plan, masked, events.concat(extras), false), {
    durationMs:9000, clicksMs:[5750], cameraGapsMs:[], hasRedactions:true
  });
  const hash = 'a'.repeat(64);
  const doc = { schema: TIMING_SCHEMA, videoSha256: hash, ...expected, title:'secret' };
  assert.deepEqual(readDeliveryTiming(doc,hash),expected);
  assert.throws(() => readDeliveryTiming(doc,'b'.repeat(64)),/MISMATCH/);
  for (const invalid of [{clicksMs:[9000]}, {clicksMs:[2,1]}, {cameraGapsMs:[[2,1]]}, {cameraGapsMs:[[0,1,'secret']]}]) {
    assert.throws(() => readDeliveryTiming({...doc,...invalid},hash), /INVALID/);
  }
});
