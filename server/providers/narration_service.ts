import http from 'node:http';
import type { DB } from '../db.js';
import type { ResourceCoordinator } from '../coordinator/coordinator.js';
import type { Reservation } from '../coordinator/types.js';
import { tokenizeUnicodeQuery, type RAGEngine } from './rag_engine.js';
import { getLanguageEntry } from './language_registry.js';
import { LearningProvenanceService, type ActiveProfileRule } from './learning_provenance.js';
import {
  getLiveAdaptiveNarrationPolicy,
  type NarrationExecutionMode,
} from './adaptive_narration_coordinator.js';
import {
  evaluateLanguageQuality,
  type LanguageQualityEvaluation,
} from './narration_quality.js';

export type NarrationScriptAction =
  | 'generate'
  | 'transform'
  | 'rewrite_section'
  | 'shorten'
  | 'expand'
  | 'change_tone';

export interface RagSourceRef {
  sourceType: 'RAG_KNOWLEDGE' | 'CHARACTER' | 'BRAND' | 'NARRATION_PROJECT' | 'USER_REFERENCE';
  sourceId: string;
  title: string;
  score: number;
  excerpt: string;
  relevance?: 'RELEVANT' | 'LOW_RELEVANCE';
  reason?: string;
}

export interface NarrationSceneItem {
  index: number;
  title: string;
  narration: string;
  estimatedDurationSec: number;
}

export interface NarrationGenerationInput {
  ownerId: number;
  action: NarrationScriptAction;
  topic: string;
  sourceText?: string;
  selectedSection?: string;
  referenceText?: string;
  language?: string;
  targetDurationSec?: number;
  format?: string;
  audience?: string;
  tone?: string;
  callToAction?: string;
  brandId?: number | null;
  characterId?: number | null;
}

export type GenerationStatus =
  | 'LLM_SUCCESS'
  | 'FALLBACK_SUCCESS'
  | 'REJECTED'
  | 'TRUNCATED'
  | 'PROVIDER_UNAVAILABLE';

export interface ScriptValidationResult {
  passed: boolean;
  contentAcceptable: boolean;
  rejected?: boolean;
  truncated?: boolean;
  warnings: string[];
  retries: number;
  targetWordRange: [number, number];
  contentFormatting: { passed: boolean; warnings: string[] };
  language: { passed: boolean; warnings: string[] };
  ragRelevance?: { status: 'RELEVANT' | 'LOW_RELEVANCE' | 'NO_RELEVANT_CONTEXT'; passed: boolean; excludedCount: number };
  duration: {
    passed: boolean;
    status: 'WITHIN_TARGET' | 'SLIGHTLY_SHORT' | 'SLIGHTLY_LONG' | 'TOO_SHORT' | 'TOO_LONG';
    targetWordRange: [number, number];
    actualWordCount: number;
    requestedDurationSec: number;
    estimatedDurationSec: number;
    warning?: string;
  };
}

export interface NarrationGenerationOutput {
  title: string;
  script: string;
  scenes: NarrationSceneItem[];
  language: string;
  targetDurationSec: number;
  targetWordRange: [number, number];
  estimatedDurationSec: number;
  wordCount: number;
  isLlmGenerated: boolean;
  fallbackUsed: boolean;
  generationStatus: GenerationStatus;
  llmProvider: 'OLLAMA_LOCAL' | 'DETERMINISTIC_FALLBACK';
  llmModel: string;
  promptTokens?: number;
  outputTokens?: number;
  doneReason?: string;
  tokenBudgetUsed?: number;
  fallbackReason?: string;
  rejectionReason?: string;
  ragStatus: 'RETRIEVED' | 'NO_RELEVANT_CONTEXT';
  ragRelevance: 'RELEVANT' | 'LOW_RELEVANCE' | 'NO_RELEVANT_CONTEXT';
  ragSources: RagSourceRef[];
  excludedRagSources: RagSourceRef[];
  validation: ScriptValidationResult;
  elapsedMs: number;
  traceId?: string;
  languageProfileVersion?: string;
  appliedRuleIds?: string[];
  executionMode?: NarrationExecutionMode;
  resourceSnapshot?: { totalRamMB: number; availableRamMB: number | null; freeDiskMB: number | null };
  qualityEvaluation?: LanguageQualityEvaluation;
}

export interface NarrationProjectRecord {
  id: number;
  ownerId: number;
  brandId: number | null;
  characterId: number | null;
  title: string;
  topic: string;
  sourceText: string | null;
  referenceText: string | null;
  language: string;
  targetDurationSec: number;
  format: string;
  audience: string | null;
  tone: string | null;
  callToAction: string | null;
  generatedScript: string | null;
  approvedScript: string | null;
  isApproved: boolean;
  scenes: NarrationSceneItem[];
  llmProvider: string | null;
  llmModel: string | null;
  llmMetadata: Record<string, any>;
  ragSources: RagSourceRef[];
  ttsEngine: string | null;
  ttsVoice: string | null;
  ttsSpeed: number;
  audioMode: 'narration_only' | 'narration_and_music' | 'music_only';
  audioWavUrl: string | null;
  audioMp3Url: string | null;
  audioDurationSec: number | null;
  subtitleSrtUrl: string | null;
  segmentTimings: any[];
  musicTrackPath: string | null;
  musicVolume: number;
  status: 'DRAFT' | 'SCRIPT_APPROVED' | 'AUDIO_READY' | 'FAILED';
  createdAt: string;
  updatedAt: string;
}

const MAX_RAG_CONTEXT_CHARS = 3200;

function postOllamaChatLoopback(
  payload: Record<string, unknown>,
  timeoutMs = 60_000
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const json = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 11434,
        path: '/api/chat',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(json),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          try {
            resolve({ status: res.statusCode || 500, body: JSON.parse(raw) });
          } catch {
            resolve({ status: res.statusCode || 500, body: raw });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Ollama /api/chat timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(json);
    req.end();
  });
}

/**
 * Returns estimated speaking rate (WPM) for pre-synthesis duration estimation.
 * Note: Bengali (128 WPM) is a PROVISIONAL estimate derived from a single 68-word
 * Piper `bn_BD_google_medium` sample lasting 31.75 seconds (~128.5 WPM). It is not
 * a universal Bengali speaking rate; actual FFprobe audio duration after synthesis
 * remains authoritative.
 */
export function getSpeakingWpm(language = 'en'): number {
  if (language === 'en') return 135;
  if (language === 'bn') return 128; // Provisional: 68-word Piper bn_BD_google_medium sample = 31.75s
  return getLanguageEntry(language)?.speakingWpm ?? 140;
}

export function estimateNarrationDurationSec(script: string, wpm = 140): number {
  const words = (script || '').trim().split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  return Math.max(3, Math.round((words / wpm) * 60));
}

export function computeOutputTokenBudget(
  maxWords: number,
  language = 'en',
  configuredCeiling?: number
): number {
  const envCeil = Number(process.env.AURAVO_OLLAMA_MAX_TOKENS);
  const rawCeiling = configuredCeiling ?? (Number.isFinite(envCeil) && envCeil > 0 ? envCeil : language === 'en' ? 600 : 1050);
  const safeCeiling = Math.min(1200, Math.max(200, rawCeiling)); // 8 GB Office Mac safety cap
  if (language === 'bn' || language === 'hi' || language === 'bho') {
    // Indic Unicode scripts take ~3.5-5.5 BPE tokens/word in qwen2.5
    return Math.min(safeCeiling, Math.max(400, Math.round(maxWords * 5.5)));
  }
  if (language === 'en-bn') {
    return Math.min(safeCeiling, Math.max(280, Math.round(maxWords * 3.5)));
  }
  return Math.min(safeCeiling, Math.max(180, Math.round(maxWords * 1.9)));
}

