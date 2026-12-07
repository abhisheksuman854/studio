import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../db.js';
import { createNarrationStudioRouter } from '../narration_studio.js';
import { NarrationService } from '../providers/narration_service.js';
import { LearningProvenanceService } from '../providers/learning_provenance.js';
import { LANGUAGE_REGISTRY } from '../providers/language_registry.js';
import { selectNarrationExecutionPolicy } from '../providers/adaptive_narration_coordinator.js';
import { formatSrtFromSegments } from '../providers/piper_tts.js';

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

test('Expanded language registry exposes all 27+ languages with honest statuses and distinct Bihari/Awadhi entries', async () => {
  const db = openDb(':memory:');
  try {
    const router = createNarrationStudioRouter(db, {
      piperAvailabilityCheck: () => ({
        available: true,
        piperBin: '/mock/piper',
        voicesDir: '/mock/voices',
        installedVoices: ['en_US_ljspeech_medium', 'bn_BD_google_medium'],
      }),
    });

    const caps = await invokeRouter(router, 'GET', '/capabilities');
    assert.equal(caps.status, 200);
    const langs: any[] = caps.body.languages;
    assert.equal(langs.length, LANGUAGE_REGISTRY.length);

    const codes = new Set(langs.map((l) => l.code));
    for (const required of [
      'en', 'hi', 'bn', 'bho', 'mai', 'mag', 'awa', 'hne', 'mr', 'gu', 'pa', 'or', 'as',
      'ta', 'te', 'kn', 'ml', 'ur', 'raj', 'bgc', 'fr', 'es', 'pt', 'ar', 'zh-Hans', 'zh-Hant', 'ja',
    ]) {
      assert.ok(codes.has(required), `Missing language code: ${required}`);
    }

    // Distinctness & honest statuses
    const bho = langs.find((l) => l.code === 'bho');
    const mai = langs.find((l) => l.code === 'mai');
    const ur = langs.find((l) => l.code === 'ur');
    const ar = langs.find((l) => l.code === 'ar');
    assert.equal(bho.scriptStatus, 'SCRIPT_GENERATION_UNVERIFIED');
    assert.equal(bho.ttsStatus, 'TTS_UNAVAILABLE');
    assert.equal(mai.scriptStatus, 'NOT_IMPLEMENTED');
    assert.equal(ur.direction, 'rtl');
    assert.equal(ar.direction, 'rtl');

    // Voice catalogue never invents voices for languages without installed Piper weights
    assert.equal(caps.body.voicesByLanguage.en.voices.length, 1);
    assert.equal(caps.body.voicesByLanguage.bn.voices.length, 1);
    assert.equal(caps.body.voicesByLanguage.hi.voices.length, 0);
    assert.equal(caps.body.voicesByLanguage.bho.voices.length, 0);
    assert.equal(caps.body.voicesByLanguage.fr.voices.length, 0);
  } finally {
    db.close();
  }
});

