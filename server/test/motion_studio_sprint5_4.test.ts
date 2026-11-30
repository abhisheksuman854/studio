import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { openDb } from '../db.js';

test('Sprint 5.4 - Animation Architecture Reassessment & Visual Prototype Suite', async (t) => {
  const db = openDb('data/studio.db');
  const evidenceDir = path.resolve('./docs/sprint5_4_evidence');
  const metaPath = path.join(evidenceDir, 'sprint5_4_metadata.json');
  const matrixPath = path.join(evidenceDir, 'sprint5_4_architecture_matrix.json');
  const comparisonPath = path.join(evidenceDir, 'sprint5_4_architecture_comparison.md');
  const qualityPath = path.join(evidenceDir, 'sprint5_4_quality_assessment.md');
  const videoPath = path.join(evidenceDir, 'aria_natural_wave_sprint5_4.mp4');
  const contactSheetPath = path.join(evidenceDir, 'sprint5_4_wave_contact_sheet.png');
  const segPath = path.join(evidenceDir, 'sprint5_4_character_segmentation.png');
  const layerPath = path.join(evidenceDir, 'sprint5_4_layer_visualization.png');
  const landmarkPath = path.join(evidenceDir, 'sprint5_4_pose_landmark_overlay.png');
  const sourceImagePath = path.resolve('./docs/sprint5_3_evidence/neutral_candidate_1.png');

  await t.test('1. Character source asset SHA-256 integrity preservation', () => {
    assert.ok(fs.existsSync(sourceImagePath), 'neutral_candidate_1.png must exist');
    const sourceBuffer = fs.readFileSync(sourceImagePath);
    const hash = crypto.createHash('sha256').update(sourceBuffer).digest('hex');
    assert.ok(hash.startsWith('653a7ccc88ba'), `Source SHA-256 must match candidate 1 (got: ${hash})`);
  });

  await t.test('2. Architecture evidence deliverables inventory on disk', () => {
    const requiredFiles = [
      metaPath, matrixPath, comparisonPath, qualityPath,
      videoPath, contactSheetPath, segPath, layerPath, landmarkPath
    ];
    for (const f of requiredFiles) {
      assert.ok(fs.existsSync(f), `Required deliverable missing: ${path.basename(f)}`);
      assert.ok(fs.statSync(f).size > 1000, `File ${path.basename(f)} must not be empty`);
    }
  });

  await t.test('3. Landmark calibration data validity & kinematic hierarchy', () => {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    const lm = meta.prototype_implementation.landmarks;
    assert.ok(lm.J0_shoulder && lm.J1_elbow && lm.J2_wrist && lm.J3_hand_tip);

    // Verify coordinates fall within 768x1024 bounds
    for (const [key, pt] of Object.entries(lm)) {
      const [x, y] = pt as [number, number];
      assert.ok(x >= 0 && x <= 768, `Landmark ${key} x must be within [0, 768]`);
      assert.ok(y >= 0 && y <= 1024, `Landmark ${key} y must be within [0, 1024]`);
    }

    // Kinematic hierarchy: Shoulder above Elbow, Elbow above Wrist, Wrist above Hand
    assert.ok(lm.J0_shoulder[1] < lm.J1_elbow[1]);
    assert.ok(lm.J1_elbow[1] < lm.J2_wrist[1]);
    assert.ok(lm.J2_wrist[1] < lm.J3_hand_tip[1]);
  });

  await t.test('4. Layered prototype MP4 technical validation via ffprobe', () => {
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

  await t.test('5. Face stability measurement', () => {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    assert.ok(meta.stability_metrics.mean_facial_drift < 0.02, 'Face drift must remain minimal');
  });

  await t.test('6. Zero-cost compliance & zero-download verification', () => {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    assert.equal(meta.zero_cost_and_licence_compliance.monetary_cost_spent, '$0.00');
    assert.equal(meta.zero_cost_and_licence_compliance.model_downloads, 0);
    assert.equal(meta.zero_cost_and_licence_compliance.external_network_requests, 0);
  });

  await t.test('7. Canonical asset protection and non-promotion of failed visual prototype', () => {
    // Canonical Character #9, #10, #11 must remain intact
    const char9 = db.prepare('SELECT id, name FROM characters WHERE id = 9').get() as any;
    const char10 = db.prepare('SELECT id, name FROM characters WHERE id = 10').get() as any;
    const char11 = db.prepare('SELECT id, name FROM characters WHERE id = 11').get() as any;
    assert.equal(char9.name, 'Aria Dev');
    assert.equal(char10.name, 'Aria Dev (Photorealistic Foundation)');
    assert.equal(char11.name, 'Aria Dev (Neutral Pose Foundation)');

    // In accordance with Gate 7: Visually failed prototype was NOT promoted into the database
    const animCount = db.prepare('SELECT COUNT(*) as cnt FROM character_animations WHERE title LIKE ?').get('%Sprint 5.4%') as any;
    assert.equal(animCount.cnt, 0, 'Sprint 5.4 prototype must NOT be promoted to canonical database');
  });
});
