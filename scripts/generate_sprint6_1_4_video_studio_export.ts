import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { LivingCharacterProvider } from '../server/providers/living_character.ts';
import { KineticPortraitureProvider } from '../server/providers/kinetic_portraiture.ts';

const db = new Database('./data/studio.db');
const livingProvider = new LivingCharacterProvider(db);
const kineticProvider = new KineticPortraitureProvider(db);

async function main() {
  console.log('Generating Video Studio living clip for Priya (Character 8)...');
  const livingClip = await livingProvider.generateLivingClip({
    characterId: 8,
    userId: 1,
    behavior: 'gentle_smile',
    intensity: 1.0,
    durationSec: 2.5,
    fps: 30,
    force: true,
  });
  console.log('Living Clip generated:', livingClip.videoUrl, 'SHA256:', livingClip.sha256);

  console.log('\nComposing full 3-scene Video Studio timeline for Priya...');
  const outDir = path.resolve('docs/sprint6_1_4_evidence');
  fs.mkdirSync(outDir, { recursive: true });
  const finalExportPath = path.join(outDir, '15_video_studio_timeline_export.mp4');

  const timelineResult = await kineticProvider.composeTimeline({
    characterId: 8,
    title: 'Priya Photoreal Living Timeline',
    aspectRatio: '9:16',
    canvasStyle: 'stage_matte',
    templateId: 'character_intro',
    audioTrack: 'auravo_ambient_lounge',
    audioVolume: 0.25,
    outputVideoPath: finalExportPath,
    scenes: [
      {
        id: 'scene-1',
        title: 'Scene 1: Introduction',
        durationSec: 2.5,
        cameraPreset: 'push_in',
        mediaType: 'living_character',
        livingClipUrl: livingClip.videoUrl,
        livingBehavior: 'gentle_smile',
        livingIntensity: 1.0,
        titleText: 'Meet Priya',
        subtitleText: 'Next-Generation Living Digital Identity',
        titlePlacement: 'top',
        subtitlePlacement: 'bottom',
        showTitle: true,
        showSubtitle: true,
        boxStyle: 'pill',
        transitionToNext: 'crossfade',
      },
      {
        id: 'scene-2',
        title: 'Scene 2: Photographic Detail',
        durationSec: 2.5,
        cameraPreset: 'pan_right',
        mediaType: 'image',
        titleText: 'Photographic Realism',
        subtitleText: 'Natural Human Texture & Anatomy',
        titlePlacement: 'top',
        subtitlePlacement: 'bottom',
        showTitle: true,
        showSubtitle: true,
        boxStyle: 'pill',
        transitionToNext: 'crossfade',
      },
      {
        id: 'scene-3',
        title: 'Scene 3: Production Vision',
        durationSec: 2.5,
        cameraPreset: 'pull_out',
        mediaType: 'image',
        titleText: 'Powered by Auravo',
        subtitleText: 'Zero-Cost Local Video Production Engine',
        titlePlacement: 'bottom',
        subtitlePlacement: 'bottom',
        showTitle: true,
        showSubtitle: true,
        boxStyle: 'pill',
        transitionToNext: 'fade_black',
      },
    ],
  });

  const fileSize = fs.statSync(finalExportPath).size;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(finalExportPath)).digest('hex');

  console.log(`\nVideo Studio Export Complete:`);
  console.log(`  Path: ${finalExportPath}`);
  console.log(`  Size: ${fileSize} bytes`);
  console.log(`  SHA256: ${hash}`);
  console.log(`  Duration: ${timelineResult.durationSec}s`);
  console.log(`  Resolution: ${timelineResult.width}x${timelineResult.height}`);
}

main().catch((err) => {
  console.error('Export failed:', err);
  process.exit(1);
});