test('Generates EN, BN, HI, BHO scripts, preserves language on save/reopen, applies Bhojpuri learning, and rejects unsupported languages', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO users (id, email, passwordHash) VALUES (1, ?, ?)').run('lang@auravo.local', 'hash');

  try {
    const router = createNarrationStudioRouter(db);
    const learning = new LearningProvenanceService(db);

    // 1. Generate in all 4 priority languages
    const results: Record<string, any> = {};
    for (const lang of ['en', 'bn', 'hi', 'bho']) {
      const res = await invokeRouter(router, 'POST', '/generate-script', {
        topic: 'Morning Hope',
        language: lang,
        targetDurationSec: 30,
      });
      assert.equal(res.status, 200, `Failed for ${lang}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.result.language, lang);
      assert.ok(res.body.result.script.length > 20);
      results[lang] = res.body.result;
    }

    // Verify Bhojpuri is distinct from Hindi and flags the pre-correction Hindi copula "है"
    assert.notEqual(results.bho.script, results.hi.script);
    assert.match(results.bho.script, /काहे|बा|हमनी|रउआ/);
    assert.equal(results.bho.validation.language.passed, false);

    // 2. Save and reopen Bhojpuri project preserving language
    const saved = await invokeRouter(router, 'POST', '/projects', {
      title: 'Bhojpuri Morning Hope',
      topic: 'Morning Hope',
      language: 'bho',
      targetDurationSec: 30,
      generatedScript: results.bho.script,
    });
    assert.equal(saved.status, 201);
    assert.equal(saved.body.project.language, 'bho');

    const reopened = await invokeRouter(router, 'GET', `/projects/${saved.body.project.id}`);
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.project.language, 'bho');

    // 3. Approve a Bhojpuri correction and verify later Bhojpuri generation uses it while BN/HI stay untouched
    learning.submitCorrection({
      ownerId: 1,
      language: 'bho',
      dialect: 'standard',
      originalText: 'आज हम बहुत खुश है',
      correctedText: 'आज हमनी के मन बहुते खुस बा',
      supportingEvidence: 'Natural Bhojpuri expression',
      approveImmediately: true,
    });

    const bhoAfter = await invokeRouter(router, 'POST', '/generate-script', {
      topic: 'Morning Hope',
      language: 'bho',
      targetDurationSec: 30,
    });
    assert.equal(bhoAfter.status, 200);
    assert.ok(bhoAfter.body.result.script.includes('आज हमनी के मन बहुते खुस बा'));
    assert.ok(!bhoAfter.body.result.script.includes('आज हम बहुत खुश है'));
    assert.equal(bhoAfter.body.result.validation.language.passed, true);
    assert.equal(bhoAfter.body.result.languageProfileVersion, 'bho-v1.0.1');

    const bnProfile = learning.getOrInitProfile(1, 'bn', 'standard');
    const hiProfile = learning.getOrInitProfile(1, 'hi', 'standard');
    assert.equal(bnProfile.activeRules.length, 0);
    assert.equal(hiProfile.activeRules.length, 0);

    // 4. Unsupported language fails clearly with 422 and no silent fallback
    const maiFail = await invokeRouter(router, 'POST', '/generate-script', {
      topic: 'Morning Hope',
      language: 'mai',
      targetDurationSec: 30,
    });
    assert.equal(maiFail.status, 422);
    assert.equal(maiFail.body.code, 'LANGUAGE_NOT_IMPLEMENTED');

    // 5. RTL SRT formatting preserves native script and embeds RTL marks for Urdu/Arabic
    const urSrt = formatSrtFromSegments([{ index: 0, text: 'یہ ایک تجربہ ہے', startSec: 0, endSec: 2, durationSec: 2 }], 'ur');
    assert.ok(urSrt.includes('\u202Bیہ ایک تجربہ ہے\u202C'));
  } finally {
    db.close();
  }
});

test('Resource-aware admission blocks local LLM when RAM < 700 MB or disk < 512 MB without failing 8 GB safe runs', () => {
  const MB = 1024 * 1024;
  const lowRam = selectNarrationExecutionPolicy({
    modelName: 'qwen2.5:1.5b',
    totalRamBytes: 8192 * MB,
    availableRamBytes: 550 * MB,
    freeDiskBytes: 2000 * MB,
  });
  assert.equal(lowRam.mode, 'LOW_RESOURCE');
  assert.equal(lowRam.admissionState, 'WAITING_FOR_RESOURCES');
  assert.equal(lowRam.admitLocalLlm, false);
  assert.match(lowRam.admissionBlockReason || '', /paused right now to keep your device responsive/i);

  const lowDisk = selectNarrationExecutionPolicy({
    modelName: 'qwen2.5:1.5b',
    totalRamBytes: 8192 * MB,
    availableRamBytes: 1200 * MB,
    freeDiskBytes: 300 * MB,
    ollamaReachable: true,
    installedOllamaModels: ['qwen2.5:1.5b'],
  });
  assert.equal(lowDisk.admissionState, 'RESOURCE_UNAVAILABLE');
  assert.equal(lowDisk.admitLocalLlm, false);
  assert.match(lowDisk.admissionBlockReason || '', /storage is too low/i);

  const safe8Gb = selectNarrationExecutionPolicy({
    modelName: 'qwen2.5:1.5b',
    totalRamBytes: 8192 * MB,
    availableRamBytes: 1200 * MB,
    freeDiskBytes: 2000 * MB,
    ollamaReachable: true,
    installedOllamaModels: ['qwen2.5:1.5b'],
    languageCode: 'en',
    languageScriptStatus: 'SCRIPT_GENERATION_AVAILABLE',
  });
  assert.equal(safe8Gb.mode, 'LOW_RESOURCE');
  assert.equal(safe8Gb.admissionState, 'READY_WITH_REDUCED_CONTEXT');
  assert.equal(safe8Gb.admitLocalLlm, true);
  assert.equal(safe8Gb.admissionBlockReason, null);

  const missingModel = selectNarrationExecutionPolicy({
    modelName: 'gemma2:2b',
    totalRamBytes: 8192 * MB,
    availableRamBytes: 1200 * MB,
    freeDiskBytes: 2000 * MB,
    ollamaReachable: true,
    installedOllamaModels: ['qwen2.5:1.5b'],
  });
  assert.equal(missingModel.admissionState, 'MODEL_NOT_INSTALLED');
  assert.equal(missingModel.admitLocalLlm, false);

  const unverifiedLang = selectNarrationExecutionPolicy({
    modelName: 'qwen2.5:1.5b',
    totalRamBytes: 8192 * MB,
    availableRamBytes: 1200 * MB,
    freeDiskBytes: 2000 * MB,
    ollamaReachable: true,
    installedOllamaModels: ['qwen2.5:1.5b'],
    languageCode: 'bho',
    languageScriptStatus: 'SCRIPT_GENERATION_UNVERIFIED',
  });
  assert.equal(unverifiedLang.admissionState, 'LANGUAGE_NOT_VERIFIED');
  assert.equal(unverifiedLang.admitLocalLlm, true);

  const offlineOllama = selectNarrationExecutionPolicy({
    modelName: 'qwen2.5:1.5b',
    totalRamBytes: 8192 * MB,
    availableRamBytes: 1200 * MB,
    freeDiskBytes: 2000 * MB,
    ollamaReachable: false,
    installedOllamaModels: [],
  });
  assert.equal(offlineOllama.admissionState, 'RESOURCE_UNAVAILABLE');
  assert.equal(offlineOllama.admitLocalLlm, false);
});