export function detectTruncatedOrIncompleteScript(script: string, doneReason?: string): boolean {
  if (doneReason === 'length') return true;
  const trimmed = (script || '').trim();
  if (!trimmed) return true;
  // Unclosed straight double quotes
  const straightQuotes = (trimmed.match(/"/g) || []).length;
  if (straightQuotes % 2 === 1) return true;
  // Unclosed smart quotes
  const openSmart = (trimmed.match(/“/g) || []).length;
  const closeSmart = (trimmed.match(/”/g) || []).length;
  if (openSmart > closeSmart) return true;
  // Missing terminal punctuation on final non-empty line
  if (!/[.!?।…"'”’)\]]$/.test(trimmed)) return true;
  return false;
}

export function splitScriptIntoScenes(script: string, targetDurationSec: number): NarrationSceneItem[] {
  const paragraphs = (script || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const blocks =
    paragraphs.length > 1
      ? paragraphs
      : (script || '')
          .split(/(?<=[.!?।])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  if (blocks.length === 0) return [];
  const totalWords = blocks.reduce((sum, b) => sum + b.split(/\s+/).filter(Boolean).length, 0) || 1;

  return blocks.map((text, idx) => {
    const words = text.split(/\s+/).filter(Boolean).length;
    const est = Math.max(3, Math.round((words / totalWords) * Math.max(10, targetDurationSec)));
    return {
      index: idx,
      title: idx === 0 ? 'Hook / Opening' : idx === blocks.length - 1 ? 'Closing / CTA' : `Segment ${idx + 1}`,
      narration: text,
      estimatedDurationSec: est,
    };
  });
}

export function getTargetWordRange(targetDurationSec: number, language = 'en'): [number, number] {
  const minWpm = language === 'en' ? 125 : 105;
  const maxWpm = language === 'en' ? 145 : 130;
  const minWords = Math.max(18, Math.round((targetDurationSec / 60) * minWpm));
  const maxWords = Math.max(minWords + 10, Math.round((targetDurationSec / 60) * maxWpm));
  return [minWords, maxWords];
}

export function validateGeneratedScript(
  script: string,
  opts: {
    targetDurationSec: number;
    language: string;
    topic: string;
    action: NarrationScriptAction;
    doneReason?: string;
  }
): Omit<ScriptValidationResult, 'retries' | 'ragRelevance'> {
  const targetWordRange = getTargetWordRange(opts.targetDurationSec, opts.language);
  const contentWarnings: string[] = [];
  const languageWarnings: string[] = [];
  const trimmed = (script || '').trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const estDurationSec = estimateNarrationDurationSec(trimmed, getSpeakingWpm(opts.language));

  if (!trimmed || wordCount < 12) {
    contentWarnings.push('Generated script is empty or too short.');
  }

  const unclosedQuote =
    ((trimmed.match(/"/g) || []).length % 2 === 1) ||
    ((trimmed.match(/“/g) || []).length > (trimmed.match(/”/g) || []).length);
  const missingTerminalPunct = !/[.!?।…"'”’)\]]$/.test(trimmed);
  const truncated =
    wordCount > 0 &&
    (opts.doneReason === 'length' || unclosedQuote || (opts.language === 'bn' && missingTerminalPunct));
  if (truncated) {
    contentWarnings.push('Script appears truncated (incomplete final sentence, unclosed quote, or token limit reached).');
  }

  const topicLower = (opts.topic || '').toLowerCase();
  const explicitlyRequestedDirections = /\b(fade in|fade out|voiceover|stage direction|camera)\b/i.test(topicLower);
  if (!explicitlyRequestedDirections) {
    const labelPatterns = [
      /\bFADE\s+(IN|OUT)\b/i,
      /\bCUT\s+TO\b/i,
      /\bNarrator\s*\(\s*voice\s*over\s*\)\s*:?/i,
      /^\s*(Narrator|Voiceover|VO)\s*:/im,
      /^\s*Scene\s+\d+\s*:/im,
      /\[(pause|music|sfx|beat|fade|camera|introduction|conclusion)[^\]]*\]/i,
      /^\s*\*\*[^*\n]{1,50}:\*\*\s*$/im,
    ];
    if (labelPatterns.some((re) => re.test(trimmed))) {
      contentWarnings.push('Contains unwanted production directions, headings, or narrator labels.');
    }
  }

  let severeLanguageFailure = false;
  if (opts.language === 'bn') {
    if (!/[\u0980-\u09FF]/.test(trimmed)) {
      languageWarnings.push('Requested Bengali script but output does not contain Bengali text.');
      severeLanguageFailure = true;
    } else {
      // Assamese-specific characters (ৰ U+09F0, ৱ U+09F1) are recorded as a diagnostic warning
      // rather than hard rejection so legitimate Bengali names, quotes, or mixed content are preserved.
      if (/[ৰৱ]/.test(trimmed)) {
        languageWarnings.push('Diagnostic warning: output contains Assamese-specific character(s) (ৰ/ৱ); review to confirm standard Bengali.');
      }
      // Detect substantial English leakage in Bengali-only mode
      const latinTokens = trimmed.match(/[a-zA-Z]{2,}/g) || [];
      if (latinTokens.length >= 4 && latinTokens.length / Math.max(1, wordCount) > 0.12) {
        languageWarnings.push(`Substantial English leakage detected (${latinTokens.length} English words in Bengali-only script).`);
        if (latinTokens.length >= 10 || latinTokens.length / Math.max(1, wordCount) > 0.25) {
          severeLanguageFailure = true;
        }
      }
    }
  } else if (opts.language === 'hi') {
    if (!/[\u0900-\u097F]/.test(trimmed)) {
      languageWarnings.push('Requested Hindi script but output does not contain Devanagari text.');
      severeLanguageFailure = true;
    } else {
      const latinTokens = trimmed.match(/[a-zA-Z]{2,}/g) || [];
      if (latinTokens.length >= 4 && latinTokens.length / Math.max(1, wordCount) > 0.12) {
        languageWarnings.push(`Substantial English leakage detected (${latinTokens.length} English words in Hindi script).`);
        if (latinTokens.length >= 10 || latinTokens.length / Math.max(1, wordCount) > 0.25) {
          severeLanguageFailure = true;
        }
      }
    }
  } else if (opts.language === 'bho') {
    if (!/[\u0900-\u097F]/.test(trimmed)) {
      languageWarnings.push('Requested Bhojpuri script but output does not contain Devanagari text.');
      severeLanguageFailure = true;
    } else {
      const bhojpuriMarkers = /(?:बा|बाटे|बाड़न|हईं|रउआ|हमनी|काहे|लागल|भइल|रहल|ई|उ|खातिर|संगे|बानी)/;
      const pureHindiCopula = /(?:^|\s)(?:है|हैं|था|थी|थे|रहा है|रही है|रहे हैं|लगता है|लगती है|घूमते हैं|लगाते हैं|पढ़ते हैं|देते हैं)(?:\s|[।!?,.]|$)/;
      if (pureHindiCopula.test(trimmed)) {
        languageWarnings.push('Output uses Standard Hindi verb forms (है/हैं/लगता है) instead of natural Bhojpuri (बा/बाटे/हमनी/रउआ).');
        severeLanguageFailure = true;
      } else if (!bhojpuriMarkers.test(trimmed)) {
        languageWarnings.push('Output lacks authentic Bhojpuri grammatical markers (बा/बाटे/हमनी/रउआ/काहे).');
        severeLanguageFailure = true;
      }
    }
  }

  // Detect repeated paragraphs or consecutive duplicate sentences
  const paragraphs = trimmed.split(/\n{2,}/).map((p) => p.trim().toLowerCase()).filter((p) => p.length > 25);
  if (new Set(paragraphs).size < paragraphs.length) {
    contentWarnings.push('Contains repeated paragraphs.');
  } else {
    const sentences = trimmed
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 25);
    for (let i = 1; i < sentences.length; i++) {
      if (sentences[i] === sentences[i - 1]) {
        contentWarnings.push('Contains consecutive repeated sentences.');
        break;
      }
    }
  }

  // Strict duration compliance against targetWordRange (never claim passed when outside target)
  const [minTarget, maxTarget] = targetWordRange;
  const slightlyShortFloor = Math.max(12, Math.round(minTarget * 0.85));
  const slightlyLongCeil = Math.round(maxTarget * 1.15);

  let durationStatus: ScriptValidationResult['duration']['status'] = 'WITHIN_TARGET';
  let durationWarning: string | undefined;

  if (opts.action !== 'shorten' && wordCount < slightlyShortFloor) {
    durationStatus = 'TOO_SHORT';
    durationWarning = `Script is shorter than requested ${opts.targetDurationSec}s target (${wordCount} words vs ${minTarget}-${maxTarget}).`;
  } else if (opts.action !== 'shorten' && wordCount < minTarget) {
    durationStatus = 'SLIGHTLY_SHORT';
    durationWarning = `Script is slightly shorter than requested ${opts.targetDurationSec}s target (${wordCount} words vs ${minTarget}-${maxTarget}).`;
  } else if (wordCount > slightlyLongCeil) {
    durationStatus = 'TOO_LONG';
    durationWarning = `Script is longer than requested ${opts.targetDurationSec}s target (${wordCount} words vs ${minTarget}-${maxTarget}).`;
  } else if (wordCount > maxTarget) {
    durationStatus = 'SLIGHTLY_LONG';
    durationWarning = `Script is slightly longer than requested ${opts.targetDurationSec}s target (${wordCount} words vs ${minTarget}-${maxTarget}).`;
  }

  const durationPassed = durationStatus === 'WITHIN_TARGET';
  const contentAcceptable = contentWarnings.length === 0 && languageWarnings.length === 0;
  const rejected = !trimmed || wordCount < 12 || truncated || severeLanguageFailure;
  const warnings = [...contentWarnings, ...languageWarnings, ...(durationWarning ? [durationWarning] : [])];

  return {
    passed: contentAcceptable && durationPassed,
    contentAcceptable,
    rejected,
    truncated,
    warnings,
    targetWordRange,
    contentFormatting: { passed: contentWarnings.length === 0, warnings: contentWarnings },
    language: { passed: languageWarnings.length === 0, warnings: languageWarnings },
    duration: {
      passed: durationPassed,
      status: durationStatus,
      targetWordRange,
      actualWordCount: wordCount,
      requestedDurationSec: opts.targetDurationSec,
      estimatedDurationSec: estDurationSec,
      warning: durationWarning,
    },
  };
}

export class NarrationService {
  constructor(
    private readonly db: DB,
    private readonly ragEngine: RAGEngine,
    private readonly coordinator?: ResourceCoordinator,
    private readonly options?: { ollamaModel?: string; ollamaCaller?: typeof postOllamaChatLoopback }
  ) {}

  private get modelName(): string {
    return this.options?.ollamaModel || process.env.AURAVO_OLLAMA_MODEL || 'qwen2.5:1.5b';
  }

  /**
   * Tenant-isolated RAG context retrieval across RAGEngine, characters, brands,
   * saved narration projects, and user-provided reference material.
   */
  retrieveContext(input: NarrationGenerationInput): {
    ragStatus: 'RETRIEVED' | 'NO_RELEVANT_CONTEXT';
    ragRelevance: 'RELEVANT' | 'LOW_RELEVANCE' | 'NO_RELEVANT_CONTEXT';
    sources: RagSourceRef[];
    excludedSources: RagSourceRef[];
    characterContext: string;
    brandContext: string;
    contextBlock: string;
  } {
    const sources: RagSourceRef[] = [];
    const excludedSources: RagSourceRef[] = [];
    const seen = new Set<string>();
    let totalChars = 0;
    let characterContext = '';
    let brandContext = '';

    const pushSource = (src: RagSourceRef) => {
      const key = `${src.sourceType}:${src.sourceId}`;
      if (seen.has(key) || !src.excerpt.trim()) return;
      if (totalChars + src.excerpt.length > MAX_RAG_CONTEXT_CHARS) return;
      seen.add(key);
      totalChars += src.excerpt.length;
      sources.push({ ...src, relevance: 'RELEVANT' });
    };

    const pushExcluded = (src: RagSourceRef, reason: string) => {
      const key = `${src.sourceType}:${src.sourceId}`;
      if (seen.has(key)) return;
      seen.add(key);
      excludedSources.push({ ...src, relevance: 'LOW_RELEVANCE', reason });
    };

    // 1. User-supplied reference material
    if (input.referenceText && input.referenceText.trim().length > 0) {
      pushSource({
        sourceType: 'USER_REFERENCE',
        sourceId: 'inline_reference',
        title: 'User Reference Material',
        score: 1.0,
        excerpt: input.referenceText.trim().slice(0, 900),
      });
    }

    // 2. Selected Character context (strictly scoped by ownerId)
    if (input.characterId) {
      const ch = this.db
        .prepare('SELECT id, name, description, personality, appearance, voiceStyle FROM characters WHERE id=? AND ownerId=?')
        .get(input.characterId, input.ownerId) as any;
      if (ch) {
        characterContext = `Name: ${ch.name}. Role/Bio: ${ch.description || ''}. Personality: ${ch.personality || ''}. Speaking/Voice Style: ${ch.voiceStyle || ''}.`;
        pushSource({
          sourceType: 'CHARACTER',
          sourceId: String(ch.id),
          title: `Character: ${ch.name}`,
          score: 0.95,
          excerpt: characterContext,
        });
      }
    }

    // 3. Selected Brand guidelines (strictly scoped by ownerId)
    if (input.brandId) {
      const br = this.db
        .prepare('SELECT id, name, niche, tone, contentRules FROM brands WHERE id=? AND ownerId=?')
        .get(input.brandId, input.ownerId) as any;
      if (br) {
        brandContext = `Brand: ${br.name}. Niche: ${br.niche || ''}. Tone: ${br.tone || ''}. Rules: ${br.contentRules || ''}.`;
        pushSource({
          sourceType: 'BRAND',
          sourceId: String(br.id),
          title: `Brand: ${br.name}`,
          score: 0.9,
          excerpt: brandContext,
        });
      }
    }

    // 4. Tenant-scoped RAGEngine search using primary topic/instruction ONLY (not tone/format boilerplate)
    const primaryQuery = (input.topic || '').trim();
    const ragHits = primaryQuery
      ? this.ragEngine.search(primaryQuery, { userId: input.ownerId, limit: 8, minScore: 1.0 })
      : [];
    for (const hit of ragHits) {
      const src: RagSourceRef = {
        sourceType: 'RAG_KNOWLEDGE',
        sourceId: String(hit.item.id),
        title: hit.item.title,
        score: Number(hit.score.toFixed(2)),
        excerpt: hit.item.content.slice(0, 450),
      };
      // Relevance gate: require >= 4.0 score (e.g., tag+title match = 5.0, or >=2 matched tokens)
      // to prevent single-word incidental matches (e.g. "rhythm" in "circadian rhythm") from polluting unrelated scripts.
      if (hit.score >= 4.0) {
        pushSource(src);
      } else {
        pushExcluded(src, `Low topic relevance (matched: ${hit.matchedTokens.join(', ') || 'weak'})`);
      }
    }

    // 5. Previously approved narration projects owned by this tenant matching topic keywords (Unicode-aware)
    const keywords = tokenizeUnicodeQuery(primaryQuery).slice(0, 6);
    if (keywords.length > 0) {
      const pastProjects = this.db
        .prepare(
          `SELECT id, title, topic, approvedScript FROM narration_projects
           WHERE ownerId = ? AND isApproved = 1 AND approvedScript IS NOT NULL
           ORDER BY updatedAt DESC LIMIT 5`
        )
        .all(input.ownerId) as any[];
      for (const proj of pastProjects) {
        const hayTokens = new Set(tokenizeUnicodeQuery(`${proj.title} ${proj.topic}`));
        const matches = keywords.filter((kw) => hayTokens.has(kw));
        const src: RagSourceRef = {
          sourceType: 'NARRATION_PROJECT',
          sourceId: String(proj.id),
          title: `Saved Narration: ${proj.title}`,
          score: Number((matches.length / keywords.length).toFixed(2)),
          excerpt: String(proj.approvedScript).slice(0, 400),
        };
        if (matches.length >= 2 || (matches.length === 1 && keywords.length <= 2)) {
          pushSource(src);
        } else if (matches.length > 0) {
          pushExcluded(src, 'Single keyword overlap only');
        }
      }
    }

    const ragRelevance: 'RELEVANT' | 'LOW_RELEVANCE' | 'NO_RELEVANT_CONTEXT' =
      sources.length > 0 ? 'RELEVANT' : excludedSources.length > 0 ? 'LOW_RELEVANCE' : 'NO_RELEVANT_CONTEXT';

    if (sources.length === 0) {
      return {
        ragStatus: 'NO_RELEVANT_CONTEXT',
        ragRelevance,
        sources: [],
        excludedSources,
        characterContext,
        brandContext,
        contextBlock: '',
      };
    }

    const supportingSources = sources.filter((s) => s.sourceType !== 'CHARACTER' && s.sourceType !== 'BRAND');
    const contextBlock = supportingSources
      .map((s) => `- ${s.title}: ${s.excerpt}`)
      .join('\n\n');

    return {
      ragStatus: 'RETRIEVED',
      ragRelevance,
      sources,
      excludedSources,
      characterContext,
      brandContext,
      contextBlock,
    };
  }

  async generateOrTransformScript(input: NarrationGenerationInput): Promise<NarrationGenerationOutput> {
    const startedAt = Date.now();
    const targetDurationSec = Math.min(300, Math.max(15, input.targetDurationSec ?? 60));
    const language = input.language || 'en';
    const langEntry = getLanguageEntry(language);
    if (!langEntry || langEntry.scriptStatus === 'NOT_IMPLEMENTED') {
      throw new Error(
        `LANGUAGE_NOT_IMPLEMENTED: ${
          langEntry ? `${langEntry.commonName} (${langEntry.code})` : language
        } — ${langEntry?.unavailableReason || 'Script generation is not implemented for this language yet. No silent language substitution is permitted.'}`,
      );
    }

    const [minWords, maxWords] = getTargetWordRange(targetDurationSec, language);
    const targetWords = Math.round((minWords + maxWords) / 2);
    const isTransform = input.action !== 'generate';
    if (isTransform) {
      const src = (input.selectedSection || input.sourceText || '').trim();
      const srcWords = src.split(/\s+/).filter(Boolean).length;
      if (!src || srcWords < 6) {
        throw new Error('Cannot transform an empty or too-short script. Generate or write a complete script first.');
      }
      if (language === 'bn' && !/[\u0980-\u09FF]/.test(src)) {
        throw new Error('Cannot transform script in Bengali mode because the current text contains no Bengali script.');
      }
      if ((language === 'hi' || language === 'bho') && !/[\u0900-\u097F]/.test(src)) {
        throw new Error(`Cannot transform script in ${langEntry.commonName} mode because the current text contains no Devanagari script.`);
      }
    }

    const rag = this.retrieveContext(input);
    let learningProfileVersion = `${language}-v1.0.0`;
    let appliedRules: ActiveProfileRule[] = [];
    let retrievedEvidenceIds: string[] = [];
    let learningService: LearningProvenanceService | null = null;
    try {
      learningService = new LearningProvenanceService(this.db);
      const evidence = learningService.retrieveApplicableEvidence({
        ownerId: input.ownerId,
        language,
        dialect: 'standard',
        queryText: input.topic,
      });
      learningProfileVersion = evidence.profileVersion;
      appliedRules = evidence.appliedRules;
      retrievedEvidenceIds = appliedRules.map((r) => r.eventId);
    } catch {
      // Table may be absent in isolated legacy unit-test DBs without migration 020
    }

    const langLabel =
      language === 'bn'
        ? 'Standard Bengali (বাংলা ভাষায়, শুধুমাত্র বাংলা লিপিতে — never Assamese ৰ/ৱ or English leakage)'
        : language === 'hi'
        ? 'Standard Hindi (हिन्दी भाषा में, देवनागरी लिपि में — natural spoken Hindi)'
        : language === 'bho'
        ? 'Natural Bhojpuri (भोजपुरी भाषा में, देवनागरी लिपि में — distinct native Bhojpuri grammar using बा/बाटे/हमनी/रउआ/काहे/भइल, NEVER Standard Hindi है/हैं)'
        : language === 'en-bn'
        ? 'Bilingual English + natural Bengali phrases'
        : 'Natural spoken English';

    const actionInstruction = (() => {
      switch (input.action) {
        case 'transform':
          return `Transform the supplied text into a cohesive spoken narration script in ${langLabel} (${minWords}-${maxWords} words):\n"""\n${input.sourceText || ''}\n"""`;
        case 'rewrite_section':
          return `Rewrite this selected section in ${langLabel} to fit the tone and pacing while keeping the rest coherent:\nSelected section:\n"""\n${input.selectedSection || input.sourceText || ''}\n"""`;
        case 'shorten':
          return `Shorten the following script in ${langLabel} to fit ~${targetDurationSec} seconds (${minWords}-${maxWords} words) while preserving the core message and hook:\n"""\n${input.sourceText || ''}\n"""`;
        case 'expand':
          return `Expand the following script in ${langLabel} with richer storytelling, vivid imagery, and pacing without repeating sentences to reach ~${targetDurationSec} seconds (${minWords}-${maxWords} words):\n"""\n${input.sourceText || ''}\n"""`;
        case 'change_tone':
          return `Rewrite the following script in ${langLabel} using a "${input.tone || 'emotional storytelling'}" tone (~${targetDurationSec} seconds, ${minWords}-${maxWords} words) while preserving the original language and topic:\n"""\n${input.sourceText || ''}\n"""`;
        default:
          return `Write a spoken narration script in ${langLabel} for the following request:\n"${input.topic}"${input.callToAction ? `\nClosing CTA: "${input.callToAction}"` : ''}`;
      }
    })();

    const promptSections = [
      'You are Auravo Script & Narration Studio, writing spoken-word narration directly for a human narrator.',
      `1. USER REQUEST (Primary Instruction):\n${actionInstruction}`,
      `2. TARGET LANGUAGE:\n${langLabel}`,
      `3. DESIRED DURATION & LENGTH:\n~${targetDurationSec} seconds (aim for ${minWords}-${maxWords} words; ~${targetWords} words).`,
      `4. TONE & STYLE:\nFormat: ${input.format || 'narration'}. Tone: ${input.tone || 'emotional storytelling'}. Audience: ${input.audience || 'general creators'}.`,
      rag.characterContext || rag.brandContext
        ? `5. CHARACTER / BRAND CONTEXT:\n${[rag.characterContext, rag.brandContext].filter(Boolean).join('\n')}`
        : '5. CHARACTER / BRAND CONTEXT:\nNone selected; write for a natural human narrator.',
      rag.contextBlock
        ? `6. APPROVED RELEVANT SUPPORTING CONTEXT (use ONLY if helpful; never override the user request):\n${rag.contextBlock}`
        : '6. APPROVED RELEVANT SUPPORTING CONTEXT:\nNone. Rely cleanly on the user request.',
      appliedRules.length > 0
        ? `6b. VERIFIED LANGUAGE PROFILE RULES (${learningProfileVersion}):\n${appliedRules
            .map((r) => `- Avoid "${r.originalText || ''}" -> Use "${r.correctedText || ''}" (${r.supportingEvidence})`)
            .join('\n')}`
        : '6b. VERIFIED LANGUAGE PROFILE RULES:\nNone.',
      [
        '7. SCRIPT GENERATION INSTRUCTIONS:',
        '- Stay strictly focused on the requested subject. Never introduce unrelated themes or invent character/brand facts.',
        `- Write continuous spoken prose (2 to 4 natural paragraphs) totaling ${minWords}-${maxWords} words. Not an outline, bullet list, or section plan.`,
        '- Use a natural spoken opening, smooth conversational transitions, and a memorable non-clichéd closing.',
        '- Do not repeat sentences, ideas, or paragraphs.',
        language === 'bn'
          ? '- Write ONLY in natural, fluent, idiomatic standard Bengali (বাংলা ভাষায়, শুধুমাত্র বাংলা লিপিতে). Do NOT use Assamese characters (ৰ/ৱ), Hindi, or English words. Complete every sentence cleanly with proper Bengali punctuation (।, ?, !).'
          : language === 'hi'
          ? '- Write ONLY in natural, fluent, spoken Standard Hindi (देवनागरी लिपि में). Do NOT mix English words unless necessary. Complete every sentence cleanly with proper Hindi punctuation (।, ?, !).'
          : language === 'bho'
          ? '- Write ONLY in authentic, natural spoken Bhojpuri (भोजपुरी, देवनागरी लिपि में). Example style: "आज हमनी के मन बहुते खुस बा, काहे कि साँझ के बेला में ऊ आपन दिल के बात कह देलन।" Do NOT translate prompt instructions and NEVER use Standard Hindi verb endings (है, हैं, था, रहा है, लगता है).'
          : '- Follow the requested target language.',
        '- Do NOT expose internal retrieval labels, source IDs, metadata, or explanations about how the script was generated.',
        '- Do NOT use markdown (`**`, `#`, `---`), section headings (`[Introduction]`, `[Conclusion]`), speaker labels (`Narrator:`, `Meera:`), quotation marks around paragraphs, or `[Pause]` / `[Fade out]` tags.',
        '- Prefix ONLY the very first line with "TITLE: <concise title>", followed by a blank line, then plain spoken prose paragraphs.',
      ].join('\n'),
    ];

    const systemPrompt = promptSections.join('\n\n');

    const deriveFallbackTitle = (topic: string): string => {
      const cleaned = topic
        .replace(/^(?:create|write|generate|make)\s+(?:an?\s+)?(?:engaging\s+)?(?:\d+[-\s]?second\s+)?(?:motivational\s+|promotional\s+)?(?:narration|script|speech|story)\s+(?:about|on|for|introducing)\s+/i, '')
        .replace(/[.!?].*$/, '')
        .trim();
      const base = cleaned || topic.trim();
      return base.charAt(0).toUpperCase() + base.slice(1, 80);
    };

    const parseRawResponse = (rawText: string): { title: string; script: string } => {
      let title = deriveFallbackTitle(input.topic);
      let text = rawText.trim();
      const titleMatch = /^(?:\*\*)?TITLE:\s*(.+?)(?:\*\*)?$/im.exec(text);
      if (titleMatch) {
        const extracted = titleMatch[1].replace(/\*+/g, '').trim();
        if (extracted) title = extracted.slice(0, 100);
        text = text.replace(/^(?:\*\*)?TITLE:.*$/im, '').trim();
      }
      const topicLower = (input.topic || '').toLowerCase();
      const explicitlyRequestedDirections = /\b(fade in|fade out|voiceover|stage direction|camera)\b/i.test(topicLower);
      if (!explicitlyRequestedDirections) {
        text = text
          .split('\n')
          .map((line) => line.replace(/^\s*(?:\*\*)?(?:Narrator|Voiceover|VO|Opening Question|Narration)(?:\s*\([^)]*\))?\s*:?\s*(?:\*\*)?\s*/i, ''))
          .filter((line) => {
            const t = line.trim();
            if (!t) return true;
            if (/^-{3,}$/.test(t)) return false;
            if (/^\*{0,2}\[[^\]]{1,60}\]\*{0,2}$/i.test(t)) return false;
            if (/^\*{1,2}[^*\n]{1,60}:\*{1,2}$/.test(t)) return false;
            if (/^\*{0,2}(?:END\s+OF\s+NARRATION|FADE\s+(?:IN|OUT)|CUT\s+TO)\s*[:.]?\*{0,2}$/i.test(t)) return false;
            if (/^\d+\s*-\s*\d+\s+words\s+total\.?$/i.test(t)) return false;
            if (/^\*[^*\n]{10,200}\*$/.test(t)) return false;
            return true;
          })
          .map((line) => {
            const t = line.trim();
            if (t.length > 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('“') && t.endsWith('”')))) {
              return t.slice(1, -1).trim();
            }
            return line;
          })
          .join('\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }
      return { title, script: text };
    };

    let reservation: Reservation | null = null;
    try {
      if (this.coordinator) {
        reservation = await this.coordinator.acquire('LLM', `narration_llm:${input.ownerId}`, {
          timeoutMs: 30_000,
          metadata: { action: input.action, model: this.modelName },
        });
      }

      const caller = this.options?.ollamaCaller ?? postOllamaChatLoopback;
      const policy = await getLiveAdaptiveNarrationPolicy(this.modelName, {
        coordinator: this.coordinator,
        languageCode: language,
        languageScriptStatus: langEntry.scriptStatus,
        probeOllama: !this.options?.ollamaCaller,
      });
      if (!policy.admitLocalLlm) {
        throw new Error(policy.admissionBlockReason || 'Local LLM admission blocked due to low memory or disk.');
      }
      const baseBudget = computeOutputTokenBudget(maxWords, language);
      let lastTokenBudget = baseBudget;

      const callOllama = async (messages: Array<{ role: string; content: string }>, tokenBudget?: number) => {
        const effectiveBudget = tokenBudget ?? baseBudget;
        lastTokenBudget = effectiveBudget;
        const resp = await caller(
          {
            model: this.modelName,
            stream: false,
            options: {
              temperature: policy.temperature,
              num_ctx: policy.numCtx,
              repeat_penalty: policy.repeatPenalty,
              num_predict: effectiveBudget,
            },
            messages,
          },
          policy.timeoutMs
        );
        if (resp.status >= 200 && resp.status < 300 && resp.body?.message?.content) {
          return {
            content: String(resp.body.message.content).trim(),
            promptTokens: typeof resp.body.prompt_eval_count === 'number' ? resp.body.prompt_eval_count : undefined,
            outputTokens: typeof resp.body.eval_count === 'number' ? resp.body.eval_count : undefined,
            doneReason: typeof resp.body.done_reason === 'string' ? resp.body.done_reason : undefined,
          };
        }
        throw new Error(`Ollama returned status ${resp.status}`);
      };

      const firstCall = await callOllama([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: actionInstruction },
      ]);
      const firstRaw = firstCall.content;
      let best = parseRawResponse(firstRaw);
      let activeMeta = {
        promptTokens: firstCall.promptTokens,
        outputTokens: firstCall.outputTokens,
        doneReason: firstCall.doneReason,
      };
      let validation = validateGeneratedScript(best.script, {
        targetDurationSec,
        language,
        topic: input.topic,
        action: input.action,
        doneReason: activeMeta.doneReason,
      });
      let retries = 0;

      // Bounded single corrective regeneration when materially outside target range, truncated, or formatting/language fails
      if (!validation.passed || validation.truncated) {
        retries = 1;
        const wordCountNow = best.script.trim().split(/\s+/).filter(Boolean).length;
        const retryBudget = validation.truncated
          ? Math.min(1200, Math.round(baseBudget * 1.25))
          : baseBudget;
        const correctivePrompt = [
          `Your previous draft (${wordCountNow} words) had these issues:\n- ${validation.warnings.join('\n- ')}`,
          `Rewrite the narration script cleanly for "${input.topic}" in ${langLabel}.`,
          `STRICT LENGTH TARGET: ${minWords}-${maxWords} words (~${targetDurationSec}s).`,
          'Write plain spoken prose paragraphs ONLY — no section headings, no speaker labels, no markdown, no bullet lists, and no repeated lines. End every sentence cleanly. Output "TITLE: <concise title>" on line 1, then a blank line, then the narration.',
        ].join('\n\n');

        try {
          // Never feed malformed/truncated/wrong-language drafts back into 1.5B context on retry
          const retryMessages =
            validation.rejected || validation.truncated || !validation.language.passed
              ? [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: correctivePrompt },
                ]
              : [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: actionInstruction },
                  { role: 'assistant', content: firstRaw },
                  { role: 'user', content: correctivePrompt },
                ];
          const retryCall = await callOllama(retryMessages, retryBudget);
          const retried = parseRawResponse(retryCall.content);
          const retryValidation = validateGeneratedScript(retried.script, {
            targetDurationSec,
            language,
            topic: input.topic,
            action: input.action,
            doneReason: retryCall.doneReason,
          });
          if (
            retryValidation.passed ||
            (!retryValidation.rejected && validation.rejected) ||
            retryValidation.warnings.length <= validation.warnings.length
          ) {
            best = retried;
            validation = retryValidation;
            activeMeta = {
              promptTokens: retryCall.promptTokens,
              outputTokens: retryCall.outputTokens,
              doneReason: retryCall.doneReason,
            };
          }
        } catch {
          // Keep first draft with its validation warnings rather than failing or falling back silently
        }
      }

      const scenes = splitScriptIntoScenes(best.script, targetDurationSec);
      const estDur = estimateNarrationDurationSec(best.script, getSpeakingWpm(language));
      const wordCountFinal = best.script.split(/\s+/).filter(Boolean).length;
      const generationStatus: GenerationStatus = validation.truncated
        ? 'TRUNCATED'
        : validation.rejected
          ? 'REJECTED'
          : 'LLM_SUCCESS';

      const qualityEvaluation = evaluateLanguageQuality({
        script: best.script,
        language,
        dialect: 'standard',
        doneReason: activeMeta.doneReason,
        contentWarnings: validation.contentFormatting.warnings,
        languageWarnings: validation.language.warnings,
        severeLanguageFailure: Boolean(validation.rejected && !validation.language.passed),
        truncated: Boolean(validation.truncated),
        durationTooShort: validation.duration.status === 'TOO_SHORT',
      });

      let traceId: string | undefined;
      if (learningService) {
        try {
          const trace = learningService.recordGenerationTrace({
            ownerId: input.ownerId,
            language,
            dialect: 'standard',
            modelName: this.modelName,
            modelVersion: 'ollama',
            retrievedEvidenceIds,
            appliedRuleIds: retrievedEvidenceIds,
            attributionBreakdown: {
              directQuotations: [],
              adaptedExamples: appliedRules.map((r) => ({
                eventId: r.eventId,
                originalText: r.originalText,
                correctedText: r.correctedText,
              })),
              generalGuidance: [`Target ${langEntry.commonName} (${langEntry.code}) narration`],
              modelGenerated: best.script,
              unknownProvenance: [],
            },
            validationResults: validation as unknown as Record<string, unknown>,
            capabilitySnapshot: {
              executionMode: policy.mode,
              numCtx: policy.numCtx,
              ...policy.hostSnapshot,
            },
            generatedScript: best.script,
          });
          traceId = trace?.traceId;
        } catch {}
      }

      return {
        title: best.title,
        script: best.script,
        scenes,
        language,
        targetDurationSec,
        targetWordRange: [minWords, maxWords],
        estimatedDurationSec: estDur,
        wordCount: wordCountFinal,
        isLlmGenerated: true,
        fallbackUsed: false,
        generationStatus,
        llmProvider: 'OLLAMA_LOCAL',
        llmModel: this.modelName,
        promptTokens: activeMeta.promptTokens,
        outputTokens: activeMeta.outputTokens,
        doneReason: activeMeta.doneReason,
        tokenBudgetUsed: lastTokenBudget,
        rejectionReason: validation.rejected ? validation.warnings[0] : undefined,
        ragStatus: rag.ragStatus,
        ragRelevance: rag.ragRelevance,
        ragSources: rag.sources,
        excludedRagSources: rag.excludedSources,
        validation: {
          ...validation,
          retries,
          ragRelevance: {
            status: rag.ragRelevance,
            passed: true,
            excludedCount: rag.excludedSources.length,
          },
        },
        elapsedMs: Date.now() - startedAt,
        traceId,
        languageProfileVersion: learningProfileVersion,
        appliedRuleIds: retrievedEvidenceIds,
        executionMode: policy.mode,
        resourceSnapshot: policy.hostSnapshot,
        qualityEvaluation,
      };
    } catch (err: any) {
      if (isTransform) {
        // Never overwrite user's existing script on failed transformation
        throw err;
      }
      // Explicit deterministic fallback (never misrepresented as LLM output)
      const fallbackScript = this.buildDeterministicFallback(input, targetDurationSec, appliedRules);
      const scenes = splitScriptIntoScenes(fallbackScript, targetDurationSec);
      const fallbackValidation = validateGeneratedScript(fallbackScript, {
        targetDurationSec,
        language,
        topic: input.topic,
        action: input.action,
      });
      let traceId: string | undefined;
      if (learningService) {
        try {
          const trace = learningService.recordGenerationTrace({
            ownerId: input.ownerId,
            language,
            dialect: 'standard',
            modelName: 'DETERMINISTIC_FALLBACK',
            modelVersion: '1.0',
            retrievedEvidenceIds,
            appliedRuleIds: retrievedEvidenceIds,
            attributionBreakdown: {
              directQuotations: [],
              adaptedExamples: appliedRules.map((r) => ({
                eventId: r.eventId,
                originalText: r.originalText,
                correctedText: r.correctedText,
              })),
              generalGuidance: [`Deterministic ${langEntry.commonName} script template`],
              modelGenerated: fallbackScript,
              unknownProvenance: [],
            },
            validationResults: fallbackValidation,
            generatedScript: fallbackScript,
          });
          traceId = trace?.traceId;
        } catch {}
      }
      return {
        title: `${input.topic.slice(0, 60)} (Fallback Draft)`,
        script: fallbackScript,
        scenes,
        language,
        targetDurationSec,
        targetWordRange: [minWords, maxWords],
        estimatedDurationSec: estimateNarrationDurationSec(fallbackScript, getSpeakingWpm(language)),
        wordCount: fallbackScript.split(/\s+/).filter(Boolean).length,
        isLlmGenerated: false,
        fallbackUsed: true,
        generationStatus: 'FALLBACK_SUCCESS',
        llmProvider: 'DETERMINISTIC_FALLBACK',
        llmModel: 'NONE',
        fallbackReason: err?.message || 'Local Ollama LLM unavailable',
        ragStatus: rag.ragStatus,
        ragRelevance: rag.ragRelevance,
        ragSources: rag.sources,
        excludedRagSources: rag.excludedSources,
        validation: {
          ...fallbackValidation,
          retries: 0,
          ragRelevance: {
            status: rag.ragRelevance,
            passed: true,
            excludedCount: rag.excludedSources.length,
          },
        },
        elapsedMs: Date.now() - startedAt,
        traceId,
        languageProfileVersion: learningProfileVersion,
        appliedRuleIds: retrievedEvidenceIds,
      };
    } finally {
      if (reservation) {
        try {
          await reservation.release();
        } catch {}
      }
    }
  }

  private buildDeterministicFallback(
    input: NarrationGenerationInput,
    targetDurationSec: number,
    appliedRules: ActiveProfileRule[] = [],
  ): string {
    const applyRules = (text: string) => {
      let out = text;
      for (const rule of appliedRules) {
        if (rule.originalText && rule.correctedText && out.includes(rule.originalText)) {
          out = out.split(rule.originalText).join(rule.correctedText);
        }
      }
      return out;
    };

    if (input.sourceText && input.sourceText.trim()) {
      const cleaned = input.sourceText.trim();
      if (input.action === 'shorten') {
        return applyRules(cleaned.split(/(?<=[.!?।])\s+/).slice(0, 3).join(' '));
      }
      return applyRules(cleaned);
    }
    if (input.language === 'bn') {
      return applyRules(
        `ব্যর্থতা কখনোই শেষ কথা নয়, এটি নতুন করে শুরু করার প্রথম ধাপ।\n\n"${input.topic}" আমাদের শেখায় যে প্রতিটি হোঁচট আমাদের আরও দৃঢ় ও প্রস্তুত করে তোলে।\n\nআজই আবার উঠে দাঁড়ান, নিজের লক্ষ্যে স্থির থাকুন, এবং এগিয়ে চলুন।`,
      );
    }
    if (input.language === 'hi') {
      return applyRules(
        `हर कठिन समय हमें कुछ नया सिखाकर जाता है, और यही अनुभव हमारी सबसे बड़ी ताकत बनता है।\n\n"${input.topic}" की कहानी हमें याद दिलाती है कि निरंतर प्रयास और धैर्य से कोई भी राह आसान हो सकती है।\n\nआज एक छोटा लेकिन पक्का कदम उठाइए और अपने लक्ष्य की ओर आगे बढ़िए।`,
      );
    }
    if (input.language === 'bho') {
      return applyRules(
        `हार से कबो घबराए के ना चाहीं, काहे कि हर ठोकर आदमी के अउरी मजबूत बनावेला।\n\n"${input.topic}" पर सोचे के बा त ईहे समझ में आवेला कि हमनी के मेहनत अउर हिम्मत से कवनो मुश्किल राह आसान हो सकेला।\n\nआज हम बहुत खुश है कि रउआ सभे आपन कदम आगे बढ़ावत बानी।`,
      );
    }
    return applyRules(
      `Every setback feels heavy in the moment, yet failure is rarely the end of the story.\n\nWhen we face "${input.topic}", each obstacle tests our resolve and sharpens what truly matters. What separates those who stall from those who rise is the decision to learn, adapt, and take the next step.\n\n${input.callToAction || `Take a breath, trust the work you have put in, and begin again today.`}`,
    );
  }

  private mapRow(row: any): NarrationProjectRecord {
    return {
      id: row.id,
      ownerId: row.ownerId,
      brandId: row.brandId ?? null,
      characterId: row.characterId ?? null,
      title: row.title,
      topic: row.topic,
      sourceText: row.sourceText ?? null,
      referenceText: row.referenceText ?? null,
      language: row.language,
      targetDurationSec: row.targetDurationSec,
      format: row.format,
      audience: row.audience ?? null,
      tone: row.tone ?? null,
      callToAction: row.callToAction ?? null,
      generatedScript: row.generatedScript ?? null,
      approvedScript: row.approvedScript ?? null,
      isApproved: Boolean(row.isApproved),
      scenes: JSON.parse(row.scenesJson || '[]'),
      llmProvider: row.llmProvider ?? null,
      llmModel: row.llmModel ?? null,
      llmMetadata: JSON.parse(row.llmMetadataJson || '{}'),
      ragSources: JSON.parse(row.ragSourcesJson || '[]'),
      ttsEngine: row.ttsEngine ?? null,
      ttsVoice: row.ttsVoice ?? null,
      ttsSpeed: row.ttsSpeed ?? 1.0,
      audioMode: row.audioMode || 'narration_only',
      audioWavUrl: row.audioWavUrl ?? null,
      audioMp3Url: row.audioMp3Url ?? null,
      audioDurationSec: row.audioDurationSec ?? null,
      subtitleSrtUrl: row.subtitleSrtUrl ?? null,
      segmentTimings: JSON.parse(row.segmentTimingsJson || '[]'),
      musicTrackPath: row.musicTrackPath ?? null,
      musicVolume: row.musicVolume ?? 0.25,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private reconcileMetadataWithScript(
    existingMeta: Record<string, any>,
    script: string | null | undefined,
    opts: { language: 'en' | 'bn' | 'en-bn'; targetDurationSec: number; topic: string }
  ): Record<string, any> {
    const trimmed = (script || '').trim();
    if (!trimmed) return existingMeta || {};
    const val = validateGeneratedScript(trimmed, {
      targetDurationSec: opts.targetDurationSec,
      language: opts.language,
      topic: opts.topic,
      action: 'generate',
      doneReason: existingMeta?.doneReason,
    });
    const prevRetries = existingMeta?.validation?.retries ?? 0;
    const prevRag = existingMeta?.validation?.ragRelevance;
    return {
      ...(existingMeta || {}),
      language: opts.language,
      targetDurationSec: opts.targetDurationSec,
      targetWordRange: val.targetWordRange,
      wordCount: val.duration.actualWordCount,
      estimatedDurationSec: val.duration.estimatedDurationSec,
      validation: {
        ...val,
        retries: prevRetries,
        ...(prevRag ? { ragRelevance: prevRag } : {}),
      },
    };
  }

  createProject(ownerId: number, data: Partial<NarrationProjectRecord> & { title: string; topic: string }): NarrationProjectRecord {
    const lang = (data.language || 'en') as 'en' | 'bn' | 'en-bn';
    const targetDur = data.targetDurationSec ?? 60;
    const finalScript = data.approvedScript ?? data.generatedScript ?? null;
    const reconciledMeta = this.reconcileMetadataWithScript(data.llmMetadata || {}, finalScript, {
      language: lang,
      targetDurationSec: targetDur,
      topic: data.topic,
    });
    const res = this.db
      .prepare(
        `INSERT INTO narration_projects (
          ownerId, brandId, characterId, title, topic, sourceText, referenceText,
          language, targetDurationSec, format, audience, tone, callToAction,
          generatedScript, approvedScript, isApproved, scenesJson,
          llmProvider, llmModel, llmMetadataJson, ragSourcesJson,
          ttsEngine, ttsVoice, ttsSpeed, audioMode, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ownerId,
        data.brandId ?? null,
        data.characterId ?? null,
        data.title.slice(0, 160),
        data.topic.slice(0, 2000),
        data.sourceText ?? null,
        data.referenceText ?? null,
        lang,
        targetDur,
        data.format || 'narration',
        data.audience ?? null,
        data.tone ?? null,
        data.callToAction ?? null,
        data.generatedScript ?? null,
        data.approvedScript ?? null,
        data.isApproved ? 1 : 0,
        JSON.stringify(data.scenes || []),
        data.llmProvider ?? null,
        data.llmModel ?? null,
        JSON.stringify(reconciledMeta),
        JSON.stringify(data.ragSources || []),
        data.ttsEngine ?? null,
        data.ttsVoice ?? null,
        data.ttsSpeed ?? 1.0,
        data.audioMode || 'narration_only',
        data.status || 'DRAFT'
      );
    return this.getProject(Number(res.lastInsertRowid), ownerId)!;
  }

  getProject(id: number, ownerId: number): NarrationProjectRecord | undefined {
    const row = this.db.prepare('SELECT * FROM narration_projects WHERE id = ? AND ownerId = ?').get(id, ownerId);
    return row ? this.mapRow(row) : undefined;
  }

  listProjects(ownerId: number): NarrationProjectRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM narration_projects WHERE ownerId = ? ORDER BY updatedAt DESC, id DESC LIMIT 50')
      .all(ownerId);
    return rows.map((r) => this.mapRow(r));
  }

  updateProject(
    id: number,
    ownerId: number,
    patch: Partial<{
      title: string;
      topic: string;
      sourceText: string | null;
      referenceText: string | null;
      language: string;
      targetDurationSec: number;
      format: string;
      audience: string | null;
      tone: string | null;
      callToAction: string | null;
      generatedScript: string | null;
      approvedScript: string | null;
      isApproved: boolean;
      scenes: NarrationSceneItem[];
      llmProvider: string | null;
      llmModel: string | null;
      llmMetadata: Record<string, any>;
      ragSources: RagSourceRef[];
      ttsEngine: string | null;
      ttsVoice: string | null;
      ttsSpeed: number;
      audioMode: 'narration_only' | 'narration_and_music' | 'music_only';
      audioWavUrl: string | null;
      audioMp3Url: string | null;
      audioDurationSec: number | null;
      subtitleSrtUrl: string | null;
      segmentTimings: any[];
      musicVolume: number;
      status: 'DRAFT' | 'SCRIPT_APPROVED' | 'AUDIO_READY' | 'FAILED';
    }>
  ): NarrationProjectRecord | undefined {
    const existing = this.getProject(id, ownerId);
    if (!existing) return undefined;

    const nextLang = (patch.language ?? existing.language) as 'en' | 'bn' | 'en-bn';
    const nextDur = patch.targetDurationSec ?? existing.targetDurationSec;
    const nextTopic = patch.topic ?? existing.topic;
    const nextGenerated = patch.generatedScript !== undefined ? patch.generatedScript : existing.generatedScript;
    const nextApproved = patch.approvedScript !== undefined ? patch.approvedScript : existing.approvedScript;
    const finalScript = nextApproved ?? nextGenerated;

    const scriptManuallyEdited =
      (patch.generatedScript !== undefined && patch.generatedScript !== existing.generatedScript) ||
      (patch.approvedScript !== undefined && patch.approvedScript !== existing.approvedScript);

    const baseMeta = { ...(patch.llmMetadata ?? existing.llmMetadata) };
    if (scriptManuallyEdited && !patch.llmMetadata) {
      delete baseMeta.doneReason;
      delete baseMeta.audioDurationComparison;
      baseMeta.editedSinceGeneration = true;
      if (baseMeta.generationStatus === 'TRUNCATED') {
        baseMeta.generationStatus = baseMeta.isLlmGenerated ? 'LLM_SUCCESS' : baseMeta.generationStatus;
      }
    } else if (patch.llmMetadata && patch.llmMetadata.editedSinceGeneration === undefined) {
      baseMeta.editedSinceGeneration = false;
    }

    const reconciledMeta = this.reconcileMetadataWithScript(
      baseMeta,
      finalScript,
      { language: nextLang, targetDurationSec: nextDur, topic: nextTopic }
    );

    this.db
      .prepare(
        `UPDATE narration_projects SET
          title = ?, topic = ?, sourceText = ?, referenceText = ?, language = ?,
          targetDurationSec = ?, format = ?, audience = ?, tone = ?, callToAction = ?,
          generatedScript = ?, approvedScript = ?, isApproved = ?, scenesJson = ?,
          llmProvider = ?, llmModel = ?, llmMetadataJson = ?, ragSourcesJson = ?,
          ttsEngine = ?, ttsVoice = ?, ttsSpeed = ?, audioMode = ?,
          audioWavUrl = ?, audioMp3Url = ?, audioDurationSec = ?, subtitleSrtUrl = ?,
          segmentTimingsJson = ?, musicVolume = ?, status = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE id = ? AND ownerId = ?`
      )
      .run(
        patch.title ?? existing.title,
        nextTopic,
        patch.sourceText !== undefined ? patch.sourceText : existing.sourceText,
        patch.referenceText !== undefined ? patch.referenceText : existing.referenceText,
        nextLang,
        nextDur,
        patch.format ?? existing.format,
        patch.audience !== undefined ? patch.audience : existing.audience,
        patch.tone !== undefined ? patch.tone : existing.tone,
        patch.callToAction !== undefined ? patch.callToAction : existing.callToAction,
        nextGenerated,
        nextApproved,
        patch.isApproved !== undefined ? (patch.isApproved ? 1 : 0) : existing.isApproved ? 1 : 0,
        JSON.stringify(patch.scenes ?? existing.scenes),
        patch.llmProvider !== undefined ? patch.llmProvider : existing.llmProvider,
        patch.llmModel !== undefined ? patch.llmModel : existing.llmModel,
        JSON.stringify(reconciledMeta),
        JSON.stringify(patch.ragSources ?? existing.ragSources),
        patch.ttsEngine !== undefined ? patch.ttsEngine : existing.ttsEngine,
        patch.ttsVoice !== undefined ? patch.ttsVoice : existing.ttsVoice,
        patch.ttsSpeed ?? existing.ttsSpeed,
        patch.audioMode ?? existing.audioMode,
        patch.audioWavUrl !== undefined ? patch.audioWavUrl : existing.audioWavUrl,
        patch.audioMp3Url !== undefined ? patch.audioMp3Url : existing.audioMp3Url,
        patch.audioDurationSec !== undefined ? patch.audioDurationSec : existing.audioDurationSec,
        patch.subtitleSrtUrl !== undefined ? patch.subtitleSrtUrl : existing.subtitleSrtUrl,
        JSON.stringify(patch.segmentTimings ?? existing.segmentTimings),
        patch.musicVolume ?? existing.musicVolume,
        patch.status ?? existing.status,
        id,
        ownerId
      );

    return this.getProject(id, ownerId);
  }

  deleteProject(id: number, ownerId: number): boolean {
    const res = this.db.prepare('DELETE FROM narration_projects WHERE id = ? AND ownerId = ?').run(id, ownerId);
    return res.changes > 0;
  }

  getVideoStudioHandoff(id: number, ownerId: number) {
    const proj = this.getProject(id, ownerId);
    if (!proj) return undefined;
    return {
      narrationProjectId: proj.id,
      title: proj.title,
      characterId: proj.characterId,
      approvedScript: proj.approvedScript || proj.generatedScript || '',
      audioUrl: proj.audioMp3Url || proj.audioWavUrl,
      audioWavUrl: proj.audioWavUrl,
      audioMp3Url: proj.audioMp3Url,
      audioDurationSec: proj.audioDurationSec,
      subtitleSrtUrl: proj.subtitleSrtUrl,
      audioMode: proj.audioMode,
      segmentTimings: proj.segmentTimings,
      scenes: proj.scenes,
      ttsEngine: proj.ttsEngine,
      ttsVoice: proj.ttsVoice,
    };
  }
}
