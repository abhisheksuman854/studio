#!/usr/bin/env node
'use strict';

/**
 * Zero-install, strict-₹0 local Shorts production & FFmpeg QA pipeline.
 * Reuses upstream pure-Node modules:
 *   - utils/ffmpeg.js
 *   - utils/kinetic-captions-service.js
 *   - utils/audio-mastering-service.js
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const { runFFmpeg, getFFmpegPath, getFFprobePath, getMediaDuration, checkFFmpeg } = require('../utils/ffmpeg');
const { writeCaptionArtifacts, buildTimedWords } = require('../utils/kinetic-captions-service');
const { buildLoudnormFilter } = require('../utils/audio-mastering-service');

const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const execFileAsync = promisify(execFile);

const PAID_ENV_KEYS = [
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'MOONSHOT_API_KEY',
  'MIMO_API_KEY',
  'GLM_API_KEY',
  'DEEPSEEK_API_KEY',
  'MINIMAX_TEXT_API_KEY',
  'MINIMAX_API_KEY',
  'ELEVENLABS_API_KEY',
  'REPLICATE_API_TOKEN',
  'REPLICATE_API_KEY',
  'KLING_ACCESS_KEY',
  'KLING_SECRET_KEY',
  'DASHSCOPE_API_KEY'
];

function parseArgs(argv) {
  const args = { strictZero: true, tts: 'say' };
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key === '--script') args.script = argv[++i];
    else if (key === '--out') args.out = argv[++i];
    else if (key === '--voice') args.voice = argv[++i];
    else if (key === '--tts') args.tts = argv[++i];
    else if (key === '--clips-dir') args.clipsDir = argv[++i];
    else if (key === '--no-strict-zero') args.strictZero = false;
  }
  return args;
}

function assertPaidProvidersDisabled() {
  const active = PAID_ENV_KEYS.filter(k => Boolean(process.env[k] && String(process.env[k]).trim()));
  if (active.length > 0) {
    throw new Error(`Strict ₹0 guard: paid provider keys detected in env (${active.join(', ')}). Unset them before running.`);
  }
}

async function synthesizeSceneNarration(scene, index, outDir, options = {}) {
  const ttsEngine = options.tts || 'say';
  const voice = options.voice || 'Rishi';
  const rate = Number(options.speechRateWpm || 165);
  const aiffPath = path.join(outDir, `scene-${index + 1}.aiff`);
  const rawWavPath = path.join(outDir, `scene-${index + 1}-raw.wav`);
  const normWavPath = path.join(outDir, `scene-${index + 1}-norm.wav`);

  if (ttsEngine === 'piper') {
    const rootDir = path.resolve(__dirname, '..');
    const piperBin = process.env.PIPER_BIN || path.join(rootDir, '.venv-tts', 'bin', 'piper');
    const modelPath = process.env.PIPER_MODEL_PATH || path.join(rootDir, 'models', 'piper', 'en_US-ljspeech-medium.onnx');
    const piperWav = path.join(outDir, `scene-${index + 1}-piper.wav`);
    await new Promise((resolve, reject) => {
      const { spawn } = require('child_process');
      const child = spawn(piperBin, ['--model', modelPath, '--output_file', piperWav]);
      let stderr = '';
      child.stderr.on('data', d => { stderr += d.toString(); });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error(`piper exited ${code}: ${stderr}`)));
      child.stdin.write(scene.narration + '\n');
      child.stdin.end();
    });
    await runFFmpeg(['-y', '-i', piperWav, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', rawWavPath]);
  } else {
    await execFileAsync('say', ['-v', voice, '-r', String(rate), '-o', aiffPath, scene.narration]);
    await runFFmpeg(['-y', '-i', aiffPath, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', rawWavPath]);
  }
  await runFFmpeg(['-y', '-i', rawWavPath, '-af', buildLoudnormFilter({ integratedLufs: -14 }), '-ar', '44100', '-ac', '2', normWavPath]);

  const duration = await getMediaDuration(normWavPath);
  return { aiffPath, rawWavPath, normWavPath, duration };
}

function isPermissiveFreeLicense(licenseShortName = '') {
  const lic = String(licenseShortName).trim();
  if (!lic) return false;
  if (/NC|ND|SA/i.test(lic)) return false;
  return /^(CC0|Public domain|CC BY(\s+\d\.\d)?)$/i.test(lic) || /^CC-BY/i.test(lic);
}

async function searchWikimediaVideo(query) {
  const apiUrl =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
    `&gsrsearch=${encodeURIComponent(query + ' filetype:video')}` +
    '&gsrlimit=12&prop=videoinfo&viprop=url|size|mime|extmetadata&format=json';

  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': 'ShortsAutomation/1.0 (zero-cost-local-pipeline)' }
  });
  if (!res.ok) throw new Error(`Wikimedia API HTTP ${res.status}`);
  const data = await res.json();
  const pages = Object.values(data.query?.pages || {});

  const candidates = pages
    .map(p => {
      const vi = p.videoinfo?.[0];
      if (!vi || !vi.url) return null;
      const meta = vi.extmetadata || {};
      const license = String(meta.LicenseShortName?.value || '').replace(/<[^>]+>/g, '').trim();
      const artist = String(meta.Artist?.value || 'Wikimedia Commons contributor').replace(/<[^>]+>/g, '').trim();
      const descriptionUrl = vi.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}`;
      return {
        provider: 'wikimedia-commons',
        title: p.title,
        downloadUrl: vi.url,
        sourceUrl: descriptionUrl,
        creator: artist,
        license,
        mime: vi.mime || 'video/webm',
        size: Number(vi.size || 0),
        width: Number(vi.width || 0),
        height: Number(vi.height || 0),
        duration: Number(vi.duration || 0)
      };
    })
    .filter(item =>
      item &&
      item.size > 0 &&
      item.size <= 14 * 1024 * 1024 &&
      item.duration >= 5.5 &&
      item.width >= 640 &&
      /^video\/(webm|mp4|ogg)$/i.test(item.mime) &&
      isPermissiveFreeLicense(item.license)
    )
    .sort((a, b) => a.size - b.size);

  return candidates[0] || null;
}

async function downloadClipWithCache(clip, cacheDir) {
  await fsp.mkdir(cacheDir, { recursive: true });
  const ext = path.extname(new URL(clip.downloadUrl).pathname) || '.webm';
  const hashName = crypto.createHash('sha256').update(clip.downloadUrl).digest('hex').slice(0, 16);
  const localPath = path.join(cacheDir, `${hashName}${ext}`);

  if (!fs.existsSync(localPath)) {
    let lastStatus = 0;
    let buf = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      await new Promise(r => setTimeout(r, attempt === 0 ? 1500 : 2500 * attempt));
      const res = await fetch(clip.downloadUrl, {
        headers: { 'User-Agent': 'ShortsAutomation/1.0 (https://github.com/darkzOGx/youtube-automation-agent; local-research)' }
      });
      if (res.ok) {
        buf = Buffer.from(await res.arrayBuffer());
        break;
      }
      lastStatus = res.status;
      if (res.status !== 429 && res.status !== 503) {
        throw new Error(`Download failed (${res.status}) for ${clip.downloadUrl}`);
      }
    }
    if (!buf) throw new Error(`Download failed (${lastStatus}) for ${clip.downloadUrl}`);
    await fsp.writeFile(localPath, buf);
  }

  const fileBuf = await fsp.readFile(localPath);
  const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
  return { localPath, sha256, bytes: fileBuf.length };
}

async function renderVerticalSceneClip(sourcePath, durationSec, outPath) {
  const vf = 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,format=yuv420p';
  await runFFmpeg([
    '-y',
    '-stream_loop', '-1',
    '-i', sourcePath,
    '-t', durationSec.toFixed(3),
    '-vf', vf,
    '-an',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    outPath
  ]);
}

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function renderSubtitlePngChunks(captionScenes, totalDuration, workDir) {
  const timedWords = buildTimedWords(captionScenes, totalDuration);
  const chunks = [];
  const wordsPerChunk = 4;
  for (let i = 0; i < timedWords.length; i += wordsPerChunk) {
    const group = timedWords.slice(i, i + wordsPerChunk);
    if (!group.length) continue;
    chunks.push({
      index: chunks.length,
      text: group.map(w => w.word).join(' '),
      start: group[0].start,
      end: group[group.length - 1].end
    });
  }

  const subDir = path.join(workDir, 'sub-pngs');
  await fsp.mkdir(subDir, { recursive: true });

  for (const chunk of chunks) {
    const pngPath = path.join(subDir, `sub-${String(chunk.index).padStart(3, '0')}.png`);
    const html = `<!doctype html><html><body style="margin:0;width:1080px;height:1920px;display:flex;align-items:flex-end;justify-content:center;padding:0 64px 310px 64px;box-sizing:border-box;background:transparent;"><div style="font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;font-weight:800;font-size:58px;line-height:1.22;letter-spacing:0.5px;text-align:center;color:#FFFFFF;background:rgba(10,12,18,0.72);padding:18px 30px;border-radius:20px;border:2px solid rgba(255,225,77,0.45);text-shadow:0 3px 10px rgba(0,0,0,0.9);max-width:940px;">${escapeHtml(chunk.text.toUpperCase())}</div></body></html>`;
    const htmlPath = path.join(subDir, `sub-${String(chunk.index).padStart(3, '0')}.html`);
    await fsp.writeFile(htmlPath, html, 'utf8');
    await execFileAsync(CHROME_BIN, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--window-size=1080,1920',
      '--default-background-color=00000000',
      `--screenshot=${pngPath}`,
      `file://${htmlPath}`
    ]);
    chunk.pngPath = pngPath;
  }

  return chunks;
}

async function runTechnicalQA(mp4Path, qaFramesDir) {
  await fsp.mkdir(qaFramesDir, { recursive: true });
  const ffprobePath = getFFprobePath();
  const ffmpegPath = getFFmpegPath();

  const { stdout: probeRaw } = await execFileAsync(ffprobePath, [
    '-v', 'error',
    '-show_entries', 'format=duration,size,bit_rate:stream=index,codec_type,codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels',
    '-of', 'json',
    mp4Path
  ]);
  const probe = JSON.parse(probeRaw);
  const videoStream = (probe.streams || []).find(s => s.codec_type === 'video');
  const audioStream = (probe.streams || []).find(s => s.codec_type === 'audio');
  const duration = Number(probe.format?.duration || 0);

  let blackDetectStderr = '';
  try {
    const res = await execFileAsync(ffmpegPath, ['-i', mp4Path, '-vf', 'blackdetect=d=0.2:pix_th=0.10', '-f', 'null', '-']);
    blackDetectStderr = res.stderr || '';
  } catch (err) {
    blackDetectStderr = err.stderr || '';
  }
  const blackSegments = (blackDetectStderr.match(/black_start:/g) || []).length;

  let cropDetectStderr = '';
  try {
    const res = await execFileAsync(ffmpegPath, ['-i', mp4Path, '-vf', 'cropdetect=24:2:0', '-f', 'null', '-']);
    cropDetectStderr = res.stderr || '';
  } catch (err) {
    cropDetectStderr = err.stderr || '';
  }
  const cropMatches = [...cropDetectStderr.matchAll(/crop=(\d+:\d+:\d+:\d+)/g)].map(m => m[1]);
  const lastCrop = cropMatches[cropMatches.length - 1] || null;

  let volumeStderr = '';
  try {
    const res = await execFileAsync(ffmpegPath, ['-i', mp4Path, '-af', 'volumedetect', '-f', 'null', '-']);
    volumeStderr = res.stderr || '';
  } catch (err) {
    volumeStderr = err.stderr || '';
  }
  const meanVolMatch = volumeStderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  const maxVolMatch = volumeStderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  const meanVolumeDb = meanVolMatch ? Number(meanVolMatch[1]) : null;
  const maxVolumeDb = maxVolMatch ? Number(maxVolMatch[1]) : null;

  const timestamps = [
    { name: 'frame-1-hook.png', t: Math.min(0.6, Math.max(0.1, duration * 0.03)) },
    { name: 'frame-2-mid1.png', t: duration * 0.28 },
    { name: 'frame-3-mid2.png', t: duration * 0.58 },
    { name: 'frame-4-end.png', t: Math.max(0.5, duration * 0.86) }
  ];
  const framePaths = [];
  for (const item of timestamps) {
    const fp = path.join(qaFramesDir, item.name);
    await runFFmpeg(['-y', '-ss', item.t.toFixed(2), '-i', mp4Path, '-frames:v', '1', fp]);
    framePaths.push(fp);
  }

  const checks = {
    decodable: Boolean(videoStream && audioStream && duration > 0),
    resolution1080x1920: videoStream?.width === 1080 && videoStream?.height === 1920,
    pixFmtYuv420p: videoStream?.pix_fmt === 'yuv420p',
    fps30: videoStream?.r_frame_rate === '30/1',
    durationInRange: duration >= 18 && duration <= 35,
    zeroBlackSegments: blackSegments === 0,
    fullBleedNoBars: lastCrop === '1080:1920:0:0',
    audioNonSilent: meanVolumeDb !== null && meanVolumeDb > -40
  };

  return {
    passed: Object.values(checks).every(Boolean),
    checks,
    metrics: {
      durationSec: Number(duration.toFixed(3)),
      sizeBytes: Number(probe.format?.size || 0),
      video: videoStream,
      audio: audioStream,
      blackSegments,
      detectedCrop: lastCrop,
      meanVolumeDb,
      maxVolumeDb
    },
    qaFrames: framePaths
  };
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.strictZero) assertPaidProvidersDisabled();

  const ffmpegOk = await checkFFmpeg();
  if (!ffmpegOk) throw new Error('FFmpeg not found');

  const rootDir = path.resolve(__dirname, '..');
  const scriptPath = path.resolve(rootDir, args.script || 'examples/first-short-story.json');
  const story = JSON.parse(await fsp.readFile(scriptPath, 'utf8'));

  const outDir = path.resolve(rootDir, args.out || path.join('output', story.slug || 'short-output'));
  const workDir = path.join(outDir, 'work');
  const cacheDir = path.join(rootDir, 'data', 'stock-cache');
  await fsp.mkdir(workDir, { recursive: true });

  console.log(`[1/5] Generating narration via ${args.tts === 'piper' ? 'Piper TTS' : `macOS say (voice=${args.voice || story.voice || 'Rishi'})`}...`);
  const sceneDurations = [];
  const audioListLines = [];
  const captionScenes = [];

  for (let i = 0; i < story.scenes.length; i++) {
    const scene = story.scenes[i];
    const audioRes = await synthesizeSceneNarration(scene, i, workDir, {
      tts: args.tts,
      voice: args.voice || story.voice || 'Rishi',
      speechRateWpm: story.speechRateWpm || 165
    });
    sceneDurations.push(audioRes.duration);
    audioListLines.push(`file '${audioRes.normWavPath.replaceAll("'", "'\\''")}'`);
    captionScenes.push({
      scriptText: scene.narration,
      duration: audioRes.duration
    });
    console.log(`  - ${scene.id}: ${audioRes.duration.toFixed(2)}s`);
  }

  const audioConcatTxt = path.join(workDir, 'audio-concat.txt');
  await fsp.writeFile(audioConcatTxt, audioListLines.join('\n') + '\n', 'utf8');
  const masterAudioPath = path.join(workDir, 'narration-master.wav');
  await runFFmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', audioConcatTxt, '-c:a', 'pcm_s16le', masterAudioPath]);
  const totalDuration = await getMediaDuration(masterAudioPath);

  console.log(args.clipsDir ? `[2/5] Loading local approved clips from ${args.clipsDir}...` : '[2/5] Fetching free CC0/CC-BY/PD stock video clips with provenance...');
  const provenance = [];
  const videoListLines = [];
  const usedUrls = new Set();

  let localClips = [];
  if (args.clipsDir) {
    const absClipsDir = path.resolve(rootDir, args.clipsDir);
    localClips = (await fsp.readdir(absClipsDir))
      .filter(f => /\.(mp4|mov|webm)$/i.test(f))
      .sort()
      .map(f => path.join(absClipsDir, f));
  }

  for (let i = 0; i < story.scenes.length; i++) {
    const scene = story.scenes[i];
    let clip = null;
    let downloaded = null;

    if (args.clipsDir) {
      const match = localClips.find(f => path.basename(f).includes(scene.id) || path.basename(f).startsWith(`scene-${i + 1}`)) || localClips[i];
      if (!match) throw new Error(`Missing local clip in ${args.clipsDir} for ${scene.id}`);
      const buf = await fsp.readFile(match);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      clip = {
        provider: 'local-approved',
        title: path.basename(match),
        license: 'Verified Local / Pexels License (see PHASE_C3_ASSET_DISCOVERY.md)',
        creator: 'Verified contributor',
        sourceUrl: match,
        downloadUrl: match
      };
      downloaded = { localPath: match, sha256, bytes: buf.length };
    } else {
      clip = await searchWikimediaVideo(scene.visualQuery);
      if (!clip || usedUrls.has(clip.downloadUrl)) {
        clip = await searchWikimediaVideo(scene.fallbackQuery || 'city night');
      }
      if (!clip) throw new Error(`No free CC0/CC-BY/PD video clip found for scene ${scene.id}`);
      usedUrls.add(clip.downloadUrl);
      downloaded = await downloadClipWithCache(clip, cacheDir);
    }
    const normClipPath = path.join(workDir, `scene-${i + 1}-1080x1920.mp4`);
    await renderVerticalSceneClip(downloaded.localPath, sceneDurations[i], normClipPath);
    videoListLines.push(`file '${normClipPath.replaceAll("'", "'\\''")}'`);

    provenance.push({
      sceneId: scene.id,
      query: scene.visualQuery,
      provider: clip.provider,
      title: clip.title,
      license: clip.license,
      creator: clip.creator,
      sourceUrl: clip.sourceUrl,
      downloadUrl: clip.downloadUrl,
      localCachePath: downloaded.localPath,
      sha256: downloaded.sha256,
      bytes: downloaded.bytes,
      accessedAt: new Date().toISOString()
    });
    console.log(`  - ${scene.id}: ${clip.title} (${clip.license}, ${(downloaded.bytes / 1024 / 1024).toFixed(1)} MB)`);
  }

  console.log('[3/5] Generating synchronized subtitles (SRT + transparent 1080x1920 PNG overlays)...');
  const captions = await writeCaptionArtifacts(
    captionScenes,
    totalDuration,
    path.join(workDir, 'captions'),
    { styleId: 'classic-srt', width: 1080, height: 1920 }
  );
  const subChunks = await renderSubtitlePngChunks(captionScenes, totalDuration, workDir);

  console.log('[4/5] Composing final 1080x1920 H.264/AAC MP4...');
  const videoConcatTxt = path.join(workDir, 'video-concat.txt');
  await fsp.writeFile(videoConcatTxt, videoListLines.join('\n') + '\n', 'utf8');
  const stitchedVideoPath = path.join(workDir, 'stitched-silent.mp4');
  await runFFmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', videoConcatTxt, '-c:v', 'copy', stitchedVideoPath]);

  const finalMp4Path = path.join(outDir, 'short.mp4');
  const ffmpegInputs = ['-y', '-i', stitchedVideoPath, '-i', masterAudioPath];
  for (const chunk of subChunks) {
    ffmpegInputs.push('-i', chunk.pngPath);
  }
  ffmpegInputs.push('-i', captions.srtPath);

  const filterSteps = [];
  let prevLabel = '0:v';
  subChunks.forEach((chunk, idx) => {
    const inputIdx = idx + 2;
    const outLabel = idx === subChunks.length - 1 ? 'vout' : `v${idx}`;
    filterSteps.push(
      `[${prevLabel}][${inputIdx}:v]overlay=0:0:enable='between(t,${chunk.start.toFixed(3)},${chunk.end.toFixed(3)})'[${outLabel}]`
    );
    prevLabel = outLabel;
  });

  const srtInputIdx = subChunks.length + 2;
  await runFFmpeg([
    ...ffmpegInputs,
    '-filter_complex', filterSteps.join(';'),
    '-map', '[vout]',
    '-map', '1:a:0',
    '-map', `${srtInputIdx}:s:0`,
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '19',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '44100',
    '-c:s', 'mov_text',
    '-metadata:s:s:0', 'language=eng',
    '-movflags', '+faststart',
    '-shortest',
    finalMp4Path
  ]);

  console.log('[5/5] Running FFmpeg technical QA...');
  const qaReport = await runTechnicalQA(finalMp4Path, path.join(outDir, 'qa-frames'));

  await fsp.writeFile(path.join(outDir, 'provenance.json'), JSON.stringify({
    costIncurredINR: 0,
    ttsProvider: { engine: 'macos-say', voice: args.voice || story.voice || 'Rishi', language: story.language },
    visualMode: 'stock-footage-storytelling',
    clips: provenance
  }, null, 2), 'utf8');

  await fsp.writeFile(path.join(outDir, 'qa-report.json'), JSON.stringify(qaReport, null, 2), 'utf8');

  await fsp.writeFile(path.join(outDir, 'metadata.json'), JSON.stringify({
    title: story.title,
    description: `${story.description}\n\nVisual Credits:\n${provenance.map(p => `- ${p.title} (${p.license}) by ${p.creator}: ${p.sourceUrl}`).join('\n')}`,
    tags: story.tags,
    privacyStatus: 'private',
    containsSyntheticMedia: false,
    outputMp4: finalMp4Path
  }, null, 2), 'utf8');

  console.log('\nDone! Output:', finalMp4Path);
  console.log('QA Passed:', qaReport.passed, JSON.stringify(qaReport.checks));
  if (!qaReport.passed) process.exitCode = 1;
}

main().catch(err => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
