import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { openDb } from '../db.js';
import { createVideoStudioRouter } from '../video_studio.js';
import { LivingCharacterProvider } from '../providers/living_character.js';
import { LivePortraitFaceAnimatorProvider } from '../providers/face_animator.js';
import {
  FailClosedPhotorealisticFaceProvider,
  PhotorealisticProviderUnavailableError,
  buildDefaultTenSecondPerformanceSpec,
  normalizeFrameControls,
  validatePerformanceTimeline,
  type IPhotorealisticFaceAnimatorProvider,
} from '../providers/photorealistic_face_animator.js';

function invokeRouter(
  router: express.Router,
  method: 'GET' | 'POST',
  url: string,
  body?: Record<string, unknown>,
  userId = 1,
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req: any = {
      method,
      url,
      originalUrl: url,
      path: url,
      headers: { 'content-type': 'application/json' },
      body: body ?? {},
      userId,
      user: { id: userId },
      session: { userId },
    };
    const res: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    (router as any).handle(req, res, (err: any) => {
      if (err) reject(err);
      else resolve({ status: 404, body: { error: 'Not Found' } });
    });
  });
}

test('Photorealistic provider fails closed on 8 GB M1 and 18 GB unconfigured hosts, excluding non-commercial deps', async () => {
  const provider = new FailClosedPhotorealisticFaceProvider();

  const officeStatus = provider.probeAvailability({
    totalRamBytes: 8 * 1024 * 1024 * 1024,
    cudaAvailable: false,
  });
  assert.equal(officeStatus.available, false);
  assert.equal(officeStatus.status, 'UNAVAILABLE_HARDWARE');
  assert.equal(officeStatus.isPhotorealistic, true);
  assert.ok(officeStatus.forbiddenDependenciesExcluded.includes('insightface'));
  assert.ok(officeStatus.forbiddenDependenciesExcluded.includes('ip-adapter-faceid'));

  const homeStatus = provider.probeAvailability({
    totalRamBytes: 18 * 1024 * 1024 * 1024,
    cudaAvailable: false,
  });
  assert.equal(homeStatus.available, false);
  assert.equal(homeStatus.status, 'NOT_IMPLEMENTED');

  const tmpImg = path.join(os.tmpdir(), `auravo_p1_${Date.now()}.png`);
  fs.writeFileSync(tmpImg, Buffer.from([137, 80, 78, 71]));
  try {
    await assert.rejects(
      () =>
        provider.renderPreviewFrame({
          sourceImagePath: tmpImg,
          controls: normalizeFrameControls({ eyeGaze: { horizontal: -0.5, vertical: 0 } }),
        }),
      (err: unknown) => err instanceof PhotorealisticProviderUnavailableError,
    );
  } finally {
    fs.rmSync(tmpImg, { force: true });
  }
});

test('Default 10s 7-phase performance spec is temporally consistent and covers gaze, blink, expression', () => {
  const spec = buildDefaultTenSecondPerformanceSpec(30);
  const validation = validatePerformanceTimeline(spec);

  assert.equal(validation.valid, true, validation.errors.join('; '));
  assert.equal(spec.durationSec, 10.0);
  assert.equal(spec.fps, 30);
  assert.equal(validation.totalFrames, 300);
  assert.equal(spec.preserveIdentity, true);

  const phases = spec.keyframes.map((k) => k.phase).join(' | ');
  assert.match(phases, /forward gaze/i);
  assert.match(phases, /left/i);
  assert.match(phases, /right/i);
  assert.match(phases, /natural blink/i);
  assert.match(phases, /expression change/i);
  assert.match(phases, /neutral/i);
});

test('LivePortraitFaceAnimatorProvider never silently falls back to 2D FFmpeg zoompan', async () => {
  const animator = new LivePortraitFaceAnimatorProvider();
  const tmpImg = path.join(os.tmpdir(), `auravo_face_${Date.now()}.png`);
  fs.writeFileSync(tmpImg, Buffer.from([137, 80, 78, 71]));
  try {
    await assert.rejects(
      () => animator.animateFace({ sourceImagePath: tmpImg, durationSec: 2 }),
      /PHOTOREALISTIC_PROVIDER_UNAVAILABLE/,
    );
  } finally {
    fs.rmSync(tmpImg, { force: true });
  }
});

