import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../db.js';

test('Sprint 5.3 - Neutral-Pose Character Foundation & Pose-Aware Animation Suite', async (t) => {
  const db = openDb('data/studio.db');
  const evidenceDir = path.resolve('./docs/sprint5_3_evidence');
  const metadataPath = path.join(evidenceDir, 'sprint5_3_generation_metadata.json');
  const candidate1Path = path.join(evidenceDir, 'neutral_candidate_1.png');
  const videoPath = path.join(evidenceDir, 'aria_neutral_pose_wave_sprint5_3.mp4');

  await t.test('1. Candidate asset and metadata integrity on disk', () => {
    assert.ok(fs.existsSync(metadataPath), 'sprint5_3_generation_metadata.json must exist');
    assert.ok(fs.existsSync(candidate1Path), 'neutral_candidate_1.png must exist');
    assert.ok(fs.existsSync(videoPath), 'aria_neutral_pose_wave_sprint5_3.mp4 must exist');

    const meta = JSON.parse(fs.readFileSync(metadataPath, 'utf-8'));
    assert.equal(meta.sprint, '5.3');
    assert.equal(meta.selected_candidate.candidate_id, 1);
    assert.equal(meta.selected_candidate.seed, 707);

    const stats = fs.statSync(candidate1Path);
    assert.ok(stats.size > 500000, `Candidate 1 size must be > 500KB (actual: ${stats.size})`);
  });

  await t.test('2. Canonical Character #9 preservation and non-overwrite', () => {
    const char9 = db.prepare('SELECT id, name, referenceImage, generationModel FROM characters WHERE id = 9').get() as any;
    assert.ok(char9, 'Character 9 must exist');
    assert.equal(char9.name, 'Aria Dev');
    assert.equal(char9.referenceImage, '/api/media/images/char_aria_dev_1794907355086.png');
    assert.equal(char9.generationModel, 'AURAVO_LOCAL_VECTOR_V1');
  });

  await t.test('3. Experimental Character #11 persistence and ownership integrity', () => {
    const char11 = db.prepare('SELECT * FROM characters WHERE id = 11').get() as any;
    assert.ok(char11, 'Character 11 must exist in characters table');
    assert.equal(char11.ownerId, 1);
    assert.equal(char11.brandId, 1);
    assert.equal(char11.name, 'Aria Dev (Neutral Pose Foundation)');
    assert.equal(char11.referenceImage, '/api/media/images/char_aria_dev_neutral_sprint5_3.png');
    assert.equal(char11.generationModel, 'SDXL_LIGHTNING_LOCAL_MPS_CPU_VAE');

    const params = JSON.parse(char11.generationParameters);
    assert.equal(params.seed, 707);
    assert.equal(params.dimensions, '768x1024');

    const meta = JSON.parse(char11.metadata);
    assert.equal(meta.sprint, '5.3');
    assert.equal(meta.status, 'experimental_neutral_pose_foundation');
    assert.ok(meta.pose_landmarks, 'pose_landmarks must be recorded');
  });

  await t.test('4. Landmark calibration data validation', () => {
    const char11 = db.prepare('SELECT metadata FROM characters WHERE id = 11').get() as any;
    const meta = JSON.parse(char11.metadata);
    const lm = meta.pose_landmarks;
    assert.ok(Array.isArray(lm.shoulder) && lm.shoulder.length === 2);
    assert.ok(Array.isArray(lm.elbow) && lm.elbow.length === 2);
    assert.ok(Array.isArray(lm.wrist) && lm.wrist.length === 2);
    assert.ok(Array.isArray(lm.hand) && lm.hand.length === 2);

    // Verify coordinates fall within 768x1024 canvas bounds
    for (const [key, pt] of Object.entries(lm)) {
      const [x, y] = pt as [number, number];
      assert.ok(x >= 0 && x <= 768, `Landmark ${key} x must be within [0, 768]`);
      assert.ok(y >= 0 && y <= 1024, `Landmark ${key} y must be within [0, 1024]`);
    }

    // Verify vertical kinematic hierarchy: Shoulder above Elbow, Elbow above Wrist, Wrist above Hand
    assert.ok(lm.shoulder[1] < lm.elbow[1], 'Shoulder must be vertically above elbow in neutral pose');
    assert.ok(lm.elbow[1] < lm.wrist[1], 'Elbow must be vertically above wrist in neutral pose');
    assert.ok(lm.wrist[1] < lm.hand[1], 'Wrist must be vertically above hand tip in neutral pose');
  });

  await t.test('5. Animation record in SQLite character_animations table', () => {
    const anim = db.prepare('SELECT * FROM character_animations WHERE characterId = 11').get() as any;
    assert.ok(anim, 'Animation record for character 11 must exist');
    assert.equal(anim.characterId, 11);
    assert.equal(anim.preset, 'Wave');
    assert.equal(anim.videoUrl, '/api/media/videos/aria_neutral_pose_wave_sprint5_3.mp4');
    assert.equal(anim.width, 768);
    assert.equal(anim.height, 1024);
    assert.equal(anim.fps, 30);
    assert.equal(anim.durationSec, 2.0);
    assert.equal(anim.modelUsed, 'AURAVO_LOCAL_POSE_AWARE_KINEMATIC_V1');
  });

  await t.test('6. Output video file technical validation via ffprobe', () => {
    const rawProbe = execFileSync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,codec_name,r_frame_rate,nb_frames,duration',
      '-of', 'json',
      videoPath,
    ], { encoding: 'utf-8' });

    const probe = JSON.parse(rawProbe);
    const stream = probe.streams[0];
    assert.equal(stream.codec_name, 'h264');
    assert.equal(stream.width, 768);
    assert.equal(stream.height, 1024);
    assert.equal(stream.r_frame_rate, '30/1');
    assert.equal(Number(stream.duration), 2.0);
    assert.equal(Number(stream.nb_frames), 60);
  });

  await t.test('7. License audit and correction compliance', () => {
    const meta = JSON.parse(fs.readFileSync(metadataPath, 'utf-8'));
    const lic = meta.license_audit_and_correction;
    assert.ok(lic, 'license_audit_and_correction block must be present');
    assert.equal(lic.sdxl_lightning_license, 'CreativeML Open RAIL++-M');
    assert.equal(lic.sdxl_base_license, 'CreativeML Open RAIL++-M');
    assert.equal(lic.license_classification, 'FREE_OPEN_SOURCE_LOCAL');
    assert.ok(!lic.sdxl_lightning_license.includes('Apache 2.0'), 'Must NOT record SDXL-Lightning as Apache 2.0');
    assert.ok(lic.correction_details.includes('CreativeML Open RAIL++-M'), 'Must document Open RAIL++-M inheritance');
  });
});
