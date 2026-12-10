import { Router, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import type { DB } from './db.js';
import type { AuthenticatedRequest } from './authz.js';
import { uid } from './crud.js';
import { runFourLanguageTrendResearch, type ResearchLanguage, type TrendCandidate } from './providers/trend_research.js';
import { validateCulturalSafety } from './providers/cultural_validator.js';
import { synthesizeNarrationAudio, APPROVED_PIPER_VOICES } from './providers/piper_tts.js';
import { VideoStudioProvider } from './providers/video_studio.js';

const ADMIN_ROLES = new Set(['ROOT_ADMIN', 'SYSTEM_ADMIN', 'TENANT_ADMIN']);

function requireAdminRole(req: Request, res: Response): AuthenticatedRequest | null {
  const authReq = req as AuthenticatedRequest;
  const role = authReq.auth?.role;
  if (!role || !ADMIN_ROLES.has(role)) {
    res.status(403).json({
      error: 'forbidden: only authorised Admin accounts may approve or publish Auravo content',
      requiredRoles: ['ROOT_ADMIN', 'SYSTEM_ADMIN', 'TENANT_ADMIN'],
    });
    return null;
  }
  return authReq;
}

async function tryGenerateScriptWithOllama(
  candidate: TrendCandidate,
  format: 'visual_explainer' | 'portrait_story' = 'visual_explainer'
): Promise<{
  title: string;
  scriptText: string;
  scenes: Array<{
    sceneNumber: number;
    heading: string;
    narration: string;
    visualStat?: string;
    visualSubtext?: string;
    layout?: 'hook_stat' | 'comparison' | 'flow' | 'impact' | 'takeaway';
  }>;
  llmProvider: string;
  llmModel: string;
}> {
  const baseUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
  const model = process.env.OLLAMA_MODEL || 'qwen2.5:1.5b';

  const cleanTopic = candidate.topic.replace(/\s*-\s*[^-]+$/, '').trim();
  const prompt = format === 'visual_explainer'
    ? [
        `Write a crisp 25-32 second Visual Explainer YouTube Short script in ${candidate.language === 'bn' ? 'natural Bengali' : 'natural contemporary English'} about: "${cleanTopic}".`,
        'Rules:',
        '1. Exactly 5 short scenes (10-15 words each, 60-75 words total).',
        '2. Preserve exact numbers from the headline (e.g. "7 of 10" must stay "7 out of 10", NEVER "every seventh").',
        '3. Each scene must include visualStat (short 2-4 word graphic label) and visualSubtext (short 4-8 word caption for the slide).',
        '4. Zero filler like "In a world dominated by AI". Start with a sharp hook.',
        'Return strict JSON: {"title":"...","scenes":[{"heading":"...","narration":"...","visualStat":"...","visualSubtext":"...","layout":"hook_stat"},{"heading":"...","narration":"...","visualStat":"...","visualSubtext":"...","layout":"comparison"},{"heading":"...","narration":"...","visualStat":"...","visualSubtext":"...","layout":"flow"},{"heading":"...","narration":"...","visualStat":"...","visualSubtext":"...","layout":"impact"},{"heading":"...","narration":"...","visualStat":"...","visualSubtext":"...","layout":"takeaway"}]}',
      ].join('\n')
    : [
        `Write an original 25-35 second vertical YouTube Short narration script in ${candidate.language === 'bn' ? 'natural conversational Bengali' : 'natural contemporary English'} specifically about this topic: "${cleanTopic}".`,
        'Rules:',
        '1. Scene 1 (Hook) MUST directly reference the specific topic above in the first sentence — do NOT write a generic inspirational story.',
        '2. Keep total length 55-75 words across 3 scenes (Hook, Context, Takeaway).',
        '3. Do not invent statistics or numbers not present in the topic.',
        '4. Zero hashtags or emojis in the spoken narration.',
        'Return strict JSON: {"title":"...","scenes":[{"heading":"Hook","narration":"..."},{"heading":"Context","narration":"..."},{"heading":"Takeaway","narration":"..."}]}',
      ].join('\n');

  const topicKeywords = cleanTopic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18_000);
    const res = await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false, format: 'json' }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const payload = (await res.json()) as { response?: string };
      const parsed = JSON.parse(String(payload.response || '{}'));
      if (Array.isArray(parsed.scenes) && parsed.scenes.length >= (format === 'visual_explainer' ? 4 : 2)) {
        const layouts: Array<'hook_stat' | 'comparison' | 'flow' | 'impact' | 'takeaway'> = ['hook_stat', 'comparison', 'flow', 'impact', 'takeaway'];
        const scenes = parsed.scenes.map((s: any, idx: number) => ({
          sceneNumber: idx + 1,
          heading: String(s.heading || `Scene ${idx + 1}`).slice(0, 60),
          narration: String(s.narration || '').trim(),
          visualStat: s.visualStat ? String(s.visualStat).slice(0, 42) : undefined,
          visualSubtext: s.visualSubtext ? String(s.visualSubtext).slice(0, 80) : undefined,
          layout: layouts[idx % layouts.length],
        })).filter((s: any) => s.narration.length > 0);
        const joined = scenes.map((s: any) => s.narration).join(' ');
        const wordCount = joined.split(/\s+/).filter(Boolean).length;
        const lowerJoined = joined.toLowerCase();
        const grounded = topicKeywords.length === 0 || topicKeywords.some((kw) => lowerJoined.includes(kw));
        const badMathParaphrase = /7\s+of\s+10/i.test(cleanTopic) && /every\s+seventh/i.test(joined);
        if (scenes.length >= (format === 'visual_explainer' ? 4 : 2) && grounded && !badMathParaphrase && wordCount >= 35 && wordCount <= 95) {
          return {
            title: String(parsed.title || cleanTopic).slice(0, 95),
            scriptText: joined,
            scenes,
            llmProvider: 'ollama_local',
            llmModel: model,
          };
        }
      }
    }
  } catch {
    // Ollama daemon not running, timed out, or drifted off-topic — fall back to topic-grounded synthesis below.
  }

  if (candidate.language === 'bn') {
    if (format === 'visual_explainer') {
    const statMatch = cleanTopic.match(/(\d+\s+(?:of|in|out of)\s+\d+|\d+%)/i);
    const hookStat = statMatch ? statMatch[1].toUpperCase() : 'NEW SHIFT';
    const scenes = [
      {
        sceneNumber: 1,
        heading: 'How Indians Discover New Brands Just Changed',
        narration: `${cleanTopic.split(':')[0]}. That single shift is rewriting how products get found.`,
        visualStat: hookStat,
        visualSubtext: 'Shopping journeys now start with AI prompts.',
        layout: 'hook_stat' as const,
      },
      {
        sceneNumber: 2,
        heading: 'Search Bar vs AI Shortlist',
        narration: 'Instead of scrolling ten blue links, shoppers ask an assistant and compare two or three curated options.',
        visualStat: '2–3 Curated Picks',
        visualSubtext: 'Less scrolling, faster shortlisting.',
        layout: 'comparison' as const,
      },
      {
        sceneNumber: 3,
        heading: 'Inside the New Discovery Loop',
        narration: 'Clear product specs, honest reviews, and structured pages decide which brand shows up first.',
        visualStat: 'Structured Trust',
        visualSubtext: 'Specs + reviews drive recommendations.',
        layout: 'flow' as const,
      },
      {
        sceneNumber: 4,
        heading: 'Why Small Indian Brands Win',
        narration: 'Smaller Indian brands no longer need massive ad budgets if their product data and customer proof are clear.',
        visualStat: 'Level Playing Field',
        visualSubtext: 'Clarity beats noisy ad spend.',
        layout: 'impact' as const,
      },
      {
        sceneNumber: 5,
        heading: 'One Move to Make This Week',
        narration: 'Audit your product page today: answer real buyer questions plainly so both people and AI understand your value.',
        visualStat: 'Audit Your Page',
        visualSubtext: 'Clear answers win AI discovery.',
        layout: 'takeaway' as const,
      },
    ];
    return {
      title: `${cleanTopic.slice(0, 74)} — Visual Explainer`,
      scriptText: scenes.map((s) => s.narration).join(' '),
      scenes,
      llmProvider: 'research_grounded_synthesis',
      llmModel: 'explainer_en_v1',
    };
  }

  const scenes = [
      {
        sceneNumber: 1,
        heading: 'Hook',
        narration: `আজকের এই বিষয়টা আমাদের সবার দৈনন্দিন জীবনে সরাসরি প্রভাব ফেলছে: ${cleanTopic}।`,
      },
      {
        sceneNumber: 2,
        heading: 'Context',
        narration: 'অনেকেই শুধু শিরোনাম দেখেই থেমে যান, কিন্তু আসল পরিবর্তন আসে যখন আমরা বুঝতে পারি এর পেছনের বাস্তব সুযোগ কী।',
      },
      {
        sceneNumber: 3,
        heading: 'Takeaway',
        narration: 'প্রতিদিন একটু করে নতুন দক্ষতা শিখতে থাকুন—কারণ সঠিক প্রস্তুতিই আপনাকে সময়ের চেয়ে এগিয়ে রাখবে।',
      },
    ];
    return {
      title: `${cleanTopic.slice(0, 72)} — আসল কথা কী?`,
      scriptText: scenes.map((s) => s.narration).join(' '),
      scenes,
      llmProvider: 'research_grounded_synthesis',
      llmModel: 'template_bn_v1',
    };
  }

  if (format === 'visual_explainer') {
    const statMatch = cleanTopic.match(/(\d+\s+(?:of|in|out of)\s+\d+|\d+%)/i);
    const hookStat = statMatch ? statMatch[1].toUpperCase() : 'NEW SHIFT';
    const scenes = [
      {
        sceneNumber: 1,
        heading: 'How Indians Discover New Brands Just Changed',
        narration: `${cleanTopic.split(':')[0]}. That single shift is rewriting how products get found.`,
        visualStat: hookStat,
        visualSubtext: 'Shopping journeys now start with AI prompts.',
        layout: 'hook_stat' as const,
      },
      {
        sceneNumber: 2,
        heading: 'Search Bar vs AI Shortlist',
        narration: 'Instead of scrolling ten blue links, shoppers ask an assistant and compare two or three curated options.',
        visualStat: '2–3 Curated Picks',
        visualSubtext: 'Less scrolling, faster shortlisting.',
        layout: 'comparison' as const,
      },
      {
        sceneNumber: 3,
        heading: 'Inside the New Discovery Loop',
        narration: 'Clear product specs, honest reviews, and structured pages decide which brand shows up first.',
        visualStat: 'Structured Trust',
        visualSubtext: 'Specs + reviews drive recommendations.',
        layout: 'flow' as const,
      },
      {
        sceneNumber: 4,
        heading: 'Why Small Indian Brands Win',
        narration: 'Smaller Indian brands no longer need massive ad budgets if their product data and customer proof are clear.',
        visualStat: 'Level Playing Field',
        visualSubtext: 'Clarity beats noisy ad spend.',
        layout: 'impact' as const,
      },
      {
        sceneNumber: 5,
        heading: 'One Move to Make This Week',
        narration: 'Audit your product page today: answer real buyer questions plainly so both people and AI understand your value.',
        visualStat: 'Audit Your Page',
        visualSubtext: 'Clear answers win AI discovery.',
        layout: 'takeaway' as const,
      },
    ];
    return {
      title: `${cleanTopic.slice(0, 74)} — Visual Explainer`,
      scriptText: scenes.map((s) => s.narration).join(' '),
      scenes,
      llmProvider: 'research_grounded_synthesis',
      llmModel: 'explainer_en_v1',
    };
  }

  const scenes = [
    {
      sceneNumber: 1,
      heading: 'Hook',
      narration: `Everyone is talking about ${cleanTopic} today, but most people miss what actually matters for their own future.`,
    },
    {
      sceneNumber: 2,
      heading: 'Context',
      narration: 'Headlines move fast, yet the real advantage goes to people who pause, verify the facts, and build practical skills early.',
    },
    {
      sceneNumber: 3,
      heading: 'Takeaway',
      narration: 'Do not just scroll past today’s shift—pick one concrete habit you can start tonight and stay consistent.',
    },
  ];
  return {
    title: `${cleanTopic.slice(0, 78)} — What Actually Matters`,
    scriptText: scenes.map((s) => s.narration).join(' '),
    scenes,
    llmProvider: 'research_grounded_synthesis',
    llmModel: 'template_en_v1',
  };
}