test('LivingCharacterProvider is explicitly isolated as non-photorealistic legacy 2D', () => {
  const db = openDb(':memory:');
  try {
    const legacy = new LivingCharacterProvider(db);
    assert.equal(legacy.isPhotorealistic, false);
    assert.equal(legacy.qualityTier, 'LEGACY_EXPERIMENTAL_2D');
  } finally {
    db.close();
  }
});

test('Video Studio photorealistic-face routes report honest status, fail closed by default, and work with injected neural provider', async () => {
  const db = openDb(':memory:');
  const tmpImg = path.join(os.tmpdir(), `auravo_char_${Date.now()}.png`);
  fs.writeFileSync(tmpImg, Buffer.from([137, 80, 78, 71]));

  try {
    db.prepare('INSERT INTO users (id, email, passwordHash) VALUES (1, ?, ?)').run(
      'owner@auravo.local',
      'hash',
    );
    db.prepare('INSERT INTO brands (id, ownerId, name, tone) VALUES (1, 1, ?, ?)').run(
      'Auravo',
      'clean',
    );
    db.prepare(
      'INSERT INTO characters (id, ownerId, brandId, name, description, referenceImage) VALUES (1, 1, 1, ?, ?, ?)',
    ).run('Elena', 'host', tmpImg);

    // 1. Default fail-closed router
    const defaultRouter = createVideoStudioRouter(db);
    const statusRes = await invokeRouter(defaultRouter, 'GET', '/photorealistic-face/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.provider.available, false);
    assert.equal(statusRes.body.defaultPerformance.durationSec, 10);

    const previewFail = await invokeRouter(defaultRouter, 'POST', '/photorealistic-face/preview', {
      characterId: 1,
      eyeGaze: { horizontal: -0.65, vertical: 0 },
    });
    assert.equal(previewFail.status, 503);
    assert.equal(previewFail.body.code, 'PHOTOREALISTIC_PROVIDER_UNAVAILABLE');

    const otherTenant = await invokeRouter(
      defaultRouter,
      'POST',
      '/photorealistic-face/render-performance',
      { characterId: 1 },
      999,
    );
    assert.equal(otherTenant.status, 404);

    // 2. Router with injected commercially cleared neural provider
    const mockNeuralProvider: IPhotorealisticFaceAnimatorProvider = {
      providerId: 'mock_cleared_neural_v1',
      probeAvailability: () => ({
        available: true,
        status: 'AVAILABLE',
        providerId: 'mock_cleared_neural_v1',
        isPhotorealistic: true,
        licenceStatus: 'COMMERCIAL_CLEARED',
        blockerReason: null,
        hostRamBytes: 18 * 1024 * 1024 * 1024,
        minRequiredRamBytes: 16 * 1024 * 1024 * 1024,
        forbiddenDependenciesExcluded: ['insightface'],
      }),
      renderPreviewFrame: async () => ({
        providerId: 'mock_cleared_neural_v1',
        isPhotorealistic: true,
        outputPath: '/tmp/mock_preview.png',
        relativeUrl: '/api/media/living/mock_preview.png',
      }),
      renderPerformance: async (req) => ({
        providerId: 'mock_cleared_neural_v1',
        isPhotorealistic: true,
        outputPath: '/tmp/mock_perf.mp4',
        relativeUrl: '/api/media/videos/mock_perf.mp4',
        durationSec: req.spec.durationSec,
        fps: req.spec.fps,
        frameCount: req.spec.durationSec * req.spec.fps,
      }),
    };

    const enabledRouter = createVideoStudioRouter(db, undefined, mockNeuralProvider);
    const renderOk = await invokeRouter(enabledRouter, 'POST', '/photorealistic-face/render-performance', {
      characterId: 1,
      fps: 30,
      durationSec: 10,
    });
    assert.equal(renderOk.status, 201);
    assert.equal(renderOk.body.isPhotorealistic, true);
    assert.equal(renderOk.body.frameCount, 300);
  } finally {
    fs.rmSync(tmpImg, { force: true });
    db.close();
  }
});
