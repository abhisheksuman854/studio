import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import {
  CAMERA_PRESETS,
  TRANSITION_PRESETS,
  EXPORT_PRESETS,
  KineticPortraitureProvider,
} from '../providers/kinetic_portraiture.js';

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

test('Sprint 5.8 - Kinetic Portraiture MVP & Three-Scene Video Workflow', async (t) => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const cleanupFiles: string[] = [];

  try {
    const user1 = client(base);

    // 1. Setup User 1 via registration
    await user1('POST', '/api/auth/register', { email: 'creator@auravo.studio', password: 'Password123!' });

    // 2. Setup User 2 directly in DB for tenant isolation testing
    const u2Token = '2222222222222222222222222222222222222222222222222222222222222222';
    const u2Hash = crypto.createHash('sha256').update(u2Token).digest('hex');
    db.prepare("INSERT INTO users(id, email, passwordHash) VALUES(2, 'intruder@auravo.studio', 'hash2')").run();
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

    // 3. Setup Brand and Character for User 1
    const b1 = (await user1('POST', '/api/brands', { name: 'Auravo Studios' })).body.id;
    const b2 = (await user2Client('POST', '/api/brands', { name: 'Intruder Brand' })).body.id;

    // Use canonical neutral candidate 1 image as reference
    const refImagePath = path.resolve('docs/sprint5_3_evidence/neutral_candidate_1.png');
    assert.ok(fs.existsSync(refImagePath), 'Canonical reference image must exist on disk');

    const char1Res = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Aria Dev (Neutral Pose Foundation)',
      description: 'Canonical fictional character foundation',
      age: 26,
      personality: 'Focused, calm, and articulate AI software architect',
      appearance: 'Modern professional attire, neutral upright standing pose',
      clothingStyle: 'Contemporary tech minimalist',
      visualPrompt: 'Original fictional character portrait',
      negativePrompt: '',
      voiceStyle: 'Samantha',
      referenceImage: refImagePath,
      generationModel: 'flux_neutral_pose_v1',
    });
    assert.equal(char1Res.status, 201);
    const char1Id = char1Res.body.id;

    // ------------------------------------------------------------------------
    // TEST 1: Preset Discovery
    // ------------------------------------------------------------------------
    await t.test('1. Preset Discovery returns camera presets, transitions, and export options', async () => {
      const res = await user1('GET', '/api/videos/kinetic/presets');
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(Array.isArray(res.body.cameraPresets), true);
      assert.equal(res.body.cameraPresets.length, 8);
      assert.equal(Array.isArray(res.body.transitions), true);
      assert.equal(res.body.transitions.length, 4);
      assert.equal(Array.isArray(res.body.aspectRatios), true);
      assert.equal(res.body.aspectRatios.length, 3);
      assert.equal(Array.isArray(res.body.canvasStyles), true);

      const presetIds = res.body.cameraPresets.map((p: any) => p.id);
      assert.deepEqual(presetIds.sort(), [
        'diagonal',
        'pan_down',
        'pan_left',
        'pan_right',
        'pan_up',
        'pull_out',
        'push_in',
        'subtle_float',
      ]);
    });

    // ------------------------------------------------------------------------
    // TEST 2: Single-Scene Preview
    // ------------------------------------------------------------------------
    let previewClipUrl = '';
    let previewClipSha = '';
    await t.test('2. Single-scene preview renders valid MP4 clip with zoompan camera', async () => {
      const res = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'push_in',
          durationSec: 1.5,
          titleText: 'Meet Aria Dev',
          subtitleText: 'Autonomous AI Architect',
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.ok(res.body.clipUrl);
      assert.equal(res.body.width, 1080);
      assert.equal(res.body.height, 1920);
      assert.equal(res.body.fps, 30);
      assert.ok(res.body.durationSec >= 1.4 && res.body.durationSec <= 1.7);
      assert.equal(typeof res.body.sha256, 'string');
      assert.equal(res.body.sha256.length, 64);

      previewClipUrl = res.body.clipUrl;
      previewClipSha = res.body.sha256;
      cleanupFiles.push(res.body.clipPath);
    });

    // ------------------------------------------------------------------------
    // TEST 3: Camera Preset Diversity
    // ------------------------------------------------------------------------
    await t.test('3. Camera presets (pull_out and subtle_float) render cleanly', async () => {
      const resPullOut = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'pull_out',
          durationSec: 1.5,
          titleText: 'Aria Closing',
          subtitleText: 'End of scene',
        },
      });
      assert.equal(resPullOut.status, 200);
      assert.equal(resPullOut.body.ok, true);
      cleanupFiles.push(resPullOut.body.clipPath);

      const resFloat = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        aspectRatio: '9:16',
        canvasStyle: 'blurred_backdrop',
        scene: {
          cameraPreset: 'subtle_float',
          durationSec: 1.5,
          titleText: 'Aria in Focus',
          subtitleText: 'Dynamic Floating Camera',
        },
      });
      assert.equal(resFloat.status, 200);
      assert.equal(resFloat.body.ok, true);
      cleanupFiles.push(resFloat.body.clipPath);
    });

    // ------------------------------------------------------------------------
    // TEST 4: Aspect Ratio Presets
    // ------------------------------------------------------------------------
    await t.test('4. Aspect ratios 16:9 and 1:1 render correct output resolutions', async () => {
      const res16_9 = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        aspectRatio: '16:9',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'pan_right',
          durationSec: 1.5,
          titleText: 'Landscape Story',
          subtitleText: '16:9 Cinematic Video',
        },
      });
      assert.equal(res16_9.status, 200);
      assert.equal(res16_9.body.width, 1920);
      assert.equal(res16_9.body.height, 1080);
      cleanupFiles.push(res16_9.body.clipPath);

      const res1_1 = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        aspectRatio: '1:1',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'diagonal',
          durationSec: 1.5,
          titleText: 'Square Feed',
          subtitleText: '1:1 Carousel Ready',
        },
      });
      assert.equal(res1_1.status, 200);
      assert.equal(res1_1.body.width, 1080);
      assert.equal(res1_1.body.height, 1080);
      cleanupFiles.push(res1_1.body.clipPath);
    });

    // ------------------------------------------------------------------------
    // TEST 5: Full 3-Scene Timeline Composition
    // ------------------------------------------------------------------------
    let timelineVideoUrl = '';
    let timelineVideoPath = '';
    let timelineSha256 = '';
    let timelineFileSize = 0;
    let timelineDuration = 0;

    await t.test('5. Three-scene timeline composition stitches clips with crossfade transitions', async () => {
      const scenes = [
        {
          cameraPreset: 'push_in' as const,
          durationSec: 1.5,
          titleText: 'Scene 1: Introduction',
          subtitleText: 'Meet Aria Dev',
          transitionToNext: 'crossfade' as const,
        },
        {
          cameraPreset: 'subtle_float' as const,
          durationSec: 1.5,
          titleText: 'Scene 2: In Focus',
          subtitleText: 'Engineered Precision',
          transitionToNext: 'crossfade' as const,
        },
        {
          cameraPreset: 'pull_out' as const,
          durationSec: 1.5,
          titleText: 'Scene 3: Closing Statement',
          subtitleText: 'Built with Auravo Studio',
          transitionToNext: 'fade_black' as const,
        },
      ];

      const res = await user1('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: char1Id,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        exportPreset: 'standard_preview',
        scenes,
        audioTrack: 'auravo_ambient_lounge',
        audioVolume: 0.25,
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.ok(res.body.videoUrl);
      assert.ok(res.body.thumbnailUrl);
      assert.ok(res.body.contactSheetUrl);
      assert.equal(res.body.width, 1080);
      assert.equal(res.body.height, 1920);
      assert.equal(res.body.fps, 30);
      // Expected duration: 1.5 + 1.5 + 1.5 - (2 * 0.5) = 3.5s
      assert.ok(res.body.durationSec >= 3.3 && res.body.durationSec <= 3.7);
      assert.equal(typeof res.body.sha256, 'string');
      assert.equal(res.body.sha256.length, 64);
      assert.ok(res.body.fileSizeBytes > 10000);

      timelineVideoUrl = res.body.videoUrl;
      timelineVideoPath = res.body.videoPath;
      timelineSha256 = res.body.sha256;
      timelineFileSize = res.body.fileSizeBytes;
      timelineDuration = res.body.durationSec;
      cleanupFiles.push(res.body.videoPath);
    });

    // ------------------------------------------------------------------------
    // TEST 6: Campaign Project Persistence & Reopening
    // ------------------------------------------------------------------------
    let savedProjectId: number;
    await t.test('6. Campaign project persistence stores 3 scenes and reopens with complete metadata', async () => {
      const projectScenes = [
        {
          id: 'scene-1',
          title: 'Scene 1: Introduction',
          durationSec: 2.0,
          cameraPreset: 'push_in',
          titleText: 'Aria Dev Debut',
          subtitleText: 'Autonomous Architecture',
          transitionToNext: 'crossfade',
        },
        {
          id: 'scene-2',
          title: 'Scene 2: In Focus',
          durationSec: 2.0,
          cameraPreset: 'pan_right',
          titleText: 'Technical Mastery',
          subtitleText: 'Zero-Cost Infrastructure',
          transitionToNext: 'crossfade',
        },
        {
          id: 'scene-3',
          title: 'Scene 3: Closing Statement',
          durationSec: 2.0,
          cameraPreset: 'pull_out',
          titleText: 'Auravo Studio',
          subtitleText: 'Complete Campaign Delivery',
          transitionToNext: 'fade_black',
        },
      ];

      // Create campaign project
      const createRes = await user1('POST', '/api/projects', {
        brandId: b1,
        name: 'Aria Dev — Developer Brand Story',
        description: 'Multi-scene kinetic portraiture campaign project',
        characterId: char1Id,
        status: 'ACTIVE',
        metadata: {
          kineticPortraiture: true,
          scenes: projectScenes,
          aspectRatio: '9:16',
          canvasStyle: 'stage_matte',
          audioTrack: 'auravo_ambient_lounge',
        },
      });

      assert.equal(createRes.status, 201);
      assert.ok(createRes.body.id);
      savedProjectId = createRes.body.id;

      // Reopen project via GET /api/projects/:id
      const reopenRes = await user1('GET', `/api/projects/${savedProjectId}`);
      assert.equal(reopenRes.status, 200);
      assert.equal(reopenRes.body.id, savedProjectId);
      assert.equal(reopenRes.body.name, 'Aria Dev — Developer Brand Story');
      assert.equal(reopenRes.body.characterId, char1Id);
      assert.equal(reopenRes.body.metadata.kineticPortraiture, true);
      assert.equal(Array.isArray(reopenRes.body.metadata.scenes), true);
      assert.equal(reopenRes.body.metadata.scenes.length, 3);
      assert.equal(reopenRes.body.metadata.scenes[0].cameraPreset, 'push_in');
      assert.equal(reopenRes.body.metadata.scenes[1].cameraPreset, 'pan_right');
      assert.equal(reopenRes.body.metadata.scenes[2].cameraPreset, 'pull_out');
    });

    // ------------------------------------------------------------------------
    // TEST 7: Export to character_videos and update project
    // ------------------------------------------------------------------------
    let exportedVideoId: number;
    await t.test('7. Export saves video asset into character_videos and updates campaign project', async () => {
      const exportRes = await user1('POST', '/api/videos/kinetic/export', {
        characterId: char1Id,
        projectId: savedProjectId,
        title: 'Aria Dev — Kinetic Story Final',
        description: 'Exported 3-scene kinetic video',
        aspectRatio: '9:16',
        resolution: '1080x1920',
        width: 1080,
        height: 1920,
        durationSec: timelineDuration,
        fps: 30,
        videoUrl: timelineVideoUrl,
        thumbnailUrl: '/api/media/videos/thumb_test.png',
        sha256: timelineSha256,
        fileSize: timelineFileSize,
        scenes: [
          { cameraPreset: 'push_in', durationSec: 1.5, titleText: 'Scene 1' },
          { cameraPreset: 'subtle_float', durationSec: 1.5, titleText: 'Scene 2' },
          { cameraPreset: 'pull_out', durationSec: 1.5, titleText: 'Scene 3' },
        ],
        canvasStyle: 'stage_matte',
        exportPreset: 'standard_preview',
        audioTrack: 'auravo_ambient_lounge',
      });

      assert.equal(exportRes.status, 201);
      assert.equal(exportRes.body.ok, true);
      assert.ok(exportRes.body.video);
      assert.equal(exportRes.body.video.characterId, char1Id);
      assert.equal(exportRes.body.video.sha256, timelineSha256);
      assert.equal(exportRes.body.projectId, savedProjectId);
      exportedVideoId = exportRes.body.video.id;

      // Verify character_videos row in DB
      const vRow = db.prepare('SELECT * FROM character_videos WHERE id=?').get(exportedVideoId) as any;
      assert.ok(vRow);
      assert.equal(vRow.title, 'Aria Dev — Kinetic Story Final');
      assert.equal(vRow.aspectRatio, '9:16');

      // Verify campaign project updated to COMPLETED with linked videoId
      const projRow = db.prepare('SELECT * FROM projects WHERE id=?').get(savedProjectId) as any;
      assert.ok(projRow);
      assert.equal(projRow.videoId, exportedVideoId);
      assert.equal(projRow.status, 'COMPLETED');
    });

    // ------------------------------------------------------------------------
    // TEST 8: Tenant Isolation & Security
    // ------------------------------------------------------------------------
    await t.test('8. Tenant isolation prevents unauthorized access to characters & videos', async () => {
      // User 2 attempts to preview scene using User 1's character
      const u2Preview = await user2Client('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        aspectRatio: '9:16',
        scene: { cameraPreset: 'push_in', durationSec: 1.5 },
      });
      assert.equal(u2Preview.status, 404);

      // User 2 attempts to compose timeline using User 1's character
      const u2Compose = await user2Client('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: char1Id,
        aspectRatio: '9:16',
        scenes: [{ cameraPreset: 'push_in', durationSec: 1.5 }],
      });
      assert.equal(u2Compose.status, 404);

      // User 2 attempts to export using User 1's character
      const u2Export = await user2Client('POST', '/api/videos/kinetic/export', {
        characterId: char1Id,
        title: 'Unauthorized Export',
        aspectRatio: '9:16',
        resolution: '1080x1920',
        width: 1080,
        height: 1920,
        durationSec: 3.5,
        fps: 30,
        videoUrl: timelineVideoUrl,
        sha256: timelineSha256,
        fileSize: timelineFileSize,
        scenes: [],
      });
      assert.equal(u2Export.status, 404);
    });

    // ------------------------------------------------------------------------
    // TEST 9: Validation & Error Handling
    // ------------------------------------------------------------------------
    await t.test('9. Robust validation rejects invalid inputs with HTTP 400', async () => {
      // Invalid camera preset
      const badCamera = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        scene: { cameraPreset: 'invalid_zoom_360', durationSec: 2.0 },
      });
      assert.equal(badCamera.status, 400);

      // Duration out of bounds (> 10s)
      const badDuration = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: char1Id,
        scene: { cameraPreset: 'push_in', durationSec: 99.0 },
      });
      assert.equal(badDuration.status, 400);

      // Missing scenes array for compose-timeline
      const emptyScenes = await user1('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: char1Id,
        scenes: [],
      });
      assert.equal(emptyScenes.status, 400);
    });
  } finally {
    srv.close();
    // Clean up temporary test files
    for (const f of cleanupFiles) {
      if (fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch (_) {}
      }
    }
  }
});
