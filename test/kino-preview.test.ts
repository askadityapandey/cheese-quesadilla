import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/session.ts';
import { Playback } from '../src/media/playback.ts';

test('edits during a pending Kino preview discard stale pixels and render the new timeline', async () => {
  const s = new Session('pending-kino.splice.json'); let finish = (_pixels: Uint8Array) => {}; let count = 0; const shown: number[] = [];
  s.engine.renderProjectFrame = async (_p, _at, w, h) => { if (++count === 1) return new Promise<Uint8Array>(done => { finish = done; }); return new Uint8Array(w * h * 4).fill(22); };
  const player = new Playback(s, pixels => shown.push(pixels[0]), () => {}); const first = player.requestFrame();
  s.edit({ type: 'ADD_CAPTION', caption: { id: 'new', startMs: 0, endMs: 1000, text: 'Latest', style: 'minimal', position: 'bottom' } }); finish(new Uint8Array(160 * 90 * 4).fill(11)); await first;
  await new Promise(r => setTimeout(r, 10)); assert.deepEqual(shown, [22]); assert.equal(count, 2); player.dispose(); await s.engine.dispose?.();
});
