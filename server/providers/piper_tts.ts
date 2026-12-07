import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ResourceCoordinator } from '../coordinator/coordinator.js';
import type { Reservation } from '../coordinator/types.js';
import type { SupportedAudioMode } from './types.js';
import { formatSubtitleTextForDirection } from './language_registry.js';

const execFileAsync = promisify(execFile);

export const PIPER_BIN_PATH = path.join(os.homedir(), '.local', 'share', 'auravo', 'workers', 'piper', '.venv', 'bin', 'piper');
export const PIPER_VOICES_DIR = path.join(os.homedir(), '.local', 'share', 'auravo', 'workers', 'piper', 'voices');

export type NarratorPresentation = 'female' | 'male' | 'neutral' | 'unspecified';

export interface ApprovedPiperVoice {
  id: string;
  language: 'en' | 'bn';
  label: string;
  presentation: NarratorPresentation;
  onnxFilename: string;
  configFilename: string;
  licence: string;
  sourceUrl: string;
  commercialUse: boolean;
}

export const APPROVED_PIPER_VOICES: Record<string, ApprovedPiperVoice> = {
  en_US_ljspeech_medium: {
    id: 'en_US_ljspeech_medium',
    language: 'en',
    label: 'English (US) — LJSpeech Medium (Public Domain)',
    presentation: 'female',
    onnxFilename: 'en_US-ljspeech-medium.onnx',
    configFilename: 'en_US-ljspeech-medium.onnx.json',
    licence: 'Public Domain (LJ Speech Dataset)',
    sourceUrl: 'https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/medium',
    commercialUse: true,
  },
  bn_BD_google_medium: {
    id: 'bn_BD_google_medium',
    language: 'bn',
    label: 'Bengali (BD/IN) — Google Medium (CC BY-SA 4.0 / CMU)',
    presentation: 'unspecified',
    onnxFilename: 'bn_BD-google-medium.onnx',
    configFilename: 'bn_BD-google-medium.onnx.json',
    licence: 'CC BY-SA 4.0 (OpenSLR 37) / CMU License',
    sourceUrl: 'https://huggingface.co/rhasspy/piper-voices/tree/main/bn/bn_BD/google/medium',
    commercialUse: true,
  },
};

export function getAvailableVoicesForLanguage(
  language: string,
  installedVoiceIds?: string[],
  presentation?: 'any' | NarratorPresentation
): {
  voices: ApprovedPiperVoice[];
  allLanguageVoices: ApprovedPiperVoice[];
  availablePresentations: NarratorPresentation[];
  presentationAvailable: boolean;
  presentationNote?: string;
} {
  const installedSet = installedVoiceIds ? new Set(installedVoiceIds) : null;
  const allLanguageVoices = Object.values(APPROVED_PIPER_VOICES).filter((v) => {
    const langMatch = language === 'en-bn' ? v.language === 'en' || v.language === 'bn' : v.language === language;
    const isInstalled = installedSet ? installedSet.has(v.id) : true;
    return langMatch && isInstalled;
  });

  const availablePresentations = Array.from(new Set(allLanguageVoices.map((v) => v.presentation)));
  if (!presentation || presentation === 'any') {
    return {
      voices: allLanguageVoices,
      allLanguageVoices,
      availablePresentations,
      presentationAvailable: allLanguageVoices.length > 0,
    };
  }

  const filtered = allLanguageVoices.filter((v) => v.presentation === presentation);
  if (filtered.length === 0) {
    return {
      voices: [],
      allLanguageVoices,
      availablePresentations,
      presentationAvailable: false,
      presentationNote:
        allLanguageVoices.length > 0
          ? `No ${presentation} narrator voice is installed for ${language}. Available installed voice(s): ${allLanguageVoices.map((v) => v.label).join(', ')}.`
          : `No Piper voice is installed for ${language}.`,
    };
  }

  return {
    voices: filtered,
    allLanguageVoices,
    availablePresentations,
    presentationAvailable: true,
  };
}

export function validateVoiceSelectionForLanguage(
  voiceId: string,
  language: string,
  installedVoiceIds?: string[]
): { ok: true; voice: ApprovedPiperVoice } | { ok: false; error: string } {
  const voice = APPROVED_PIPER_VOICES[voiceId];
  if (!voice) {
    return { ok: false, error: `Unknown or unapproved narrator voice "${voiceId}".` };
  }
  if (installedVoiceIds && !installedVoiceIds.includes(voiceId)) {
    return { ok: false, error: `Selected voice "${voice.label}" is not installed on this device.` };
  }
  if (language !== 'en-bn' && voice.language !== language) {
    return {
      ok: false,
      error: `Selected voice "${voice.label}" (${voice.language}) is incompatible with script language "${language}".`,
    };
  }
  return { ok: true, voice };
}

