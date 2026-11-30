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
  STORY_TEMPLATES,
  KineticPortraitureProvider,
} from '../providers/kinetic_portraiture.js';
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

test('Sprint 5.9 - Creator Experience, Reusable Video Workflows & Visual Polish', async (t) => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const cleanupFiles: string[] = [];

  try {
    const user1 = client(base);
    await user1('POST', '/api/auth/register', { email: 'creator@auravo.studio', password: 'Password123!' });

    // Setup User 2 directly in DB for tenant isolation testing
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

    const b1 = (await user1('POST', '/api/brands', { name: 'Auravo Studios' })).body.id;
    const b2 = (await user2Client('POST', '/api/brands', { name: 'Intruder Brand' })).body.id;

    // Ensure reference images exist
    const priyaImg = path.resolve('data/storage/images/char_priya_1795024716537.png');
    const mayaImg = path.resolve('data/storage/images/maya_portrait.jpg');
    const ariaImg = path.resolve('docs/sprint5_3_evidence/neutral_candidate_1.png');

    assert.ok(fs.existsSync(priyaImg), 'Priya reference image must exist on disk');
    assert.ok(fs.existsSync(mayaImg), 'Maya reference image must exist on disk');

    // Create characters
    const charPriyaRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Priya',
      description: 'Royal Desi Siren brand persona',
      personality: 'Graceful, seductive, regal presence',
      appearance: 'Striking sculpted Indian facial features, radiant warm golden skin',
      referenceImage: priyaImg,
    });
    assert.equal(charPriyaRes.status, 201);
    const priyaId = charPriyaRes.body.id;

    const charMayaRes = await user1('POST', '/api/characters', {
      brandId: b1,
      name: 'Maya',
      description: 'Shadow Mystic digital ambassador',
      personality: 'Enigmatic, hypnotic, serene, intense artistic focus',
      appearance: 'Exotic graceful bone structure, piercing almond amber eyes',
      referenceImage: mayaImg,
    });
    assert.equal(charMayaRes.status, 201);
    const mayaId = charMayaRes.body.id;

    const kineticProvider = new KineticPortraitureProvider(db);

    // ------------------------------------------------------------------------
    // TEST 1: Preset Discovery returns story templates
    // ------------------------------------------------------------------------
    await t.test('1. Preset Discovery returns all 3 story templates and camera/transition presets', async () => {
      const res = await user1('GET', '/api/videos/kinetic/presets');
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);

      assert.ok(Array.isArray(res.body.storyTemplates));
      assert.equal(res.body.storyTemplates.length, 3);

      const templateIds = res.body.storyTemplates.map((t: any) => t.id);
      assert.deepEqual(templateIds, ['character_intro', 'product_presentation', 'creative_story']);

      for (const tmpl of res.body.storyTemplates) {
        assert.ok(tmpl.title);
        assert.ok(tmpl.badge);
        assert.ok(tmpl.description);
        assert.ok(tmpl.structure);
      }

      assert.equal(res.body.cameraPresets.length, 8);
      assert.equal(res.body.transitions.length, 4);
    });

    // ------------------------------------------------------------------------
    // TEST 2: Dynamic scene generation derives character-specific content
    // ------------------------------------------------------------------------
    await t.test('2. Dynamic scene generation derives character-specific titles and subtitles for multiple characters', () => {
      // Priya with Character Intro (Template A)
      const priyaIntro = kineticProvider.generateScenesFromTemplate('character_intro', {
        name: 'Priya',
        appearance: 'Striking sculpted Indian features, golden skin',
        personality: 'Graceful, seductive, regal presence',
      });
      assert.equal(priyaIntro.length, 3);
      assert.equal(priyaIntro[0].titleText, 'Meet Priya');
      assert.ok(priyaIntro[0].subtitleText?.includes('Striking sculpted Indian features'));
      assert.equal(priyaIntro[1].titleText, 'Priya in Focus');
      assert.ok(priyaIntro[1].subtitleText?.includes('Graceful'));
      assert.equal(priyaIntro[2].titleText, 'Crafted with Auravo Studio');

      // Maya with Product Presentation (Template B)
      const mayaProduct = kineticProvider.generateScenesFromTemplate('product_presentation', {
        name: 'Maya',
        appearance: 'Exotic bone structure, amber eyes',
        personality: 'Enigmatic, hypnotic, serene',
      });
      assert.equal(mayaProduct.length, 3);
      assert.equal(mayaProduct[0].titleText, 'Maya Presents');
      assert.equal(mayaProduct[1].titleText, 'Engineered for Excellence');
      assert.ok(mayaProduct[1].subtitleText?.includes('Enigmatic'));
      assert.equal(mayaProduct[2].titleText, 'Experience the Vision');

      // Priya with Creative Story (Template C)
      const priyaStory = kineticProvider.generateScenesFromTemplate('creative_story', {
        name: 'Priya',
        appearance: 'Sculpted features, radiant skin',
        personality: 'Regal presence',
      });
      assert.equal(priyaStory.length, 3);
      assert.equal(priyaStory[0].titleText, 'The Journey Begins');
      assert.ok(priyaStory[0].subtitleText?.includes('Priya'));
      assert.equal(priyaStory[1].titleText, 'A Moment in Time');
      assert.equal(priyaStory[2].titleText, 'Beyond the Horizon');
    });

    // ------------------------------------------------------------------------
    // TEST 3: Single-scene preview with custom text placement and box styling
    // ------------------------------------------------------------------------
    await t.test('3. Single-scene preview renders valid clip with placement (center/bottom) and box styling', async () => {
      const res = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: priyaId,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'push_in',
          durationSec: 1.5,
          titleText: 'Priya Presents',
          subtitleText: 'Next-Generation Character Showcase',
          titlePlacement: 'center',
          subtitlePlacement: 'bottom',
          showTitle: true,
          showSubtitle: true,
          boxStyle: 'pill',
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.ok(res.body.clipPath);
      cleanupFiles.push(res.body.clipPath);

      assert.equal(res.body.width, 1080);
      assert.equal(res.body.height, 1920);
      assert.equal(res.body.fps, 30);
      assert.ok(res.body.durationSec >= 1.4 && res.body.durationSec <= 1.6);
      assert.ok(res.body.sha256 && res.body.sha256.length === 64);
    });

    // ------------------------------------------------------------------------
    // TEST 4: Single-scene preview visibility toggles (hide title, show subtitle)
    // ------------------------------------------------------------------------
    await t.test('4. Single-scene preview supports visibility toggles (showTitle: false, showSubtitle: true)', async () => {
      const res = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: mayaId,
        aspectRatio: '1:1',
        canvasStyle: 'stage_matte',
        scene: {
          cameraPreset: 'subtle_float',
          durationSec: 1.5,
          titleText: 'Should Be Hidden',
          subtitleText: 'Only Subtitle Visible Here',
          titlePlacement: 'top',
          subtitlePlacement: 'bottom',
          showTitle: false,
          showSubtitle: true,
          boxStyle: 'clean',
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      cleanupFiles.push(res.body.clipPath);

      assert.equal(res.body.width, 1080);
      assert.equal(res.body.height, 1080);
      assert.equal(res.body.fps, 30);
    });

    // ------------------------------------------------------------------------
    // TEST 5: Full 3-scene timeline composition for Priya with Template B
    // ------------------------------------------------------------------------
    let composedPriyaTimeline: any = null;
    await t.test('5. Full 3-scene timeline composition for Priya using Template B (Product Presentation)', async () => {
      const templateScenes = kineticProvider.generateScenesFromTemplate('product_presentation', {
        name: 'Priya',
        appearance: 'Striking sculpted Indian facial features, radiant warm golden skin',
        personality: 'Graceful, seductive, regal presence',
      });

      const res = await user1('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: priyaId,
        aspectRatio: '9:16',
        canvasStyle: 'stage_matte',
        templateId: 'product_presentation',
        scenes: templateScenes.map((s) => ({
          cameraPreset: s.cameraPreset,
          durationSec: 2.0,
          titleText: s.titleText,
          subtitleText: s.subtitleText,
          titlePlacement: s.titlePlacement,
          subtitlePlacement: s.subtitlePlacement,
          showTitle: s.showTitle,
          showSubtitle: s.showSubtitle,
          boxStyle: s.boxStyle,
          transitionToNext: s.transition,
        })),
        audioTrack: 'auravo_ambient_lounge',
        audioVolume: 0.25,
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.ok(res.body.videoPath);
      cleanupFiles.push(res.body.videoPath);

      assert.equal(res.body.width, 1080);
      assert.equal(res.body.height, 1920);
      assert.equal(res.body.fps, 30);
      assert.ok(res.body.durationSec >= 4.5 && res.body.durationSec <= 6.5);
      assert.ok(res.body.sha256 && res.body.sha256.length === 64);
      assert.equal(res.body.metadata.templateId, 'product_presentation');
      assert.equal(res.body.metadata.characterName, 'Priya');

      // Probe check with FFmpeg
      const probe = await validateComposedVideo(res.body.videoPath, {
        width: 1080,
        height: 1920,
        minDuration: 4.0,
        expectAudio: true,
      });
      assert.equal(probe.width, 1080);
      assert.equal(probe.height, 1920);
      assert.equal(probe.hasAudio, true);

      composedPriyaTimeline = res.body;
    });

    // ------------------------------------------------------------------------
    // TEST 6: Campaign project persistence stores templateId and scene config
    // ------------------------------------------------------------------------
    let createdProjectId: number = 0;
    await t.test('6. Campaign project persistence stores templateId, scenes, placements, and restores state', async () => {
      assert.ok(composedPriyaTimeline, 'Requires composed timeline from previous test');

      const createRes = await user1('POST', '/api/projects', {
        brandId: b1,
        name: 'Priya Luxury Product Showcase',
        description: 'Template B commercial campaign for Priya',
        characterId: priyaId,
        status: 'ACTIVE',
        metadata: {
          kineticPortraiture: true,
          templateId: 'product_presentation',
          scenes: composedPriyaTimeline.metadata.scenes,
          aspectRatio: '9:16',
          canvasStyle: 'stage_matte',
          audioTrack: 'auravo_ambient_lounge',
          audioVolume: 0.25,
        },
      });

      assert.equal(createRes.status, 201);
      assert.ok(createRes.body.id);
      createdProjectId = createRes.body.id;

      // Reopen project from server
      const getRes = await user1('GET', `/api/projects/${createdProjectId}`);
      assert.equal(getRes.status, 200);
      assert.equal(getRes.body.name, 'Priya Luxury Product Showcase');
      assert.equal(getRes.body.characterId, priyaId);

      const meta = typeof getRes.body.metadata === 'string' ? JSON.parse(getRes.body.metadata) : getRes.body.metadata;
      assert.equal(meta.templateId, 'product_presentation');
      assert.equal(meta.scenes.length, 3);
      assert.equal(meta.scenes[0].titlePlacement, 'top');
      assert.equal(meta.scenes[2].titlePlacement, 'bottom');
      assert.equal(meta.audioTrack, 'auravo_ambient_lounge');
      assert.equal(meta.audioVolume, 0.25);
    });

    // ------------------------------------------------------------------------
    // TEST 7: Export saves video asset into character_videos with templateId
    // ------------------------------------------------------------------------
    await t.test('7. Export saves video asset into character_videos and links to campaign project', async () => {
      assert.ok(composedPriyaTimeline, 'Requires composed timeline');
      assert.ok(createdProjectId > 0, 'Requires project ID');

      const expRes = await user1('POST', '/api/videos/kinetic/export', {
        characterId: priyaId,
        projectId: createdProjectId,
        title: 'Priya — Luxury Brand Commercial',
        description: 'Final exported commercial video for Priya',
        aspectRatio: composedPriyaTimeline.aspectRatio,
        resolution: `${composedPriyaTimeline.width}x${composedPriyaTimeline.height}`,
        width: composedPriyaTimeline.width,
        height: composedPriyaTimeline.height,
        durationSec: composedPriyaTimeline.durationSec,
        fps: composedPriyaTimeline.fps,
        videoUrl: composedPriyaTimeline.videoUrl,
        thumbnailUrl: composedPriyaTimeline.thumbnailUrl,
        sha256: composedPriyaTimeline.sha256,
        fileSize: composedPriyaTimeline.fileSizeBytes,
        scenes: composedPriyaTimeline.metadata.scenes,
        templateId: 'product_presentation',
        canvasStyle: 'stage_matte',
        exportPreset: 'youtube_shorts',
        audioTrack: 'auravo_ambient_lounge',
      });

      assert.equal(expRes.status, 201);
      assert.equal(expRes.body.ok, true);
      assert.ok(expRes.body.video);
      assert.equal(expRes.body.video.characterId, priyaId);
      assert.equal(expRes.body.video.sha256, composedPriyaTimeline.sha256);

      const cfg = JSON.parse(expRes.body.video.compositionConfig);
      assert.equal(cfg.templateId, 'product_presentation');
      assert.equal(cfg.engine, 'ffmpeg_kinetic_engine');
    });

    // ------------------------------------------------------------------------
    // TEST 8: Tenant isolation prevents cross-user access
    // ------------------------------------------------------------------------
    await t.test('8. Tenant isolation prevents unauthorized access to characters and projects', async () => {
      // User 2 attempts to compose timeline using User 1's Priya character
      const badRes = await user2Client('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: priyaId, // User 1's character
        aspectRatio: '9:16',
        scenes: [
          { cameraPreset: 'push_in', durationSec: 2.0 },
          { cameraPreset: 'subtle_float', durationSec: 2.0 },
          { cameraPreset: 'pull_out', durationSec: 2.0 },
        ],
      });
      assert.equal(badRes.status, 404);

      // User 2 attempts to access User 1's campaign project
      const badProjRes = await user2Client('GET', `/api/projects/${createdProjectId}`);
      assert.equal(badProjRes.status, 404);
    });

    // ------------------------------------------------------------------------
    // TEST 9: Robust validation rejects malformed requests
    // ------------------------------------------------------------------------
    await t.test('9. Robust input validation rejects malformed scene configurations with HTTP 400', async () => {
      // Missing scenes
      const res1 = await user1('POST', '/api/videos/kinetic/compose-timeline', {
        characterId: priyaId,
        aspectRatio: '9:16',
        scenes: [],
      });
      assert.equal(res1.status, 400);

      // Invalid camera preset
      const res2 = await user1('POST', '/api/videos/kinetic/preview-scene', {
        characterId: priyaId,
        scene: {
          cameraPreset: 'invalid_preset_360',
          durationSec: 2.0,
        },
      });
      assert.equal(res2.status, 400);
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
