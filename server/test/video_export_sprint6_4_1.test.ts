import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { SQLitePersistenceAdapter } from '../coordinator/persistence.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import { KineticPortraitureProvider } from '../providers/kinetic_portraiture.js';
import { validateComposedVideo } from '../providers/video_studio.js';
import { runManagedChildProcess, ResourceAdmissionError } from '../runtime/resource_admission.js';

function client(base: string) {
  let cookie = '';
  return async (method: string, p: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return {
      status: r.status,
      body: r.status === 204 ? null : await r.json().catch(() => null),
    };
  };
}

test('Sprint 6.4.1 - Bounded Video Export, Coordinator Reservation & Multi-Scene Support', async (t) => {
  const db = openDb(':memory:');
  const persistence = new SQLitePersistenceAdapter(db);
  const coordinator = new ResourceCoordinator({ persistence });
  const app = createApp(db, { providers: { coordinator } });
  const srv = app.listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
  const cleanupFiles: string[] = [];

  try {
    const user1 = client(base);
    await user1('POST', '/api/auth/register', { email: 'creator@auravo.studio', password: 'Password123!' });
    const brandId = (await user1('POST', '/api/brands', { name: 'Auravo M3 Pro Test' })).body.id;

    const refImagePath = path.resolve('docs/sprint5_3_evidence/neutral_candidate_1.png');
    assert.ok(fs.existsSync(refImagePath), 'Canonical neutral image fixture must exist');

    const charId = (
      await user1('POST', '/api/characters', {
        brandId,
        name: 'Aria Dev',
        appearance: 'Classic studio portrait',
        referenceImage: refImagePath,
      })
    ).body.id;

    await t.test('1. 2-scene timeline composition preserves user scenes, acquires & releases coordinator reservation', async () => {
      assert.equal(coordinator.getState(), 'IDLE');

      const res = await user1('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: charId,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        scenes: [
          {
            cameraPreset: 'push_in',
            durationSec: 2.0,
            titleText: 'Scene One: Intro',
            subtitleText: 'Aria First Scene',
            transitionToNext: 'crossfade',
          },
          {
            cameraPreset: 'pull_out',
            durationSec: 2.0,
            titleText: 'Scene Two: Outro',
            subtitleText: 'Aria Final Scene',
            transitionToNext: 'cut',
          },
        ],
        audioTrack: 'none',
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.metadata.scenes.length, 2, '2-scene payload must NOT be replaced by 3 default scenes');
      assert.equal(res.body.metadata.scenes[0].titleText, 'Scene One: Intro');
      assert.equal(res.body.metadata.scenes[1].titleText, 'Scene Two: Outro');
      // 2.0 + 2.0 - 0.5 = 3.5s
      assert.ok(res.body.durationSec >= 3.3 && res.body.durationSec <= 3.7, `Expected ~3.5s, got ${res.body.durationSec}s`);
      assert.equal(res.body.width, 1080);
      assert.equal(res.body.height, 1920);
      assert.equal(res.body.probe.hasAudio, false);
      assert.equal(coordinator.getState(), 'IDLE', 'Coordinator must return to IDLE after render');

      const resvs = db.prepare('SELECT resourceType, status FROM resource_reservations ORDER BY acquiredAt DESC').all() as any[];
      assert.ok(resvs.length >= 1, 'Resource reservation must be persisted');
      assert.equal(resvs[0].resourceType, 'CPU_VIDEO_RENDER');
      assert.equal(resvs[0].status, 'RELEASED');

      cleanupFiles.push(res.body.videoPath);
      if (res.body.thumbnailUrl) cleanupFiles.push(path.resolve('./data/storage/videos', path.basename(res.body.thumbnailUrl)));
      if (res.body.contactSheetUrl) cleanupFiles.push(path.resolve('./data/storage/videos', path.basename(res.body.contactSheetUrl)));

      const probe = await validateComposedVideo(res.body.videoPath, {
        width: 1080,
        height: 1920,
        minDuration: 3.3,
        expectAudio: false,
      });
      assert.equal(probe.videoCodec, 'h264');
      assert.equal(probe.fps, 30);
    });

    await t.test('2. Non-zero FFmpeg exit rejects cleanly and releases reservation back to IDLE', async () => {
      await assert.rejects(
        () =>
          runManagedChildProcess('ffmpeg', ['-nostdin', '-v', 'error', '-i', '/nonexistent/missing_input_641.mp4', '-f', 'null', '-'], {
            timeoutMs: 5000,
          }),
        (err: any) => err instanceof ResourceAdmissionError && err.code === 'RUNTIME_EXECUTION_FAILURE',
      );

      const kp = new KineticPortraitureProvider(db, coordinator);
      const ac = new AbortController();
      ac.abort();
      await assert.rejects(
        () =>
          kp.composeTimeline({
            characterId: charId,
            title: 'Aborted Export',
            aspectRatio: '9:16',
            scenes: [
              { id: 's1', title: 'S1', durationSec: 1.5, cameraPreset: 'push_in', transition: 'cut' },
              { id: 's2', title: 'S2', durationSec: 1.5, cameraPreset: 'pull_out', transition: 'cut' },
            ],
            signal: ac.signal,
          }),
        (err: any) => err instanceof ResourceAdmissionError && err.code === 'JOB_CANCELLED',
      );
      assert.equal(coordinator.getState(), 'IDLE', 'Cancelled render must leave coordinator IDLE');
    });
  } finally {
    srv.close();
    db.close();
    for (const f of cleanupFiles) {
      if (f && fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {}
      }
    }
  }
});