export interface NarrationSegmentTiming {
  index: number;
  text: string;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface NarrationAudioOptions {
  ownerId: number;
  projectId: number;
  text: string;
  language?: string;
  voiceId?: string;
  speed?: number;
  pauseMs?: number;
  audioMode?: SupportedAudioMode;
  musicTrackPath?: string;
  musicVolume?: number;
  normalizeAudio?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  coordinator?: ResourceCoordinator;
  signal?: AbortSignal;
}

export interface NarrationAudioResult {
  ttsEngine: 'PIPER_LOCAL';
  voiceId: string;
  voiceLicence: string;
  wavUrl: string;
  mp3Url: string | null;
  srtUrl: string;
  wavPath: string;
  mp3Path: string | null;
  srtPath: string;
  durationSec: number;
  segments: NarrationSegmentTiming[];
  elapsedMs: number;
  peakRssBytes?: number;
}

/**
 * Splits narration text into clean sentence/paragraph segments for Piper synthesis and SRT timing.
 */
export function segmentNarrationText(text: string): string[] {
  const normalized = (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .trim();
  if (!normalized) return [];
  const paragraphs = normalized.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const segments: string[] = [];

  for (const para of paragraphs) {
    // Split on English/Devanagari/Bengali sentence endings (. ! ? ।)
    const parts = para
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && /[\p{L}\p{N}]/u.test(s));
    segments.push(...parts);
  }
  return segments;
}

export function formatSrtFromSegments(segments: NarrationSegmentTiming[], languageCode = 'en'): string {
  const fmt = (sec: number) => {
    const clamped = Math.max(0, sec);
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = Math.floor(clamped % 60);
    const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
    const p = (n: number, z = 2) => String(n).padStart(z, '0');
    return `${p(hrs)}:${p(mins)}:${p(secs)},${p(ms === 1000 ? 999 : ms, 3)}`;
  };

  return segments
    .map((seg, i) => `${i + 1}\n${fmt(seg.startSec)} --> ${fmt(seg.endSec)}\n${formatSubtitleTextForDirection(seg.text.trim(), languageCode)}\n`)
    .join('\n');
}

export function validateAudioFileHeader(filePath: string, expectedFormat: 'wav' | 'mp3'): void {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Generated ${expectedFormat.toUpperCase()} audio file does not exist.`);
  }
  const stat = fs.statSync(filePath);
  if (stat.size < 128) {
    throw new Error(`Generated ${expectedFormat.toUpperCase()} audio file is too small (${stat.size} bytes).`);
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(12);
    fs.readSync(fd, header, 0, 12, 0);
    if (expectedFormat === 'wav') {
      if (header.subarray(0, 4).toString('ascii') !== 'RIFF' || header.subarray(8, 12).toString('ascii') !== 'WAVE') {
        throw new Error('Invalid WAV header (expected RIFF/WAVE).');
      }
    } else {
      const isId3 = header.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
      if (!isId3 && !isFrameSync) {
        throw new Error('Invalid MP3 header (expected ID3 or MPEG sync frame).');
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

export function checkPiperAvailability(): {
  available: boolean;
  piperBin: string;
  voicesDir: string;
  installedVoices: string[];
  reason?: string;
} {
  const piperExists = fs.existsSync(PIPER_BIN_PATH);
  const installedVoices: string[] = [];

  for (const voice of Object.values(APPROVED_PIPER_VOICES)) {
    const onnxPath = path.join(PIPER_VOICES_DIR, voice.onnxFilename);
    const cfgPath = path.join(PIPER_VOICES_DIR, voice.configFilename);
    if (fs.existsSync(onnxPath) && fs.existsSync(cfgPath)) {
      installedVoices.push(voice.id);
    }
  }

  if (!piperExists) {
    return {
      available: false,
      piperBin: PIPER_BIN_PATH,
      voicesDir: PIPER_VOICES_DIR,
      installedVoices,
      reason: `Piper binary not found at ${PIPER_BIN_PATH}`,
    };
  }
  if (installedVoices.length === 0) {
    return {
      available: false,
      piperBin: PIPER_BIN_PATH,
      voicesDir: PIPER_VOICES_DIR,
      installedVoices,
      reason: `No approved Piper voice models found in ${PIPER_VOICES_DIR}`,
    };
  }
  return {
    available: true,
    piperBin: PIPER_BIN_PATH,
    voicesDir: PIPER_VOICES_DIR,
    installedVoices,
  };
}

export function sanitizePiperCapabilitiesForClient(piper: ReturnType<typeof checkPiperAvailability>): {
  available: boolean;
  installedVoices: string[];
  reason?: string;
} {
  return {
    available: piper.available,
    installedVoices: [...piper.installedVoices],
    ...(piper.available
      ? {}
      : {
          reason:
            piper.installedVoices.length === 0
              ? 'No approved Piper voice models are currently installed on this device.'
              : 'Local Piper TTS runtime is not available on this device.',
        }),
  };
}

function getFfmpegBin(): string {
  if (fs.existsSync('/opt/homebrew/bin/ffmpeg')) return '/opt/homebrew/bin/ffmpeg';
  if (fs.existsSync('/usr/local/bin/ffmpeg')) return '/usr/local/bin/ffmpeg';
  return 'ffmpeg';
}

function getFfprobeBin(): string {
  if (fs.existsSync('/opt/homebrew/bin/ffprobe')) return '/opt/homebrew/bin/ffprobe';
  if (fs.existsSync('/usr/local/bin/ffprobe')) return '/usr/local/bin/ffprobe';
  return 'ffprobe';
}

async function probeAudioDuration(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync(getFfprobeBin(), [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const val = parseFloat(stdout.trim());
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error(`Invalid probed audio duration for ${path.basename(filePath)}`);
  }
  return val;
}

export async function synthesizeNarrationAudio(opts: NarrationAudioOptions): Promise<NarrationAudioResult> {
  const startedAt = Date.now();
  const audioMode: SupportedAudioMode = opts.audioMode || 'narration_only';
  const speed = Math.min(1.6, Math.max(0.65, opts.speed ?? 1.0));
  const pauseMs = Math.min(2000, Math.max(0, opts.pauseMs ?? 350));
  const fadeInSec = Math.min(3, Math.max(0, opts.fadeInSec ?? 0.25));
  const fadeOutSec = Math.min(3, Math.max(0, opts.fadeOutSec ?? 0.4));
  const musicVolume = Math.min(0.8, Math.max(0.05, opts.musicVolume ?? 0.25));

  const defaultVoiceId = opts.language === 'bn' ? 'bn_BD_google_medium' : 'en_US_ljspeech_medium';
  const voiceId = opts.voiceId && APPROVED_PIPER_VOICES[opts.voiceId] ? opts.voiceId : defaultVoiceId;
  const voice = APPROVED_PIPER_VOICES[voiceId];

  const audioDir = path.resolve('./data/storage/audio');
  const subDir = path.resolve('./data/storage/subtitles');
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(subDir, { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_piper_'));
  let reservation: Reservation | null = null;

  try {
    if (opts.coordinator) {
      reservation = await opts.coordinator.acquire('AUDIO_PROCESSING', `narration:${opts.ownerId}:${opts.projectId}`, {
        timeoutMs: 30_000,
        metadata: { projectId: opts.projectId, ownerId: opts.ownerId, voiceId },
      });
    }

    if (opts.signal?.aborted) {
      throw new Error('Narration audio generation was cancelled.');
    }

    const ffmpeg = getFfmpegBin();
    const token = `${opts.projectId}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const wavFilename = `narration_${token}.wav`;
    const mp3Filename = `narration_${token}.mp3`;
    const srtFilename = `narration_${token}.srt`;
    const wavPath = path.join(audioDir, wavFilename);
    const mp3Path = path.join(audioDir, mp3Filename);
    const srtPath = path.join(subDir, srtFilename);

    const segments: NarrationSegmentTiming[] = [];
    let rawNarrationWav = path.join(tmpDir, 'raw_narration.wav');

    if (audioMode === 'music_only') {
      if (!opts.musicTrackPath || !fs.existsSync(opts.musicTrackPath)) {
        throw new Error('music_only mode requires a valid user-supplied musicTrackPath.');
      }
      await execFileAsync(ffmpeg, [
        '-y',
        '-i', path.resolve(opts.musicTrackPath),
        '-t', '60',
        '-ar', '22050',
        '-ac', '1',
        rawNarrationWav,
      ]);
      const dur = await probeAudioDuration(rawNarrationWav);
      segments.push({ index: 0, text: '[Instrumental Audio]', startSec: 0, endSec: dur, durationSec: dur });
    } else {
      const avail = checkPiperAvailability();
      if (!avail.available) {
        throw new Error(avail.reason || 'Piper TTS runtime is unavailable.');
      }
      const modelPath = path.join(PIPER_VOICES_DIR, voice.onnxFilename);
      const cfgPath = path.join(PIPER_VOICES_DIR, voice.configFilename);
      if (!fs.existsSync(modelPath) || !fs.existsSync(cfgPath)) {
        throw new Error(`Approved Piper voice "${voice.id}" is not installed at ${modelPath}`);
      }

      const textChunks = segmentNarrationText(opts.text);
      if (textChunks.length === 0) {
        throw new Error('Narration script is empty.');
      }

      const lengthScale = Number((1.0 / speed).toFixed(3));
      const concatListPath = path.join(tmpDir, 'concat.txt');
      const concatEntries: string[] = [];
      let silencePath: string | null = null;

      if (pauseMs > 0 && textChunks.length > 1) {
        silencePath = path.join(tmpDir, 'silence.wav');
        await execFileAsync(ffmpeg, [
          '-y',
          '-f', 'lavfi',
          '-i', 'anullsrc=r=22050:cl=mono',
          '-t', String(pauseMs / 1000),
          silencePath,
        ]);
      }

      let cursorSec = 0;
      for (let i = 0; i < textChunks.length; i++) {
        if (opts.signal?.aborted) {
          throw new Error('Narration audio generation was cancelled.');
        }
        const chunkText = textChunks[i];
        const segWav = path.join(tmpDir, `seg_${i}.wav`);

        await new Promise<void>((resolve, reject) => {
          const child = execFile(
            PIPER_BIN_PATH,
            ['--model', modelPath, '--config', cfgPath, '--length-scale', String(lengthScale), '--output_file', segWav],
            { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
            (err) => {
              if (err) reject(err);
              else resolve();
            }
          );
          child.stdin?.write(chunkText + '\n');
          child.stdin?.end();
        });

        validateAudioFileHeader(segWav, 'wav');
        const segDur = await probeAudioDuration(segWav);
        segments.push({
          index: i,
          text: chunkText,
          startSec: Number(cursorSec.toFixed(3)),
          endSec: Number((cursorSec + segDur).toFixed(3)),
          durationSec: Number(segDur.toFixed(3)),
        });

        concatEntries.push(`file '${segWav.replace(/'/g, "'\\''")}'`);
        cursorSec += segDur;

        if (silencePath && i < textChunks.length - 1) {
          concatEntries.push(`file '${silencePath.replace(/'/g, "'\\''")}'`);
          cursorSec += pauseMs / 1000;
        }
      }

      fs.writeFileSync(concatListPath, concatEntries.join('\n'), 'utf8');
      await execFileAsync(ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-ar', '22050', '-ac', '1', rawNarrationWav]);
    }

    // Audio post-production: optional music mixing + normalization + fade-in/fade-out
    const rawDuration = await probeAudioDuration(rawNarrationWav);
    const fadeOutStart = Math.max(0, rawDuration - fadeOutSec);
    const filters: string[] = [];
    if (opts.normalizeAudio !== false) {
      filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    }
    if (fadeInSec > 0) {
      filters.push(`afade=t=in:st=0:d=${fadeInSec}`);
    }
    if (fadeOutSec > 0 && rawDuration > fadeOutSec + 0.2) {
      filters.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOutSec}`);
    }

    if (audioMode === 'narration_and_music' && opts.musicTrackPath && fs.existsSync(opts.musicTrackPath)) {
      const postFilter = filters.length > 0 ? `,${filters.join(',')}` : '';
      await execFileAsync(ffmpeg, [
        '-y',
        '-i', rawNarrationWav,
        '-stream_loop', '-1',
        '-i', path.resolve(opts.musicTrackPath),
        '-filter_complex',
        `[1:a]volume=${musicVolume}[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2${postFilter}[outa]`,
        '-map', '[outa]',
        '-ar', '22050',
        '-ac', '1',
        wavPath,
      ]);
    } else if (filters.length > 0) {
      await execFileAsync(ffmpeg, ['-y', '-i', rawNarrationWav, '-af', filters.join(','), '-ar', '22050', '-ac', '1', wavPath]);
    } else {
      fs.copyFileSync(rawNarrationWav, wavPath);
    }

    validateAudioFileHeader(wavPath, 'wav');

    // Export MP3 via FFmpeg
    let finalMp3Path: string | null = null;
    let finalMp3Url: string | null = null;
    try {
      await execFileAsync(ffmpeg, ['-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-qscale:a', '2', mp3Path]);
      validateAudioFileHeader(mp3Path, 'mp3');
      finalMp3Path = mp3Path;
      finalMp3Url = `/api/media/audio/${mp3Filename}`;
    } catch {
      finalMp3Path = null;
      finalMp3Url = null;
    }

    const srtContent = formatSrtFromSegments(segments, opts.language || voice.language);
    fs.writeFileSync(srtPath, srtContent, 'utf8');

    const totalDuration = await probeAudioDuration(wavPath);

    return {
      ttsEngine: 'PIPER_LOCAL',
      voiceId: voice.id,
      voiceLicence: voice.licence,
      wavUrl: `/api/media/audio/${wavFilename}`,
      mp3Url: finalMp3Url,
      srtUrl: `/api/media/subtitles/${srtFilename}`,
      wavPath,
      mp3Path: finalMp3Path,
      srtPath,
      durationSec: Number(totalDuration.toFixed(2)),
      segments,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
    if (reservation) {
      try {
        await reservation.release();
      } catch {}
    }
  }
}