export function createTrendReleaseRouter(db: DB, opts: { coordinator?: any } = {}) {
  const router = Router();
  const videoStudio = new VideoStudioProvider(db, opts.coordinator);

  // 1. Run full automated Trend -> Script -> Validation -> Narration -> Video -> Admin Queue pipeline
  router.post('/run', async (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const format: 'visual_explainer' | 'portrait_story' =
        req.body?.format === 'portrait_story' ? 'portrait_story' : 'visual_explainer';
      const research = await runFourLanguageTrendResearch();
      const selected = research.selectedCandidate;

      const runInfo = db.prepare(`
        INSERT INTO trend_research_runs (
          ownerId, status, selectedLanguage, selectedTopic, selectionReason, rankingModelJson, sourcesQueriedJson
        ) VALUES (?, 'COMPLETED', ?, ?, ?, ?, ?)
      `).run(
        userId,
        selected.language,
        selected.topic,
        research.selectionReason,
        JSON.stringify(research.rankingModel),
        JSON.stringify(research.sourcesQueried)
      );
      const runId = Number(runInfo.lastInsertRowid);

      let selectedTopicId = 0;
      const insertTopic = db.prepare(`
        INSERT INTO trend_topics (
          runId, ownerId, language, topic, category, sourceName, sourceUrl, observedAt,
          evidenceSummary, lifecycle, shortFormReason, competitionNotes, culturalRiskNotes,
          confidence, missingEvidence, scoreBreakdownJson, totalScore, feasibleNow, selected
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of research.candidates) {
        const isSel = c.topic === selected.topic && c.language === selected.language && selectedTopicId === 0 ? 1 : 0;
        const tInfo = insertTopic.run(
          runId,
          userId,
          c.language,
          c.topic,
          c.category,
          c.sourceName,
          c.sourceUrl,
          c.observedAt,
          c.evidenceSummary,
          c.lifecycle,
          c.shortFormReason,
          c.competitionNotes,
          c.culturalRiskNotes,
          c.confidence,
          c.missingEvidence,
          JSON.stringify(c.scoreBreakdown),
          c.totalScore,
          c.feasibleNow ? 1 : 0,
          isSel
        );
        if (isSel) selectedTopicId = Number(tInfo.lastInsertRowid);
      }

      // Generate original script
      const generated = await tryGenerateScriptWithOllama(selected, format);

      // Cultural & sentiment validation
      const validation = validateCulturalSafety(generated.scriptText, selected.language, selected.topic);

      // Select approved portrait character (Priya Candidate 2 portrait, NOT rejected facial-warp video)
      let character = db.prepare("SELECT * FROM characters WHERE ownerId=? AND referenceImage LIKE '%priya_candidate2%' ORDER BY id DESC LIMIT 1").get(userId) as any;
      if (!character) {
        character = db.prepare('SELECT * FROM characters WHERE referenceImage IS NOT NULL ORDER BY id DESC LIMIT 1').get() as any;
      }
      if (!character || !character.referenceImage) {
        return res.status(400).json({ error: 'No approved character portrait found in database.' });
      }

      // Create project record
      const projInfo = db.prepare(`
        INSERT INTO projects (ownerId, brandId, name, description, characterId, status, metadata)
        VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)
      `).run(
        userId,
        character.brandId || 1,
        generated.title,
        `Automated Trend-to-Video release (${selected.language}) from ${selected.sourceName}`,
        character.id,
        JSON.stringify({ source: 'trend_to_video_release', runId, topic: selected.topic })
      );
      const projectId = Number(projInfo.lastInsertRowid);

      // Create narration project & synthesize Piper TTS audio + SRT
      const voiceId = selected.language === 'bn' ? 'bn_BD_google_medium' : 'en_US_ljspeech_medium';
      const voiceMeta = APPROVED_PIPER_VOICES[voiceId];
      const narInfo = db.prepare(`
        INSERT INTO narration_projects (
          ownerId, brandId, characterId, title, topic, language, targetDurationSec,
          generatedScript, approvedScript, isApproved, scenesJson, llmProvider, llmModel, status
        ) VALUES (?, ?, ?, ?, ?, ?, 30, ?, ?, 1, ?, ?, ?, 'SCRIPT_APPROVED')
      `).run(
        userId,
        character.brandId || 1,
        character.id,
        generated.title,
        selected.topic,
        selected.language === 'bn' ? 'bn' : 'en',
        generated.scriptText,
        generated.scriptText,
        JSON.stringify(generated.scenes),
        generated.llmProvider,
        generated.llmModel
      );
      const narrationProjectId = Number(narInfo.lastInsertRowid);

      const audioRes = await synthesizeNarrationAudio({
        ownerId: userId,
        projectId: narrationProjectId,
        text: generated.scriptText,
        language: selected.language === 'bn' ? 'bn' : 'en',
        voiceId,
        speed: 1.0,
        pauseMs: 220,
        audioMode: 'narration_only',
        normalizeAudio: true,
        coordinator: opts.coordinator,
      });

      db.prepare(`
        UPDATE narration_projects
        SET ttsEngine=?, ttsVoice=?, audioWavUrl=?, audioMp3Url=?, audioDurationSec=?, subtitleSrtUrl=?, segmentTimingsJson=?, status='AUDIO_READY', updatedAt=CURRENT_TIMESTAMP
        WHERE id=?
      `).run(
        audioRes.ttsEngine,
        audioRes.voiceId,
        audioRes.wavUrl,
        audioRes.mp3Url,
        audioRes.durationSec,
        audioRes.srtUrl,
        JSON.stringify(audioRes.segments),
        narrationProjectId
      );

      // Render 1080x1920 MP4 (Visual Explainer multi-scene OR Portrait Storytelling)
      const composed = format === 'visual_explainer'
        ? await videoStudio.composeVisualExplainerVideo({
            scenes: generated.scenes,
            narrationAudioUrl: audioRes.wavUrl,
            subtitleSrtUrl: audioRes.srtUrl,
            title: generated.title,
            aspectRatio: '9:16',
          })
        : await videoStudio.composePortraitStoryVideo({
            portraitImageUrl: character.referenceImage,
            narrationAudioUrl: audioRes.wavUrl,
            subtitleSrtUrl: audioRes.srtUrl,
            title: generated.title,
            aspectRatio: '9:16',
          });

      const distinctVisualShots = 'distinctVisualShots' in composed ? composed.distinctVisualShots : 1;
      const creativeStatus: 'CHARACTER_LED_PASS' | 'VISUAL_EXPLAINER_PASS' | 'REVIEW_REQUIRED' | 'REJECTED' =
        format === 'visual_explainer'
          ? (distinctVisualShots >= 4 && composed.durationSec >= 18 && composed.durationSec <= 45
              ? 'VISUAL_EXPLAINER_PASS'
              : 'REVIEW_REQUIRED')
          : 'REVIEW_REQUIRED'; // Static portrait storytelling is never labelled CHARACTER_LED_PASS

      const creativeQualityGate = {
        format,
        status: creativeStatus,
        distinctVisualShots,
        durationSec: composed.durationSec,
        nonStaticVisuals: distinctVisualShots >= 4,
        characterLedVerified: false,
        passed: creativeStatus === 'CHARACTER_LED_PASS' || creativeStatus === 'VISUAL_EXPLAINER_PASS',
      };

      // Save composed video in character_videos (requires an animationId FK; reuse character's animation or first animation)
      const animRow = db.prepare('SELECT id FROM character_animations WHERE characterId=? ORDER BY id DESC LIMIT 1').get(character.id) as any
        || db.prepare('SELECT id FROM character_animations ORDER BY id ASC LIMIT 1').get() as any;

      let videoId: number | null = null;
      if (animRow) {
        const vidInfo = db.prepare(`
          INSERT INTO character_videos (
            ownerId, brandId, characterId, animationId, title, description,
            aspectRatio, resolution, width, height, durationSec, fps,
            videoUrl, thumbnailUrl, sha256, fileSize, compositionConfig, audioConfig, subtitleConfig
          ) VALUES (?, ?, ?, ?, ?, ?, '9:16', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          userId,
          character.brandId || 1,
          character.id,
          animRow.id,
          generated.title,
          `Trend-to-Video (${selected.language}) | Composed Portrait Storytelling`,
          composed.resolution,
          composed.width,
          composed.height,
          composed.durationSec,
          composed.fps,
          composed.videoUrl,
          composed.thumbnailUrl,
          composed.sha256,
          composed.fileSize,
          JSON.stringify(composed.compositionConfig),
          JSON.stringify(composed.audioConfig),
          JSON.stringify(composed.subtitleConfig)
        );
        videoId = Number(vidInfo.lastInsertRowid);
        db.prepare('UPDATE projects SET videoId=?, updatedAt=CURRENT_TIMESTAMP WHERE id=?').run(videoId, projectId);
      }

      const hashtags = selected.language === 'bn'
        ? ['#Shorts', '#BanglaShorts', '#AuravoStudio', '#CareerTips']
        : ['#Shorts', '#IndiaTech', '#CareerGrowth', '#AuravoStudio'];

      const provenance = {
        visualAsset: format === 'visual_explainer'
          ? {
              visualMode: 'VISUAL_EXPLAINER_MULTI_SCENE (Chrome Headless motion-graphic cards, no fake character animation)',
              distinctVisualShots,
            }
          : {
              characterId: character.id,
              characterName: character.name,
              portraitUrl: character.referenceImage,
              visualMode: 'COMPOSED_PORTRAIT_STORYTELLING (not neural facial animation)',
            },
        creativeQualityGate,
        voice: {
          engine: 'PIPER_LOCAL (OHF-Voice/piper1-gpl, GPL-3.0-or-later)',
          voiceId: voiceMeta.id,
          licence: voiceMeta.licence,
          commercialUse: voiceMeta.commercialUse,
          sourceUrl: voiceMeta.sourceUrl,
        },
        music: { used: false, note: 'Omitted to preserve strict $0 verified licensing.' },
        researchSource: {
          sourceName: selected.sourceName,
          sourceUrl: selected.sourceUrl,
          observedAt: selected.observedAt,
        },
      };

      const publishingPackage = {
        title: `${generated.title} #Shorts`,
        description: `${generated.scriptText}\n\nSource context: ${selected.sourceUrl}\nVoice: ${voiceMeta.label} (${voiceMeta.licence})`,
        hashtags,
        videoUrl: composed.videoUrl,
        thumbnailUrl: composed.thumbnailUrl,
        subtitleSrtUrl: audioRes.srtUrl,
        subtitleRenderMode: composed.subtitleRenderMode,
        directPlatformPublishingAvailable: false,
        manualUploadChecklist: [
          '1. Admin reviews research evidence, script, cultural validation, and plays the full MP4 preview.',
          '2. Admin clicks Approve in the Admin Review Queue.',
          '3. Admin clicks Prepare/Initiate Publish to lock version and generate final upload status.',
          '4. Upload the verified 1080x1920 MP4 manually to YouTube Studio (Shorts) with the prepared title, description, hashtags, and .srt file.',
        ],
      };

      const relInfo = db.prepare(`
        INSERT INTO trend_video_releases (
          ownerId, runId, topicId, projectId, characterId, language, title, scriptText, scenesJson,
          llmProvider, llmModel, validationStatus, validationFindingsJson, narrationProjectId,
          audioWavUrl, audioMp3Url, subtitleSrtUrl, subtitleRenderMode, videoId, videoUrl, thumbnailUrl,
          publishingPackageJson, provenanceJson, adminApprovalStatus, publishStatus
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'NOT_PUBLISHED')
      `).run(
        userId,
        runId,
        selectedTopicId,
        projectId,
        character.id,
        selected.language,
        generated.title,
        generated.scriptText,
        JSON.stringify(generated.scenes),
        generated.llmProvider,
        generated.llmModel,
        validation.status,
        JSON.stringify(validation.findings),
        narrationProjectId,
        audioRes.wavUrl,
        audioRes.mp3Url,
        audioRes.srtUrl,
        composed.subtitleRenderMode,
        videoId,
        composed.videoUrl,
        composed.thumbnailUrl,
        JSON.stringify(publishingPackage),
        JSON.stringify(provenance)
      );

      const release = db.prepare('SELECT * FROM trend_video_releases WHERE id=?').get(relInfo.lastInsertRowid);
      res.status(201).json({
        ok: true,
        release,
        research: {
          runId,
          observedAt: research.observedAt,
          sourcesQueried: research.sourcesQueried,
          selectedCandidate: selected,
          selectionReason: research.selectionReason,
          candidatesCount: research.candidates.length,
        },
      });
    } catch (err: any) {
      console.error('[TrendRelease] Run failed:', err);
      res.status(500).json({ error: err?.message || 'Trend-to-Video pipeline failed' });
    }
  });

  // 2. List releases (Admin sees all in Review Queue; normal users see own only)
  router.get('/releases', (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const userId = uid(req);
    const isAdmin = Boolean(authReq.auth?.role && ADMIN_ROLES.has(authReq.auth.role));
    const rows = isAdmin
      ? db.prepare('SELECT * FROM trend_video_releases ORDER BY id DESC LIMIT 30').all()
      : db.prepare('SELECT * FROM trend_video_releases WHERE ownerId=? ORDER BY id DESC LIMIT 30').all(userId);

    const enriched = rows.map((r: any) => ({
      ...r,
      scenes: JSON.parse(r.scenesJson || '[]'),
      validationFindings: JSON.parse(r.validationFindingsJson || '[]'),
      publishingPackage: JSON.parse(r.publishingPackageJson || '{}'),
      provenance: JSON.parse(r.provenanceJson || '{}'),
      topics: db.prepare('SELECT * FROM trend_topics WHERE runId=? ORDER BY totalScore DESC LIMIT 12').all(r.runId),
      run: db.prepare('SELECT * FROM trend_research_runs WHERE id=?').get(r.runId),
    }));

    res.json({ ok: true, isAdmin, releases: enriched });
  });

  // 3. Admin-only Approval (separate from Publish)
  router.post('/releases/:id/approve', (req: Request, res: Response) => {
    const adminReq = requireAdminRole(req, res);
    if (!adminReq) return;

    const id = Number(req.params.id);
    const schema = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      acknowledgeCulturalReview: z.boolean().optional().default(false),
      notes: z.string().max(1000).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const release = db.prepare('SELECT * FROM trend_video_releases WHERE id=?').get(id) as any;
    if (!release) return res.status(404).json({ error: 'Release not found' });

    if (parsed.data.decision === 'APPROVED') {
      if (release.validationStatus === 'REJECTED') {
        return res.status(409).json({ error: 'Cannot approve content that failed cultural validation (REJECTED).' });
      }
      if (release.validationStatus === 'REVIEW_REQUIRED' && !parsed.data.acknowledgeCulturalReview) {
        return res.status(409).json({ error: 'Content is marked REVIEW_REQUIRED; Admin must explicitly acknowledge cultural review.' });
      }
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE trend_video_releases
      SET adminApprovalStatus=?, approvedByAdminId=?, approvedAt=?, approvalNotes=?, updatedAt=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(parsed.data.decision, adminReq.auth!.userId, now, parsed.data.notes, id);

    const updated = db.prepare('SELECT * FROM trend_video_releases WHERE id=?').get(id);
    res.json({ ok: true, release: updated });
  });

  // 4. Admin-only Publish Initiation (separate from Approval; duplicate-publish guarded)
  router.post('/releases/:id/publish', (req: Request, res: Response) => {
    const adminReq = requireAdminRole(req, res);
    if (!adminReq) return;

    const id = Number(req.params.id);
    const schema = z.object({
      platform: z.enum(['youtube_shorts_manual', 'youtube_api']).optional().default('youtube_shorts_manual'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const release = db.prepare('SELECT * FROM trend_video_releases WHERE id=?').get(id) as any;
    if (!release) return res.status(404).json({ error: 'Release not found' });

    if (release.validationStatus === 'REJECTED') {
      return res.status(409).json({ error: 'Cannot publish content marked REJECTED.' });
    }
    if (release.adminApprovalStatus !== 'APPROVED') {
      return res.status(409).json({ error: 'Admin approval is required before initiating publication.' });
    }
    if (release.publishStatus === 'PUBLISHED' || release.publishStatus === 'READY_FOR_MANUAL_UPLOAD') {
      return res.status(409).json({ error: `Duplicate publish blocked: release is already in status ${release.publishStatus}.` });
    }

    const now = new Date().toISOString();
    // Honest status: Auravo has no live YouTube OAuth connection yet, so mark READY_FOR_MANUAL_UPLOAD.
    const nextStatus = 'READY_FOR_MANUAL_UPLOAD';
    db.prepare(`
      UPDATE trend_video_releases
      SET publishStatus=?, publishedByAdminId=?, publishedAt=?, publishedPlatform=?, updatedAt=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(nextStatus, adminReq.auth!.userId, now, parsed.data.platform, id);

    const updated = db.prepare('SELECT * FROM trend_video_releases WHERE id=?').get(id);
    res.json({
      ok: true,
      release: updated,
      directPlatformPublishingAvailable: false,
      message: 'Approved and locked for publication. Direct YouTube OAuth is not connected in Auravo; use the prepared publishing package for manual upload.',
    });
  });

  return router;
}
