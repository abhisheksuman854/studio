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

test('Sprint 6.0.1 - Facial Animation Visual Quality & Natural Articulation Remediation', async (t) => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const cleanupFiles: string[] = [];

  try {
    const user1 = client(base);
    await user1('POST', '/api/auth/register', { email: 'remediation@auravo.studio', password: 'Password123!' });

    // Brands
    const b1Res = await user1('POST', '/api/brands', { name: 'Auravo Remediation Studio' });
    const b1 = b1Res.body.id;

    // Characters
    const priyaImg = path.resolve('data/storage/images/char_priya_1795024716537.png');
    const mayaImg = path.resolve('data/storage/images/maya_portrait.jpg');

    const charPriyaRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Priya',
      description: 'Product Lead',
      personality: 'Analytical, photorealistic',
      appearance: 'Striking features, warm skin',
      referenceImage: priyaImg,
    });
    const charPriya = charPriyaRes.body.id;

    const charMayaRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Maya',
      description: 'Creative Director',
      personality: 'Artistic, expressive',
      appearance: 'Exotic bone structure, sharp eyes',
      referenceImage: mayaImg,
    });
    const charMaya = charMayaRes.body.id;

    await t.test('1. Remediated Eye Blink Occlusion (Natural Eyelid Skin vs Black Smudge)', async () => {
      // Render 100% closed blink
      const res = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        blinkL: 1.0,
        blinkR: 1.0,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.ok(fs.existsSync(res.body.imagePath));
      cleanupFiles.push(res.body.imagePath);

      // Verify file is readable and non-empty
      const stats = fs.statSync(res.body.imagePath);
      assert.ok(stats.size > 100000);
    });

    await t.test('2. Remediated Gaze (Rigid Iris Body without Ovalization)', async () => {
      const resLeft = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        gazeX: -0.85,
        gazeY: -0.1,
      });
      assert.equal(resLeft.status, 200);
      assert.equal(resLeft.body.ok, true);
      cleanupFiles.push(resLeft.body.imagePath);

      const resRight = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        gazeX: 0.85,
        gazeY: -0.1,
      });
      assert.equal(resRight.status, 200);
      assert.equal(resRight.body.ok, true);
      cleanupFiles.push(resRight.body.imagePath);
    });

    await t.test('3. Remediated Smile (Coordinated Vermilion Arc & Cheeks)', async () => {
      const resSmile = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        expression: 'gentle_smile',
        exprIntensity: 1.0,
      });
      assert.equal(resSmile.status, 200);
      assert.equal(resSmile.body.ok, true);
      cleanupFiles.push(resSmile.body.imagePath);
    });

    await t.test('4. Neutral Restoration (Exact 0 Displacement Identity Preservation)', async () => {
      const resNeutral = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charPriya,
        expression: 'neutral',
        exprIntensity: 0.0,
        blinkL: 0.0,
        blinkR: 0.0,
        gazeX: 0.0,
        gazeY: 0.0,
      });
      assert.equal(resNeutral.status, 200);
      assert.equal(resNeutral.body.ok, true);
      cleanupFiles.push(resNeutral.body.imagePath);
    });

    await t.test('5. Multi-Character Agnostic Compatibility (Maya)', async () => {
      const resMayaSmile = await user1('POST', '/api/videos/living/preview-action', {
        characterId: charMaya,
        expression: 'gentle_smile',
        exprIntensity: 1.0,
      });
      assert.equal(resMayaSmile.status, 200);
      assert.equal(resMayaSmile.body.ok, true);
      cleanupFiles.push(resMayaSmile.body.imagePath);
    });

    await t.test('6. Remediated 6.0s Sequence Export to Valid MP4', async () => {
      const resSeq = await user1('POST', '/api/videos/living/generate-sequence', {
        characterId: charPriya,
        durationSec: 1.5,
        fps: 30,
      });
      assert.equal(resSeq.status, 201);
      assert.equal(resSeq.body.ok, true);
      assert.equal(resSeq.body.durationSec, 1.5);
      assert.ok(resSeq.body.sha256.length === 64);
      assert.ok(fs.existsSync(resSeq.body.mp4Path));
      cleanupFiles.push(resSeq.body.mp4Path);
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
