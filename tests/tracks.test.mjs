import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from './cli.mjs';
import { CvcapWriter, openCvcap, listMediaTracks, validateManifest, normalizeEditRecipe, openCvcapFromBuffers } from '../index.js';

test('v2 Node and Rust interop, v1 inference and invalid declarations', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cvcap-tracks-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fromRust = path.join(root, 'rust.cvcap');
  const rust = runCli(['generate', fromRust, 'cvf-tile-qoi', '--v2']);
  assert.equal(rust.status, 0, String(rust.stderr));
  const native = await openCvcap(fromRust);
  assert.equal(native.manifest.schema, 'clickvideo.cvcap/2');
  assert.equal(listMediaTracks(native.manifest)[1].status, 'unknown');
  await native.getFrameAt(100);
  await native.close();

  const dir = path.join(root, 'node.cvcap');
  const writer = new CvcapWriter(dir, { width:32, height:32, formatVersion:2, encoding:'cvf-tile-qoi' });
  const wav = Buffer.alloc(44 + 19200);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(2,22);
  wav.writeUInt32LE(48000,24); wav.writeUInt32LE(192000,28); wav.writeUInt16LE(4,32); wav.writeUInt16LE(16,34);
  wav.write('data',36); wav.writeUInt32LE(wav.length-44,40);
  const wave = path.join(root, 'input.wav');
  fs.writeFileSync(wave,wav);
  writer.attachAudio({ micAudioPath: wave });
  writer.attachAudioTrack('voice','narration',wave);
  await writer.writeFrame(0, new Uint8Array(32*32*4).fill(255));
  const { manifest } = await writer.finish({durationMs:100});
  assert.equal(manifest.mediaTracks.length,5);
  const verify = runCli(['verify',dir]);
  assert.equal(verify.status,0,String(verify.stderr));
  const read = rel => fs.readFileSync(path.join(dir,rel));
  const browser = openCvcapFromBuffers({ manifest, framesIdx:read('screen/frames.idx'), screenCvf:read('screen/screen.cvf') });
  assert.equal((await browser.getFrameAt(0)).data[0],255);
  await browser.close();
  const v1 = {...manifest, schema:'clickvideo.cvcap/1'};
  delete v1.mediaTracks; delete v1.timeBase;
  assert.equal(listMediaTracks(v1)[1].status,'recorded');
  assert.equal(listMediaTracks(v1)[2].status,'unknown');
  assert.equal(v1.mediaTracks,undefined);
  for (const patch of [{id:'mic'}, {path:'../a.wav'}, {path:null}, {durationMs:-1}, {status:'failed'}]) {
    const invalid = structuredClone(manifest);
    Object.assign(invalid.mediaTracks[4],patch);
    assert.equal(validateManifest(invalid).ok,false);
    fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(invalid));
    assert.notEqual(runCli(['verify',dir]).status,0);
  }
  const edit = normalizeEditRecipe({extensions:{test:1},audio:{clips:[1]}});
  assert.equal(edit.extensions.test,1);
  assert.deepEqual(edit.audio.clips,[1]);
});
