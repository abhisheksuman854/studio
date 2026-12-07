import express from 'express';
import { openDb } from '../server/db.js';
import { createNarrationStudioRouter } from '../server/narration_studio.js';
import { createLearningRoutes } from '../server/learning_routes.js';
import { ResourceCoordinator } from '../server/coordinator/coordinator.js';
import { getLiveAdaptiveNarrationPolicy, selectNarrationExecutionPolicy } from '../server/providers/adaptive_narration_coordinator.js';

function invokeRouter(
  router: express.Router,
  method: 'GET' | 'POST' | 'PATCH',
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
      query: {},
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

async function main() {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO users (id, email, passwordHash) VALUES (1, ?, ?)').run('sprint3@auravo.local', 'hash');
  const coordinator = new ResourceCoordinator();
  const narrationRouter = createNarrationStudioRouter(db, { coordinator });
  const learningRouter = createLearningRoutes(db);

  // 1. English generation when resources permit
  const enCap = await invokeRouter(narrationRouter, 'GET', '/capabilities?language=en');
  console.log('1. EN Capabilities:', {
    admissionState: enCap.body.adaptivePolicy?.admissionState,
    mode: enCap.body.adaptivePolicy?.mode,
    piperAvailable: enCap.body.piper?.available,
  });

  const enGen = await invokeRouter(narrationRouter, 'POST', '/generate-script', {
    topic: 'A young person overcomes self-doubt and starts a small business.',
    language: 'en',
    targetDurationSec: 60,
  });
  console.log('1. EN Generation:', {
    status: enGen.status,
    genStatus: enGen.body.result?.generationStatus,
    wordCount: enGen.body.result?.wordCount,
    elapsedMs: enGen.body.result?.elapsedMs,
  });

  // 2. Resource admission block simulation (no false learning event)
  const blockedPolicy = selectNarrationExecutionPolicy({
    modelName: 'qwen2.5:1.5b',
    totalRamBytes: 8 * 1024 * 1024 * 1024,
    availableRamBytes: 500 * 1024 * 1024,
    freeDiskBytes: 2000 * 1024 * 1024,
    ollamaReachable: true,
    installedOllamaModels: ['qwen2.5:1.5b'],
    languageCode: 'en',
    languageScriptStatus: 'SCRIPT_GENERATION_AVAILABLE',
  });
  console.log('2. Admission Block Check:', {
    admissionState: blockedPolicy.admissionState,
    admitLocalLlm: blockedPolicy.admitLocalLlm,
    summary: blockedPolicy.userFriendlySummary,
  });

  // 3. Bengali, Hindi, Bhojpuri honest unverified status
  const langs: any[] = enCap.body.languages || [];
  console.log(
    '3. Unverified Statuses:',
    langs
      .filter((l) => ['en', 'bn', 'hi', 'bho'].includes(l.code))
      .map((l) => ({
        code: l.code,
        scriptGeneration: l.capabilityStates?.scriptGeneration,
        nativeQuality: l.capabilityStates?.nativeQualityVerification,
        tts: l.capabilityStates?.ttsAvailability,
        subtitles: l.capabilityStates?.subtitleRendering,
      })),
  );

  // 4, 5, 6. Manual Bengali, Hindi, Bhojpuri script entry & save
  const manualEntries = [
    { lang: 'bn', title: 'Manual Bengali', text: 'বাবা আর মেয়ের অনেক বছর পর দেখা হলো, আর পুরনো দিনের স্মৃতি আবার জেগে উঠল।' },
    { lang: 'hi', title: 'Manual Hindi', text: 'कई सालों बाद दो पुराने दोस्त मिले और बचपन की यादें ताज़ा हो गईं।' },
    { lang: 'bho', title: 'Manual Bhojpuri', text: 'आज हमनी के मन बहुते खुस बा, काहे कि साँझ के बेला में ऊ आपन दिल के बात कह देलन।' },
  ];
  const savedIds: Record<string, number> = {};
  for (const m of manualEntries) {
    const saved = await invokeRouter(narrationRouter, 'POST', '/projects', {
      title: m.title,
      topic: m.title,
      language: m.lang,
      targetDurationSec: 30,
      generatedScript: m.text,
      approvedScript: m.text,
      isApproved: true,
    });
    savedIds[m.lang] = saved.body.project.id;
  }
  console.log('4-6. Manual BN/HI/BHO Saved Project IDs:', savedIds);

  // 7. Bengali TTS availability check
  console.log('7. Bengali TTS Check:', {
    piperAvailable: enCap.body.piper?.available,
    bnVoices: enCap.body.voicesByLanguage?.bn?.voices?.length || 0,
  });

  // 8. Edit and reopen saved project
  await invokeRouter(narrationRouter, 'PATCH', `/projects/${savedIds.bho}`, {
    approvedScript: 'आज हमनी के मन बहुते खुस बा, काहे कि गाँव के मेला में सभे जुटल बा।',
  });
  const reopened = await invokeRouter(narrationRouter, 'GET', `/projects/${savedIds.bho}`);
  console.log('8. Edited & Reopened BHO Project:', {
    id: reopened.body.project.id,
    language: reopened.body.project.language,
    approvedScript: reopened.body.project.approvedScript,
  });

  // 9. Resource recovery after inference completes
  const postPolicy = await getLiveAdaptiveNarrationPolicy('qwen2.5:1.5b', {
    coordinator,
    languageCode: 'en',
    languageScriptStatus: 'SCRIPT_GENERATION_AVAILABLE',
  });
  console.log('9. Post-Inference Resource Recovery:', {
    coordinatorState: coordinator.getSnapshot().coordinatorState,
    admissionState: postPolicy.admissionState,
  });

  // 10. Manual correction saved as Learning Provenance evidence
  const corr = await invokeRouter(learningRouter, 'POST', '/corrections', {
    language: 'bho',
    dialect: 'standard',
    originalText: 'आज हम बहुत खुश है',
    correctedText: 'आज हमनी के मन बहुते खुस बा',
    supportingEvidence: 'Manual native speaker correction during Sprint 3 acceptance',
    approveImmediately: true,
  });
  console.log('10. Learning Evidence from Manual Correction:', {
    status: corr.status,
    eventId: corr.body.event?.eventId,
    languageProfileVersion: corr.body.event?.languageProfileVersion,
    verificationStatus: corr.body.event?.verificationStatus,
  });

  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
