import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import {
  LivingCharacterProvider,
  LIVING_EXPRESSIONS,
  LIVING_GAZE_PRESETS,
  LIVING_HEAD_PRESETS,
} from '../providers/living_character.js';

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
      headers: r.headers,
      body: r.status === 204 ? null : await r.json().catch(() => null),
    };
  };
}

test('Sprint 6.0 - Living Characters: Facial Expressions, Eye Movement & Natural Interactions', async (t) => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const cleanupFiles: string[] = [];

  try {
    const user1 = client(base);
    await user1('POST', '/api/auth/register', { email: 'director@auravo.studio', password: 'Password123!' });

    // Setup User 2 for tenant isolation checks
    const u2Token = '3333333333333333333333333333333333333333333333333333333333333333';
    const u2Hash = crypto.createHash('sha256').update(u2Token).digest('hex');
    db.prepare("INSERT INTO users(id, email, passwordHash) VALUES(2, 'competitor@auravo.studio', 'hash2')").run();
    db.prepare('INSERT INTO sessions VALUES(?, ?, ?)').run(u2Hash, 2, Date.now() + 3600000);

    const user2Client = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(base + p, {
        method,
        headers: { 'content-type': 'application/json', cookie: `sid=${u2Token}` },
        body: body ? JSON.stringify(body) : undefined,
      });
      return {
        status: r.status,
        headers: r.headers,
        body: r.status === 204 ? null : await r.json().catch(() => null),
      };
    };

    // Setup brands
    const b1Res = await user1('POST', '/api/brands', { name: 'Auravo Living Studio' });
    const b1 = b1Res.body.id;

    const b2Res = await user2Client('POST', '/api/brands', { name: 'Competitor Brand' });
    const b2 = b2Res.body.id;

    // Ensure test characters exist in DB via API
    const priyaImg = path.resolve('data/storage/images/char_priya_1795024716537.png');
    const mayaImg = path.resolve('data/storage/images/maya_portrait.jpg');

    assert.ok(fs.existsSync(priyaImg), 'Priya image exists');
    assert.ok(fs.existsSync(mayaImg), 'Maya image exists');

    const charPriyaRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Priya',
      description: 'Product Lead',
      personality: 'Analytical, engaging, photorealistic',
      appearance: 'Striking features, warm expression',
      referenceImage: priyaImg,
    });
    assert.equal(charPriyaRes.status, 201);
    const charPriya = charPriyaRes.body.id;

    const charMayaRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Maya',
      description: 'Creative Director',
      personality: 'Artistic, expressive',
      appearance: 'Exotic bone structure, sharp eyes',
      referenceImage: mayaImg,
    });
    assert.equal(charMayaRes.status, 201);
    const charMaya = charMayaRes.body.id;

    const charUser2Res = await user2Client('POST', '/api/characters', {
      brandId: b2,
      name: 'Secret Agent',
      description: 'Private Investigator',
      personality: 'Stealthy',
      appearance: 'Covert operative',
      referenceImage: priyaImg,
    });
    assert.equal(charUser2Res.status, 201);
    const charUser2 = charUser2Res.body.id;

    await t.test('1. Presets endpoint exposes facial expressions, gaze, and head motion', async () => {
      const res = await user1('GET', '/api/videos/living/presets');
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);

      const expressions = res.body.expressions;
      assert.ok(Array.isArray(expressions));
      assert.ok(expressions.some((e: any) => e.id === 'neutral'));
      assert.ok(expressions.some((e: any) => e.id === 'gentle_smile'));
      assert.ok(expressions.some((e: any) => e.id === 'happy'));
      assert.ok(expressions.some((e: any) => e.id === 'surprised'));
      assert.ok(expressions.some((e: any) => e.id === 'thinking'));

      const gaze = res.body.gazePresets;
      assert.ok(Array.isArray(gaze));
      assert.ok(gaze.some((g: any) => g.id === 'center'));
      assert.ok(gaze.some((g: any) => g.id === 'look_left'));
      assert.ok(gaze.some((g: any) => g.id === 'look_right'));

      const head = res.body.headPresets;
      assert.ok(Array.isArray(head));
      assert.ok(head.some((h: any) => h.id === 'subtle_breathing'));
    });

    await t.test('2. Landmark detection extracts sub-pixel features on Character 1 (Priya)', async () => {
      const res = await user1('POST', '/api/videos/living/detect-landmarks', {
        characterId: charPriya,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.characterId, charPriya);

      const lm = res.body.landmarks;
      assert.equal(lm.detected, true);
      assert.ok(lm.boundingBox.length === 4);
      assert.equal(lm.leftEye.length, 6);
      assert.equal(lm.rightEye.length, 6);
      assert.ok(lm.leftPupil !== undefined);
      assert.ok(lm.rightPupil !== undefined);
      assert.ok(lm.outerLips.length >= 12);
      assert.ok(lm.innerLips.length >= 6);
      assert.ok(lm.faceContour.length >= 10);
    });

    await t.test('3. Landmark detection is character-agnostic (Character 2: Maya)', async () => {
      const res = await user1('POST', '/api/videos/living/detect-landmarks', {
        characterId: charMaya,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.landmarks.detected, true);
      assert.equal(res.body.landmarks.leftEye.length, 6);
      assert.equal(res.body.landmarks.rightEye.length, 6);
    });

    await t.test('4. Procedural preview: Natural Eye Blink (Bilateral & Unilateral)', async () => {
      // Bilateral blink
      const resBlink = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        blinkL: 1.0,
        blinkR: 1.0,
      });
      assert.equal(resBlink.status, 200);
      assert.equal(resBlink.body.ok, true);
      assert.ok(resBlink.body.relativeUrl.startsWith('/data/storage/living/'));
      assert.ok(fs.existsSync(resBlink.body.imagePath));
      cleanupFiles.push(resBlink.body.imagePath);

      // Unilateral wink
      const resWink = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        blinkL: 1.0,
        blinkR: 0.0,
      });
      assert.equal(resWink.status, 200);
      assert.equal(resWink.body.ok, true);
      cleanupFiles.push(resWink.body.imagePath);
    });

    await t.test('5. Procedural preview: Eye Gaze Direction Shift', async () => {
      const resGazeLeft = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        gazeX: -0.75,
        gazeY: -0.1,
      });
      assert.equal(resGazeLeft.status, 200);
      assert.equal(resGazeLeft.body.ok, true);
      assert.ok(fs.existsSync(resGazeLeft.body.imagePath));
      cleanupFiles.push(resGazeLeft.body.imagePath);
    });

    await t.test('6. Procedural preview: Facial Expressions (Gentle Smile, Thinking)', async () => {
      const resSmile = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        expression: 'gentle_smile',
        exprIntensity: 1.0,
      });
      assert.equal(resSmile.status, 200);
      assert.equal(resSmile.body.ok, true);
      cleanupFiles.push(resSmile.body.imagePath);

      const resThinking = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        expression: 'thinking',
        exprIntensity: 1.0,
      });
      assert.equal(resThinking.status, 200);
      assert.equal(resThinking.body.ok, true);
      cleanupFiles.push(resThinking.body.imagePath);
    });

    await t.test('7. Procedural preview: Head Micro-Movement & Subtle Breathing', async () => {
      const resHead = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        headY: -1.8,
        headTiltDeg: 0.35,
      });
      assert.equal(resHead.status, 200);
      assert.equal(resHead.body.ok, true);
      cleanupFiles.push(resHead.body.imagePath);
    });

    await t.test('8. Tenant isolation & authorization security', async () => {
      // User 2 cannot detect landmarks on User 1's character
      const intrudeLm = await user2Client('POST', '/api/videos/living/detect-landmarks', {
        characterId: charPriya,
      });
      assert.equal(intrudeLm.status, 404);

      // User 2 cannot generate preview on User 1's character
      const intrudePreview = await user2Client('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        expression: 'gentle_smile',
      });
      assert.equal(intrudePreview.status, 404);

      // Unauthenticated request is rejected
      const anonRes = await fetch(`${base}/api/videos/living/detect-landmarks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ characterId: charPriya }),
      });
      assert.equal(anonRes.status, 401);
    });

    await t.test('9. Full Sequence Export (1.5s minimal test sequence) to verified MP4', async () => {
      const seqRes = await user1('POST', '/api/videos/living/generate-sequence', {
        characterId: charPriya,
        durationSec: 1.5,
        fps: 30,
      });
      assert.equal(seqRes.status, 201);
      assert.equal(seqRes.body.ok, true);
      assert.equal(seqRes.body.characterId, charPriya);
      assert.equal(seqRes.body.durationSec, 1.5);
      assert.equal(seqRes.body.fps, 30);
      assert.ok(seqRes.body.sha256.length === 64);
      assert.ok(fs.existsSync(seqRes.body.mp4Path));
      cleanupFiles.push(seqRes.body.mp4Path);
    });

  } finally {
    srv.close();
    for (const f of cleanupFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch (_) {}
    }
  }
});
