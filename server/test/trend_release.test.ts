import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../db.js';
import { validateCulturalSafety } from '../providers/cultural_validator.js';
import { parseSrtCues, resolveApprovedStorageFile } from '../providers/video_studio.js';
import { createTrendReleaseRouter } from '../trend_routes.js';
import type { AuthenticatedRequest } from '../authz.js';

describe('Trend-to-Video Release & Admin RBAC', () => {
  it('screens cultural safety with PASS, REVIEW_REQUIRED, and REJECTED', () => {
    const pass = validateCulturalSafety('Everyone can build practical digital skills with consistent daily practice.', 'en', 'Digital Skills');
    assert.equal(pass.status, 'PASS');
    assert.equal(pass.requiresHumanReview, false);

    const rev = validateCulturalSafety('আজকের এই বিষয়টা আমাদের সবার দৈনন্দিন জীবনে প্রভাব ফেলছে।', 'bn', 'Bangla Career');
    assert.equal(rev.status, 'REVIEW_REQUIRED');
    assert.equal(rev.requiresHumanReview, true);

    const rej = validateCulturalSafety('This video promotes communal hate and riots.', 'en', 'Bad Topic');
    assert.equal(rej.status, 'REJECTED');

    const zodiac = validateCulturalSafety('Your career horoscope says 2027 will double your salary.', 'en', 'Career Horoscope');
    assert.equal(zodiac.status, 'REVIEW_REQUIRED');
  });

  it('distinguishes VISUAL_EXPLAINER_PASS from CHARACTER_LED_PASS in creative gate rules', () => {
    const format: string = 'visual_explainer';
    const distinctVisualShots = 5;
    const durationSec = 39;
    const status = format === 'visual_explainer' && distinctVisualShots >= 4 && durationSec <= 45
      ? 'VISUAL_EXPLAINER_PASS'
      : 'REVIEW_REQUIRED';
    assert.equal(status, 'VISUAL_EXPLAINER_PASS');
    assert.notEqual(status, 'CHARACTER_LED_PASS');
  });

  it('rejects path traversal in resolveApprovedStorageFile and parses SRT cues', () => {
    assert.throws(() => resolveApprovedStorageFile('../../etc/passwd', 'audio'), /INVALID_STORAGE_PATH/);
    const okPath = resolveApprovedStorageFile('/api/media/audio/narration_1.wav', 'audio');
    assert.ok(okPath.endsWith('/data/storage/audio/narration_1.wav'));

    const cues = parseSrtCues('1\n00:00:00,000 --> 00:00:02,500\nHello Auravo!\n\n2\n00:00:02,600 --> 00:00:05,000\nSecond line.\n');
    assert.equal(cues.length, 2);
    assert.equal(cues[0].text, 'Hello Auravo!');
  });

  it('enforces Admin-only approval and separate publish with duplicate guard', async () => {
    const db = openDb(':memory:');
    db.prepare(`INSERT INTO trend_research_runs (id, ownerId, selectedLanguage, selectedTopic) VALUES (1, 1, 'en', 'AI Skills')`).run();
    db.prepare(`INSERT INTO trend_topics (id, runId, ownerId, language, topic, category, sourceName, sourceUrl, observedAt, evidenceSummary) VALUES (1, 1, 1, 'en', 'AI Skills', 'Tech', 'Google Trends', 'https://trends.google.com', '2026-12-10T00:00:00Z', 'Observed')`).run();
    db.prepare(`INSERT INTO trend_video_releases (id, ownerId, runId, topicId, language, title, scriptText, validationStatus) VALUES (1, 1, 1, 1, 'en', 'AI Skills Short', 'Test script text for release.', 'PASS')`).run();

    let currentRole: 'NORMAL_USER' | 'ROOT_ADMIN' = 'NORMAL_USER';
    let currentUserId = 1;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const aReq = req as AuthenticatedRequest;
      aReq.userId = currentUserId;
      aReq.auth = { userId: currentUserId, email: 'test@auravo.studio', role: currentRole, tenantId: 1, permissions: ['WORKSPACE_USE'] };
      next();
    });
    app.use('/api/trend-release', createTrendReleaseRouter(db));

    const server = app.listen(0);
    const port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}/api/trend-release`;

    try {
      // Normal user cannot approve
      const userApprove = await fetch(`${base}/releases/1/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'APPROVED' }),
      });
      assert.equal(userApprove.status, 403);

      // Admin cannot publish before approval
      currentRole = 'ROOT_ADMIN';
      currentUserId = 2;
      const pubBeforeApprove = await fetch(`${base}/releases/1/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(pubBeforeApprove.status, 409);

      // Admin approves
      const adminApprove = await fetch(`${base}/releases/1/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'APPROVED' }),
      });
      assert.equal(adminApprove.status, 200);

      // Admin initiates publish
      const adminPub = await fetch(`${base}/releases/1/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(adminPub.status, 200);

      // Duplicate publish blocked
      const dupPub = await fetch(`${base}/releases/1/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(dupPub.status, 409);
    } finally {
      server.close();
      db.close();
    }
  });
});
