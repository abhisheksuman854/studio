import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { LIVING_BEHAVIORS } from '../providers/living_character.js';
import { validateComposedVideo } from '../providers/video_studio.js';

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

test('Sprint 6.1 - Living Character Integration into Video Studio Timeline', async (t) => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const cleanupFiles: string[] = [];

  try {
    const user1 = client(base);
    await user1('POST', '/api/auth/register', { email: 'creator61@auravo.studio', password: 'Password123!' });

    // Setup User 2 directly in DB for tenant isolation testing
    const u2Token = '6161616161616161616161616161616161616161616161616161616161616161';
    const u2Hash = crypto.createHash('sha256').update(u2Token).digest('hex');
    db.prepare("INSERT INTO users(id, email, passwordHash) VALUES(2, 'intruder61@auravo.studio', 'hash61')").run();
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

    const b1 = (await user1('POST', '/api/brands', { name: 'Auravo Living Brands' })).body.id;
    const b2 = (await user2Client('POST', '/api/brands', { name: 'Intruder Studio' })).body.id;

    // Use existing verified Priya reference image
    const priyaImg = path.resolve('data/storage/images/char_priya_1795024716537.png');
    assert.ok(fs.existsSync(priyaImg), 'Priya reference image must exist on disk');

    const priyaCharRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Priya Patel',
      role: 'Virtual Brand Ambassador',
      personality: 'Artistic consistency & expressive presence',
      referenceImage: '/storage/images/char_priya_1795024716537.png',
    });
    const priyaCharId = priyaCharRes.body.id;
    assert.ok(priyaCharId > 0);

    let generatedLivingClipUrl = '';
    let generatedLivingClipSha = '';

    // Test 1: Character selection & ownership verification
    await t.test('1. Character selection & ownership verification', async () => {
      const charGet = await user1('GET', `/api/characters/${priyaCharId}`);
      assert.equal(charGet.status, 200);
      assert.equal(charGet.body.name, 'Priya Patel');

      const intruderGet = await user2Client('GET', `/api/characters/${priyaCharId}`);
      assert.equal(intruderGet.status, 404, 'Intruder should not see user1 character');
    });

    // Test 2: Living character clip generation endpoint & deduplication
    await t.test('2. POST /api/videos/living/generate-clip generates facial articulation and caches result', async () => {
      const genRes = await user1('POST', '/api/videos/living/generate-clip', {
        characterId: priyaCharId,
        behavior: 'gentle_smile',
        intensity: 1.0,
        durationSec: 2.0,
        fps: 30,
      });

      assert.ok(genRes.status === 200 || genRes.status === 201);
      assert.ok(genRes.body.ok);
      const clip = genRes.body.clip;
      assert.ok(clip.videoUrl.startsWith('/storage/living/'));
      assert.ok(clip.sha256 && clip.sha256.length === 64);
      assert.equal(clip.behavior, 'gentle_smile');
      assert.equal(clip.durationSec, 2.0);

      const filePath = path.resolve('./data/storage/living', path.basename(clip.videoUrl));
      assert.ok(fs.existsSync(filePath), 'Generated living clip file must exist on disk');
      cleanupFiles.push(filePath);

      generatedLivingClipUrl = clip.videoUrl;
      generatedLivingClipSha = clip.sha256;

      // Secondary invocation with identical parameters should hit deduplication cache
      const cachedRes = await user1('POST', '/api/videos/living/generate-clip', {
        characterId: priyaCharId,
        behavior: 'gentle_smile',
        intensity: 1.0,
        durationSec: 2.0,
        fps: 30,
      });
      assert.ok(cachedRes.status === 200 || cachedRes.status === 201);
      assert.equal(cachedRes.body.clip.cached, true, 'Subsequent generation should be cached');
      assert.equal(cachedRes.body.clip.sha256, generatedLivingClipSha);
    });

    // Test 3: List living clips endpoint
    await t.test('3. GET /api/videos/living/clips/:characterId lists generated clips', async () => {
      const listRes = await user1('GET', `/api/videos/living/clips/${priyaCharId}`);
      assert.equal(listRes.status, 200);
      assert.ok(listRes.body.ok);
      assert.ok(Array.isArray(listRes.body.clips));
      assert.ok(listRes.body.clips.length >= 1);
      assert.equal(listRes.body.clips[0].behavior, 'gentle_smile');
    });

    // Test 4: Single-scene preview with living character clip and camera movement
    await t.test('4. POST /api/videos/kinetic/preview-scene renders living clip with camera motion', async () => {
      const prevRes = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: priyaCharId,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        scene: {
          mediaType: 'living_character',
          livingClipUrl: generatedLivingClipUrl,
          livingBehavior: 'gentle_smile',
          livingIntensity: 1.0,
          cameraPreset: 'push_in',
          durationSec: 2.0,
          titleText: 'Priya Patel',
          subtitleText: 'Expressive Living Persona',
          titlePlacement: 'top',
          subtitlePlacement: 'bottom',
          showTitle: true,
          showSubtitle: true,
          boxStyle: 'pill',
        },
      });

      assert.equal(prevRes.status, 200);
      assert.ok(prevRes.body.ok);
      assert.ok(prevRes.body.clipUrl);
      assert.equal(prevRes.body.width, 1080);
      assert.equal(prevRes.body.height, 1920);

      const previewPath = path.resolve('./data/storage/videos', path.basename(prevRes.body.clipUrl));
      assert.ok(fs.existsSync(previewPath));
      cleanupFiles.push(previewPath);

      // Probe preview clip
      const probe = await validateComposedVideo(previewPath);
      assert.equal(probe.width, 1080);
      assert.equal(probe.height, 1920);
      assert.ok(probe.durationSec >= 1.8 && probe.durationSec <= 2.2);
    });

    let composedTimelineResult: any = null;

    // Test 5: Full 3-scene timeline composition with living character scene
    await t.test('5. POST /api/videos/kinetic/compose-timeline composes multi-scene timeline with living clip', async () => {
      const compRes = await user1('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: priyaCharId,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        templateId: 'character_intro',
        audioTrack: 'auravo_ambient_lounge',
        audioVolume: 0.25,
        scenes: [
          {
            id: 'scene-1',
            title: 'Scene 1: Introduction',
            durationSec: 2.0,
            cameraPreset: 'push_in',
            mediaType: 'living_character',
            livingClipUrl: generatedLivingClipUrl,
            livingBehavior: 'gentle_smile',
            livingIntensity: 1.0,
            titleText: 'Meet Priya Patel',
            subtitleText: 'Next-Gen Living Digital Identity',
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transitionToNext: 'crossfade',
          },
          {
            id: 'scene-2',
            title: 'Scene 2: In Focus',
            durationSec: 2.0,
            cameraPreset: 'pan_right',
            mediaType: 'image',
            titleText: 'Priya in Focus',
            subtitleText: 'Consistent Fictional Universe',
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transitionToNext: 'crossfade',
          },
          {
            id: 'scene-3',
            title: 'Scene 3: Closing Statement',
            durationSec: 2.0,
            cameraPreset: 'pull_out',
            mediaType: 'image',
            titleText: 'Crafted with Auravo Studio',
            subtitleText: 'Zero-Cost Local Creative Production Engine',
            titlePlacement: 'bottom',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transitionToNext: 'fade_black',
          },
        ],
      });

      assert.equal(compRes.status, 200);
      assert.ok(compRes.body.ok);
      assert.ok(compRes.body.videoUrl);
      composedTimelineResult = compRes.body;

      // 2.0 + 2.0 + 2.0 - 0.5 - 0.5 = 5.0s
      assert.equal(composedTimelineResult.durationSec, 5.0);
      assert.equal(composedTimelineResult.width, 1080);
      assert.equal(composedTimelineResult.height, 1920);

      const timelinePath = path.resolve('./data/storage/videos', path.basename(composedTimelineResult.videoUrl));
      assert.ok(fs.existsSync(timelinePath));
      cleanupFiles.push(timelinePath);

      const probe = await validateComposedVideo(timelinePath);
      assert.equal(probe.width, 1080);
      assert.equal(probe.height, 1920);
      assert.ok(probe.durationSec >= 4.8 && probe.durationSec <= 5.2);
    });

    let savedProjectId: number = 0;

    // Test 6: Campaign project save, reopen, and metadata restoration
    await t.test('6. Campaign project save and reopen preserves living clip metadata', async () => {
      const projCreate = await user1('POST', '/api/projects', {
        brandId: b1,
        name: 'Priya Patel — Living Story Video',
        description: 'Kinetic portraiture project with living character articulation',
        characterId: priyaCharId,
        status: 'ACTIVE',
        metadata: {
          kineticPortraiture: true,
          templateId: 'character_intro',
          aspectRatio: '9:16',
          canvasStyle: 'stage_matte',
          audioTrack: 'auravo_ambient_lounge',
          audioVolume: 0.25,
          scenes: [
            {
              id: 'scene-1',
              title: 'Scene 1: Introduction',
              durationSec: 2.0,
              cameraPreset: 'push_in',
              mediaType: 'living_character',
              livingClipUrl: generatedLivingClipUrl,
              livingBehavior: 'gentle_smile',
              livingIntensity: 1.0,
            },
          ],
        },
      });

      assert.equal(projCreate.status, 201);
      savedProjectId = projCreate.body.id;
      assert.ok(savedProjectId > 0);

      // Reopen project via GET /api/projects/:id
      const reopenRes = await user1('GET', `/api/projects/${savedProjectId}`);
      assert.equal(reopenRes.status, 200);
      assert.equal(reopenRes.body.characterId, priyaCharId);
      const meta = typeof reopenRes.body.metadata === 'string' ? JSON.parse(reopenRes.body.metadata) : reopenRes.body.metadata;
      assert.equal(meta.scenes[0].mediaType, 'living_character');
      assert.equal(meta.scenes[0].livingClipUrl, generatedLivingClipUrl);
      assert.equal(meta.scenes[0].livingBehavior, 'gentle_smile');
      assert.equal(meta.scenes[0].livingIntensity, 1.0);
    });

    // Test 7: Export to MP4 with verified SHA-256 and ffprobe duration/dimensions
    await t.test('7. POST /api/videos/kinetic/export registers final asset in character_videos & updates project', async () => {
      assert.ok(composedTimelineResult);

      const exportRes = await user1('POST', '/api/videos/kinetic/export', {
        characterId: priyaCharId,
        projectId: savedProjectId,
        title: 'Priya Patel — Living Character Campaign',
        description: 'Complete 3-scene video with natural facial motion and camera movement',
        aspectRatio: composedTimelineResult.aspectRatio,
        resolution: `${composedTimelineResult.width}x${composedTimelineResult.height}`,
        width: composedTimelineResult.width,
        height: composedTimelineResult.height,
        durationSec: composedTimelineResult.durationSec,
        fps: composedTimelineResult.fps,
        videoUrl: composedTimelineResult.videoUrl,
        thumbnailUrl: composedTimelineResult.thumbnailUrl,
        sha256: composedTimelineResult.sha256,
        fileSize: composedTimelineResult.fileSizeBytes,
        scenes: [
          {
            id: 'scene-1',
            cameraPreset: 'push_in',
            durationSec: 2.0,
            mediaType: 'living_character',
            livingClipUrl: generatedLivingClipUrl,
            livingBehavior: 'gentle_smile',
            livingIntensity: 1.0,
            titleText: 'Meet Priya Patel',
            subtitleText: 'Next-Gen Living Digital Identity',
          },
        ],
        canvasStyle: 'stage_matte',
        exportPreset: 'standard_preview',
        templateId: 'character_intro',
        audioTrack: 'auravo_ambient_lounge',
      });

      assert.equal(exportRes.status, 201);
      assert.ok(exportRes.body.ok);
      const video = exportRes.body.video;
      assert.ok(video.id > 0);
      assert.equal(video.sha256, composedTimelineResult.sha256);
      assert.equal(video.aspectRatio, '9:16');

      // Check updated project in DB
      const projRow = db.prepare('SELECT * FROM projects WHERE id=?').get(savedProjectId) as any;
      assert.equal(projRow.status, 'COMPLETED');
      assert.equal(projRow.videoId, video.id);
    });

    // Test 8: Tenant isolation prevents unauthorized access to characters, living clips and projects
    await t.test('8. Tenant isolation prevents unauthorized access', async () => {
      // Intruder attempting to generate clip for User 1's character
      const badGen = await user2Client('POST', '/api/videos/living/generate-clip', {
        characterId: priyaCharId,
        behavior: 'gentle_smile',
      });
      assert.equal(badGen.status, 404, 'Intruder should get 404 on unowned character');

      // Intruder attempting to list living clips for User 1's character
      const badList = await user2Client('GET', `/api/videos/living/clips/${priyaCharId}`);
      assert.equal(badList.status, 404, 'Intruder should get 404 listing unowned clips');

      // Intruder attempting to preview scene for User 1's character
      const badPrev = await user2Client('POST', '/api/videos/kinetic/preview-scene', {
        characterId: priyaCharId,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'push_in',
          durationSec: 2.0,
        },
      });
      assert.equal(badPrev.status, 404);

      // Intruder attempting to access User 1's project
      const badProj = await user2Client('GET', `/api/projects/${savedProjectId}`);
      assert.equal(badProj.status, 404);
    });
  } finally {
    srv.close();
    // Cleanup generated files
    for (const f of cleanupFiles) {
      if (fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch (_) {}
      }
    }
  }
});
