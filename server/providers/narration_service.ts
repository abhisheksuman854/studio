import http from 'node:http';
import type { DB } from '../db.js';
import type { ResourceCoordinator } from '../coordinator/coordinator.js';
import type { Reservation } from '../coordinator/types.js';
import type { RAGEngine } from './rag_engine.js';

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
  language?: 'en' | 'bn' | 'en-bn';
  targetDurationSec?: number;
  format?: string;
  audience?: string;
  tone?: string;
  callToAction?: string;
  brandId?: number | null;
  characterId?: number | null;
}

export interface ScriptValidationResult {
  passed: boolean;
  contentAcceptable: boolean;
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
  estimatedDurationSec: number;
  wordCount: number;
  isLlmGenerated: boolean;
  llmProvider: 'OLLAMA_LOCAL' | 'DETERMINISTIC_FALLBACK';
  llmModel: string;
  fallbackReason?: string;
  ragStatus: 'RETRIEVED' | 'NO_RELEVANT_CONTEXT';
  ragRelevance: 'RELEVANT' | 'LOW_RELEVANCE' | 'NO_RELEVANT_CONTEXT';
  ragSources: RagSourceRef[];
  excludedRagSources: RagSourceRef[];
  validation: ScriptValidationResult;
  elapsedMs: number;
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
  language: 'en' | 'bn' | 'en-bn';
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

export function estimateNarrationDurationSec(script: string, wpm = 140): number {
  const words = (script || '').trim().split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  return Math.max(3, Math.round((words / wpm) * 60));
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

export function getTargetWordRange(targetDurationSec: number, language: 'en' | 'bn' | 'en-bn' = 'en'): [number, number] {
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
    language: 'en' | 'bn' | 'en-bn';
    topic: string;
    action: NarrationScriptAction;
  }
): Omit<ScriptValidationResult, 'retries' | 'ragRelevance'> {
  const targetWordRange = getTargetWordRange(opts.targetDurationSec, opts.language);
  const contentWarnings: string[] = [];
  const languageWarnings: string[] = [];
  const trimmed = (script || '').trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const estDurationSec = estimateNarrationDurationSec(trimmed, opts.language === 'en' ? 135 : 118);

  if (!trimmed || wordCount < 12) {
    contentWarnings.push('Generated script is empty or too short.');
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

  if (opts.language === 'bn' && !/[\u0980-\u09FF]/.test(trimmed)) {
    languageWarnings.push('Requested Bengali script but output does not contain Bengali text.');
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
  const warnings = [...contentWarnings, ...languageWarnings, ...(durationWarning ? [durationWarning] : [])];

  return {
    passed: contentAcceptable && durationPassed,
    contentAcceptable,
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

    // 5. Previously approved narration projects owned by this tenant matching topic keywords
    const stopWords = new Set(['about', 'with', 'from', 'that', 'this', 'your', 'create', 'narration', 'motivational', 'story', 'script']);
    const keywords = primaryQuery
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3 && !stopWords.has(w))
      .slice(0, 5);
    if (keywords.length > 0) {
      const pastProjects = this.db
        .prepare(
          `SELECT id, title, topic, approvedScript FROM narration_projects
           WHERE ownerId = ? AND isApproved = 1 AND approvedScript IS NOT NULL
           ORDER BY updatedAt DESC LIMIT 5`
        )
        .all(input.ownerId) as any[];
      for (const proj of pastProjects) {
        const hay = `${proj.title} ${proj.topic}`.toLowerCase();
        const matches = keywords.filter((kw) => new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay));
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
    const [minWords, maxWords] = getTargetWordRange(targetDurationSec, language);
    const targetWords = Math.round((minWords + maxWords) / 2);
    const rag = this.retrieveContext(input);

    const langLabel =
      language === 'bn'
        ? 'Bengali (বাংলা script only)'
        : language === 'en-bn'
        ? 'Bilingual English + natural Bengali phrases'
        : 'Natural spoken English';

    const actionInstruction = (() => {
      switch (input.action) {
        case 'transform':
          return `Transform the supplied text into a cohesive spoken narration script (${minWords}-${maxWords} words):\n"""\n${input.sourceText || ''}\n"""`;
        case 'rewrite_section':
          return `Rewrite this selected section to fit the tone and pacing while keeping the rest coherent:\nSelected section:\n"""\n${input.selectedSection || input.sourceText || ''}\n"""`;
        case 'shorten':
          return `Shorten the following script to fit ~${targetDurationSec} seconds (${minWords}-${maxWords} words) while preserving the core message and hook:\n"""\n${input.sourceText || ''}\n"""`;
        case 'expand':
          return `Expand the following script with richer storytelling, vivid imagery, and pacing to reach ~${targetDurationSec} seconds (${minWords}-${maxWords} words):\n"""\n${input.sourceText || ''}\n"""`;
        case 'change_tone':
          return `Rewrite the following script in a "${input.tone || 'emotional storytelling'}" tone:\n"""\n${input.sourceText || ''}\n"""`;
        default:
          return `Write a spoken narration script for the following request:\n"${input.topic}"${input.callToAction ? `\nClosing CTA: "${input.callToAction}"` : ''}`;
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
      [
        '7. SCRIPT GENERATION INSTRUCTIONS:',
        '- Stay strictly focused on the requested subject. Never introduce unrelated themes or invent character/brand facts.',
        `- Write continuous spoken prose (2 to 4 natural paragraphs) totaling ${minWords}-${maxWords} words. Not an outline, bullet list, or section plan.`,
        '- Use a natural spoken opening, smooth conversational transitions, and a memorable non-clichéd closing.',
        '- Do not repeat sentences, ideas, or paragraphs.',
        '- Follow the requested target language.',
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
      const callOllama = async (messages: Array<{ role: string; content: string }>, tokenBudget?: number) => {
        const resp = await caller(
          {
            model: this.modelName,
            stream: false,
            options: {
              temperature: 0.55,
              num_predict: tokenBudget ?? Math.min(550, Math.max(160, Math.round(maxWords * 1.8))),
            },
            messages,
          },
          60_000
        );
        if (resp.status >= 200 && resp.status < 300 && resp.body?.message?.content) {
          return String(resp.body.message.content).trim();
        }
        throw new Error(`Ollama returned status ${resp.status}`);
      };

      const firstRaw = await callOllama([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: actionInstruction },
      ]);
      let best = parseRawResponse(firstRaw);
      let validation = validateGeneratedScript(best.script, {
        targetDurationSec,
        language,
        topic: input.topic,
        action: input.action,
      });
      let retries = 0;

      // Bounded single corrective regeneration when materially outside target range or formatting/quality fails
      if (!validation.passed) {
        retries = 1;
        const wordCountNow = best.script.trim().split(/\s+/).filter(Boolean).length;
        const correctivePrompt = [
          `Your previous draft (${wordCountNow} words) had these issues:\n- ${validation.warnings.join('\n- ')}`,
          `Rewrite the narration script cleanly for "${input.topic}" in ${langLabel}.`,
          `STRICT LENGTH TARGET: ${minWords}-${maxWords} words (~${targetDurationSec}s).`,
          'Write plain spoken prose paragraphs ONLY — no section headings, no speaker labels, no markdown, no bullet lists, and no repeated lines. Output "TITLE: <concise title>" on line 1, then a blank line, then the narration.',
        ].join('\n\n');

        try {
          const retryRaw = await callOllama([
            { role: 'system', content: systemPrompt },
            { role: 'user', content: actionInstruction },
            { role: 'assistant', content: firstRaw },
            { role: 'user', content: correctivePrompt },
          ]);
          const retried = parseRawResponse(retryRaw);
          const retryValidation = validateGeneratedScript(retried.script, {
            targetDurationSec,
            language,
            topic: input.topic,
            action: input.action,
          });
          if (retryValidation.passed || retryValidation.warnings.length <= validation.warnings.length) {
            best = retried;
            validation = retryValidation;
          }
        } catch {
          // Keep first draft with its validation warnings rather than failing or falling back silently
        }
      }

      const scenes = splitScriptIntoScenes(best.script, targetDurationSec);
      const estDur = estimateNarrationDurationSec(best.script, language === 'en' ? 135 : 118);
      return {
        title: best.title,
        script: best.script,
        scenes,
        estimatedDurationSec: estDur,
        wordCount: best.script.split(/\s+/).filter(Boolean).length,
        isLlmGenerated: true,
        llmProvider: 'OLLAMA_LOCAL',
        llmModel: this.modelName,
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
      };
    } catch (err: any) {
      // Explicit deterministic fallback (never misrepresented as LLM output)
      const fallbackScript = this.buildDeterministicFallback(input, targetDurationSec);
      const scenes = splitScriptIntoScenes(fallbackScript, targetDurationSec);
      const fallbackValidation = validateGeneratedScript(fallbackScript, {
        targetDurationSec,
        language,
        topic: input.topic,
        action: input.action,
      });
      return {
        title: `${input.topic.slice(0, 60)} (Fallback Draft)`,
        script: fallbackScript,
        scenes,
        estimatedDurationSec: estimateNarrationDurationSec(fallbackScript, language === 'en' ? 135 : 118),
        wordCount: fallbackScript.split(/\s+/).filter(Boolean).length,
        isLlmGenerated: false,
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
      };
    } finally {
      if (reservation) {
        try {
          await reservation.release();
        } catch {}
      }
    }
  }

  private buildDeterministicFallback(input: NarrationGenerationInput, targetDurationSec: number): string {
    if (input.sourceText && input.sourceText.trim()) {
      const cleaned = input.sourceText.trim();
      if (input.action === 'shorten') {
        return cleaned.split(/(?<=[.!?।])\s+/).slice(0, 3).join(' ');
      }
      return cleaned;
    }
    if (input.language === 'bn') {
      return `ব্যর্থতা কখনোই শেষ কথা নয়, এটি নতুন করে শুরু করার প্রথম ধাপ।\n\n"${input.topic}" আমাদের শেখায় যে প্রতিটি হোঁচট আমাদের আরও দৃঢ় ও প্রস্তুত করে তোলে।\n\nআজই আবার উঠে দাঁড়ান, নিজের লক্ষ্যে স্থির থাকুন, এবং এগিয়ে চলুন।`;
    }
    return `Every setback feels heavy in the moment, yet failure is rarely the end of the story.\n\nWhen we face "${input.topic}", each obstacle tests our resolve and sharpens what truly matters. What separates those who stall from those who rise is the decision to learn, adapt, and take the next step.\n\n${input.callToAction || `Take a breath, trust the work you have put in, and begin again today.`}`;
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

  createProject(ownerId: number, data: Partial<NarrationProjectRecord> & { title: string; topic: string }): NarrationProjectRecord {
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
        data.language || 'en',
        data.targetDurationSec ?? 60,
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
        JSON.stringify(data.llmMetadata || {}),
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
      language: 'en' | 'bn' | 'en-bn';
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
        patch.topic ?? existing.topic,
        patch.sourceText !== undefined ? patch.sourceText : existing.sourceText,
        patch.referenceText !== undefined ? patch.referenceText : existing.referenceText,
        patch.language ?? existing.language,
        patch.targetDurationSec ?? existing.targetDurationSec,
        patch.format ?? existing.format,
        patch.audience !== undefined ? patch.audience : existing.audience,
        patch.tone !== undefined ? patch.tone : existing.tone,
        patch.callToAction !== undefined ? patch.callToAction : existing.callToAction,
        patch.generatedScript !== undefined ? patch.generatedScript : existing.generatedScript,
        patch.approvedScript !== undefined ? patch.approvedScript : existing.approvedScript,
        patch.isApproved !== undefined ? (patch.isApproved ? 1 : 0) : existing.isApproved ? 1 : 0,
        JSON.stringify(patch.scenes ?? existing.scenes),
        patch.llmProvider !== undefined ? patch.llmProvider : existing.llmProvider,
        patch.llmModel !== undefined ? patch.llmModel : existing.llmModel,
        JSON.stringify(patch.llmMetadata ?? existing.llmMetadata),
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
