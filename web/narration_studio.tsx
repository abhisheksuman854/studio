import { useEffect, useState } from 'react';

type Row = Record<string, any>;

const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error || data?.message || `HTTP ${r.status}`);
    return data;
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return null;
};

export interface NarrationStudioProps {
  brands: Row[];
  onUseInVideoStudio?: (narrationProjectId: number, characterId?: number | null) => void;
}

export function NarrationStudio({ brands, onUseInVideoStudio }: NarrationStudioProps) {
  const [characters, setCharacters] = useState<Row[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [caps, setCaps] = useState<any | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);

  // Inputs
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [referenceText, setReferenceText] = useState('');
  const [language, setLanguage] = useState<string>('en');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(60);
  const [format, setFormat] = useState<string>('narration');
  const [audience, setAudience] = useState<string>('general creators');
  const [tone, setTone] = useState<string>('emotional storytelling');
  const [callToAction, setCallToAction] = useState<string>('');
  const [brandId, setBrandId] = useState<number | null>(null);
  const [characterId, setCharacterId] = useState<number | null>(null);

  // Script & RAG state
  const [scriptText, setScriptText] = useState('');
  const [isApproved, setIsApproved] = useState(false);
  const [scenes, setScenes] = useState<any[]>([]);
  const [llmMeta, setLlmMeta] = useState<{
    isLlmGenerated?: boolean;
    fallbackUsed?: boolean;
    editedSinceGeneration?: boolean;
    generationStatus?: string;
    llmProvider?: string;
    llmModel?: string;
    fallbackReason?: string;
    rejectionReason?: string;
    promptTokens?: number;
    outputTokens?: number;
    doneReason?: string;
    tokenBudgetUsed?: number;
    elapsedMs?: number;
    wordCount?: number;
    estimatedDurationSec?: number;
    validation?: {
      passed: boolean;
      contentAcceptable?: boolean;
      rejected?: boolean;
      truncated?: boolean;
      warnings: string[];
      retries: number;
      targetWordRange?: [number, number];
      language?: { passed: boolean; warnings: string[] };
    };
    languageProfileVersion?: string;
    appliedRuleIds?: string[];
    traceId?: string;
  } | null>(null);
  const [ragInfo, setRagInfo] = useState<{
    ragStatus: string;
    ragRelevance?: string;
    ragSources: any[];
    excludedRagSources?: any[];
  } | null>(null);

  // Audio & TTS state
  const [narratorPresentation, setNarratorPresentation] = useState<'any' | 'female' | 'male'>('any');
  const [voiceId, setVoiceId] = useState<string>('en_US_ljspeech_medium');
  const [ttsSpeed, setTtsSpeed] = useState<number>(1.0);
  const [pauseMs, setPauseMs] = useState<number>(350);
  const [audioMode, setAudioMode] = useState<'narration_only' | 'narration_and_music' | 'music_only'>('narration_only');
  const [normalizeAudio, setNormalizeAudio] = useState<boolean>(true);
  const [audioResult, setAudioResult] = useState<{
    wavUrl: string | null;
    mp3Url: string | null;
    srtUrl: string | null;
    durationSec: number | null;
    segments: any[];
    ttsEngine?: string | null;
    ttsVoice?: string | null;
  } | null>(null);

  const [generatingScript, setGeneratingScript] = useState(false);
  const [synthesizingAudio, setSynthesizingAudio] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const isTaskInProgress = generatingScript || synthesizingAudio || saving;
  const activeTaskLabel = generatingScript
    ? 'Generating or transforming narration script...'
    : synthesizingAudio
    ? 'Generating spoken audio & subtitles...'
    : saving
    ? 'Saving or approving narration project...'
    : null;

  const loadAll = async (langCode = language) => {
    try {
      const [capRes, projRes] = await Promise.all([
        api('GET', `/narration/capabilities?language=${encodeURIComponent(langCode)}`),
        api('GET', '/narration/projects'),
      ]);
      setCaps(capRes);
      setProjects(projRes?.projects || []);
      if (brandId) {
        const chars = await api('GET', `/characters?brandId=${brandId}`).catch(() => []);
        setCharacters(Array.isArray(chars) ? chars : []);
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load Narration Studio.' });
    }
  };

  useEffect(() => {
    loadAll(language);
  }, [brandId, language]);

  const registryLanguages: any[] = Array.isArray(caps?.languages) ? caps.languages : [];
  const selectedLangEntry = registryLanguages.find((l: any) => l.code === language) || null;
  const isSelectedLanguageSupportedForScript = selectedLangEntry ? Boolean(selectedLangEntry.scriptGenerationReady) : true;

  const availableLanguageVoices: any[] = (() => {
    const byLang = caps?.voicesByLanguage?.[language]?.allLanguageVoices;
    if (Array.isArray(byLang)) return byLang;
    const pool = Array.isArray(caps?.installedVoices) && caps.installedVoices.length > 0
      ? caps.installedVoices
      : Array.isArray(caps?.voices)
      ? caps.voices
      : [];
    return pool.filter((v: any) => (language === 'en-bn' ? v.language === 'en' || v.language === 'bn' : v.language === language));
  })();

  const filteredVoices: any[] =
    narratorPresentation === 'any'
      ? availableLanguageVoices
      : availableLanguageVoices.filter((v: any) => v.presentation === narratorPresentation);

  const presentationUnavailableNote =
    narratorPresentation !== 'any' && filteredVoices.length === 0
      ? `No ${narratorPresentation} narrator voice is installed for ${language === 'bn' ? 'Bengali' : language === 'en' ? 'English' : 'Mixed'}. Showing genuinely available installed voice(s) below.`
      : null;

  const selectableVoices: any[] = filteredVoices.length > 0 ? filteredVoices : availableLanguageVoices;

  useEffect(() => {
    if (selectableVoices.length > 0 && !selectableVoices.some((v: any) => v.id === voiceId)) {
      setVoiceId(selectableVoices[0].id);
    } else if (selectableVoices.length === 0) {
      setVoiceId(language === 'bn' ? 'bn_BD_google_medium' : 'en_US_ljspeech_medium');
    }
  }, [language, narratorPresentation, caps]);

  const handleScriptAction = async (
    action: 'generate' | 'transform' | 'rewrite_section' | 'shorten' | 'expand' | 'change_tone'
  ) => {
    if (generatingScript || synthesizingAudio || saving) return;
    const effectiveTopic = topic.trim() || title.trim() || 'Untitled Narration';
    if (!effectiveTopic && !sourceText.trim()) {
      setBanner({ type: 'error', text: 'Enter a topic/idea or existing text first.' });
      return;
    }
    setGeneratingScript(true);
    setBanner(null);
    try {
      const res = await api('POST', '/narration/generate-script', {
        action,
        topic: effectiveTopic,
        sourceText: action === 'generate' ? undefined : scriptText || sourceText,
        selectedSection: action === 'rewrite_section' ? selectedSection || scriptText.split('\n\n')[0] : undefined,
        referenceText: referenceText.trim() || undefined,
        language,
        targetDurationSec,
        format,
        audience,
        tone,
        callToAction: callToAction.trim() || undefined,
        brandId,
        characterId,
      });

      const r = res.result;
      if (!title.trim()) setTitle(r.title || effectiveTopic.slice(0, 80));
      setScriptText(r.script);
      setIsApproved(false);
      setScenes(r.scenes || []);
      setLlmMeta({
        isLlmGenerated: r.isLlmGenerated,
        fallbackUsed: r.fallbackUsed,
        editedSinceGeneration: false,
        generationStatus: r.generationStatus,
        llmProvider: r.llmProvider,
        llmModel: r.llmModel,
        fallbackReason: r.fallbackReason,
        rejectionReason: r.rejectionReason,
        promptTokens: r.promptTokens,
        outputTokens: r.outputTokens,
        doneReason: r.doneReason,
        tokenBudgetUsed: r.tokenBudgetUsed,
        elapsedMs: r.elapsedMs,
        wordCount: r.wordCount,
        estimatedDurationSec: r.estimatedDurationSec,
        validation: r.validation,
      });
      setRagInfo({
        ragStatus: r.ragStatus,
        ragRelevance: r.ragRelevance,
        ragSources: r.ragSources || [],
        excludedRagSources: r.excludedRagSources || [],
      });
      const isRejectedOrTruncated = r.generationStatus === 'TRUNCATED' || r.generationStatus === 'REJECTED';
      setBanner({
        type: isRejectedOrTruncated ? 'error' : r.isLlmGenerated ? (r.validation && !r.validation.passed ? 'info' : 'success') : 'info',
        text: isRejectedOrTruncated
          ? `Script needs attention (${r.generationStatus}): ${r.validation?.warnings?.[0] || r.rejectionReason || 'Output was incomplete or failed language checks.'}`
          : r.isLlmGenerated
          ? r.validation && !r.validation.passed
            ? `Script generated with a note: ${r.validation.warnings[0]}`
            : `Script generated in ${(r.elapsedMs / 1000).toFixed(1)}s. Review and approve it in Step 2 before creating audio.`
          : `AI writer unavailable (${r.fallbackReason || 'offline'}). Showing a starter draft that you can edit freely.`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Script generation failed.' });
    } finally {
      setGeneratingScript(false);
    }
  };

  const persistCurrentProject = async (approvedOverride?: boolean): Promise<number | null> => {
    const effectiveTitle = title.trim() || topic.trim().slice(0, 80) || 'Untitled Narration';
    const effectiveTopic = topic.trim() || effectiveTitle;
    const approvedFlag = approvedOverride !== undefined ? approvedOverride : isApproved;
    const payload = {
      title: effectiveTitle,
      topic: effectiveTopic,
      brandId,
      characterId,
      sourceText: sourceText || null,
      referenceText: referenceText || null,
      language,
      targetDurationSec,
      format,
      audience,
      tone,
      callToAction: callToAction || null,
      generatedScript: scriptText || null,
      approvedScript: approvedFlag ? scriptText || null : null,
      isApproved: approvedFlag,
      scenes,
      llmProvider: llmMeta?.llmProvider || null,
      llmModel: llmMeta?.llmModel || null,
      llmMetadata: llmMeta || {},
      ragSources: ragInfo?.ragSources || [],
      ttsVoice: voiceId,
      ttsSpeed,
      audioMode,
    };

    if (activeProjectId) {
      const res = await api('PATCH', `/narration/projects/${activeProjectId}`, payload);
      return res.project.id;
    } else {
      const res = await api('POST', '/narration/projects', payload);
      setActiveProjectId(res.project.id);
      return res.project.id;
    }
  };

  const handleSaveProject = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const id = await persistCurrentProject();
      await loadAll();
      setBanner({ type: 'success', text: `Saved Narration Project #${id}.` });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to save project.' });
    } finally {
      setSaving(false);
    }
  };

  const handleApproveScript = async () => {
    if (!scriptText.trim()) {
      setBanner({ type: 'error', text: 'Cannot approve an empty script.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      setIsApproved(true);
      const id = await persistCurrentProject(true);
      await loadAll();
      setBanner({
        type: 'success',
        text: `Script approved and saved (Project #${id}). You can now generate offline spoken audio.`,
      });
    } catch (err: any) {
      setIsApproved(false);
      setBanner({ type: 'error', text: err?.message || 'Failed to approve script.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSynthesizeAudio = async () => {
    if (!isApproved && audioMode !== 'music_only') {
      setBanner({ type: 'error', text: 'Approve the script first before generating spoken audio.' });
      return;
    }
    setSynthesizingAudio(true);
    setBanner(null);
    try {
      const id = await persistCurrentProject(isApproved);
      if (!id) throw new Error('Could not resolve project id.');
      const res = await api('POST', `/narration/projects/${id}/synthesize`, {
        voiceId,
        speed: ttsSpeed,
        pauseMs,
        audioMode,
        normalizeAudio,
      });
      const p = res.project;
      setAudioResult({
        wavUrl: p.audioWavUrl,
        mp3Url: p.audioMp3Url,
        srtUrl: p.subtitleSrtUrl,
        durationSec: p.audioDurationSec,
        segments: p.segmentTimings || [],
        ttsEngine: p.ttsEngine,
        ttsVoice: p.ttsVoice,
      });
      await loadAll();
      setBanner({
        type: 'success',
        text: `Spoken audio is ready (${p.audioDurationSec}s). Play, download, or send it to Video Studio in Step 4.`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Audio synthesis failed.' });
    } finally {
      setSynthesizingAudio(false);
    }
  };

  const handleOpenProject = (p: any) => {
    setActiveProjectId(p.id);
    setTitle(p.title || '');
    setTopic(p.topic || '');
    setSourceText(p.sourceText || '');
    setReferenceText(p.referenceText || '');
    setLanguage(p.language || 'en');
    setTargetDurationSec(p.targetDurationSec || 60);
    setFormat(p.format || 'narration');
    setAudience(p.audience || '');
    setTone(p.tone || '');
    setCallToAction(p.callToAction || '');
    setScriptText(p.approvedScript || p.generatedScript || '');
    setIsApproved(Boolean(p.isApproved));
    setScenes(p.scenes || []);
    setLlmMeta(
      p.llmProvider || p.llmMetadata
        ? {
            isLlmGenerated: p.llmProvider === 'OLLAMA_LOCAL',
            llmProvider: p.llmProvider,
            llmModel: p.llmModel,
            ...(p.llmMetadata || {}),
          }
        : null
    );
    setRagInfo({ ragStatus: (p.ragSources || []).length > 0 ? 'RETRIEVED' : 'NO_RELEVANT_CONTEXT', ragSources: p.ragSources || [] });
    if (p.ttsVoice) setVoiceId(p.ttsVoice);
    setTtsSpeed(p.ttsSpeed || 1.0);
    setAudioMode(p.audioMode || 'narration_only');
    setAudioResult(
      p.audioWavUrl || p.audioMp3Url
        ? {
            wavUrl: p.audioWavUrl,
            mp3Url: p.audioMp3Url,
            srtUrl: p.subtitleSrtUrl,
            durationSec: p.audioDurationSec,
            segments: p.segmentTimings || [],
            ttsEngine: p.ttsEngine,
            ttsVoice: p.ttsVoice,
          }
        : null
    );
    setBanner({ type: 'info', text: `Loaded saved Narration Project #${p.id}: "${p.title}".` });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, position: 'relative' }}>
      <style>{`
        .btn:disabled {
          opacity: 0.4 !important;
          cursor: not-allowed !important;
          pointer-events: none !important;
          filter: grayscale(0.35);
        }
      `}</style>
      {isTaskInProgress && activeTaskLabel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Task in progress"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.65)',
            backdropFilter: 'blur(2px)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            role="status"
            aria-live="polite"
            style={{
              background: '#0d1322',
              border: '1px solid rgba(245, 158, 11, 0.6)',
              borderRadius: 12,
              padding: '20px 26px',
              maxWidth: 420,
              textAlign: 'center',
              color: '#fde68a',
              boxShadow: '0 16px 40px rgba(0,0,0,0.6)',
            }}
          >
            <div style={{ fontSize: 28, marginBottom: 8 }}>⏳</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>{activeTaskLabel}</div>
            <div style={{ fontSize: 12, color: '#cbd5e1' }}>
              Please wait — all buttons are locked until this task completes so no other action can override it.
            </div>
          </div>
        </div>
      )}
      <div className="card" style={{ padding: 20, border: '1px solid #1e293b', background: '#0d1322' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 22, color: '#f8fafc' }}>🎙️ Content &amp; Narration Studio</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: '#94a3b8' }}>
              Describe your narration, refine and approve the script, generate spoken audio &amp; subtitles, and send to Video Studio.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {caps?.adaptivePolicy?.mode && (
              <span
                className="badge"
                style={{
                  background: caps.adaptivePolicy.admitLocalLlm === false ? '#78350f' : '#1e293b',
                  color: caps.adaptivePolicy.admitLocalLlm === false ? '#fde68a' : '#93c5fd',
                }}
              >
                {caps.adaptivePolicy.mode} · {caps.adaptivePolicy.admissionState || 'READY'} · {caps.llmModel || 'qwen2.5:1.5b'}
              </span>
            )}
            <span className="badge" style={{ background: caps?.piper?.available ? '#064e3b' : '#78350f', color: caps?.piper?.available ? '#6ee7b7' : '#fde68a' }}>
              Piper TTS: {caps?.piper?.available ? `Ready (${caps.piper.installedVoices.length} voices)` : 'Unavailable'}
            </span>
            {activeProjectId && onUseInVideoStudio && (
              <button
                type="button"
                className="btn btn-gold"
                onClick={() => onUseInVideoStudio(activeProjectId, characterId)}
                disabled={isTaskInProgress || (!audioResult?.wavUrl && !audioResult?.mp3Url)}
                title={audioResult ? 'Pass approved narration, audio, and SRT to Video Studio' : 'Generate audio first'}
              >
                📹 Use in Video Studio →
              </button>
            )}
          </div>
        </div>
      </div>

      {isTaskInProgress && activeTaskLabel && (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 13,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fde68a',
          }}
        >
          <span aria-hidden="true">⏳</span>
          <span>{activeTaskLabel} Actions are temporarily locked so another task cannot override this run.</span>
        </div>
      )}

      {caps?.adaptivePolicy?.admitLocalLlm === false && (caps.adaptivePolicy.userFriendlySummary || caps.adaptivePolicy.admissionBlockReason) && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 12,
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.4)',
            color: '#fde68a',
          }}
        >
          <b>Graceful Low-Resource Mode:</b> {caps.adaptivePolicy.userFriendlySummary || caps.adaptivePolicy.admissionBlockReason}
        </div>
      )}

      {banner && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 13,
            border: `1px solid ${banner.type === 'error' ? '#ef4444' : banner.type === 'success' ? '#10b981' : '#38bdf8'}`,
            background: banner.type === 'error' ? 'rgba(239,68,68,0.12)' : banner.type === 'success' ? 'rgba(16,185,129,0.12)' : 'rgba(56,189,248,0.12)',
            color: '#f1f5f9',
          }}
        >
          {banner.text}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 18 }}>
        {/* Left Column: Step 1 — Describe your narration */}
        <div className="card" style={{ padding: 20, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Step 1 — Describe your narration</h3>

          <label style={{ fontSize: 12, color: '#cbd5e1' }}>
            Project Title
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g., Rising From Failure (60s)" />
          </label>

          <label style={{ fontSize: 12, color: '#cbd5e1' }}>
            Topic, Idea, or Instruction *
            <textarea className="input" rows={3} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Create a 60-second motivational narration about overcoming failure." />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Language
              <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                {registryLanguages.length > 0 ? (
                  <>
                    <optgroup label="Indian Languages">
                      {registryLanguages
                        .filter((l: any) => l.region === 'indian')
                        .map((l: any) => (
                          <option key={l.code} value={l.code}>
                            {l.nativeName === l.commonName ? l.commonName : `${l.commonName} — ${l.nativeName}`} ({l.code}) [{l.scriptStatus === 'SCRIPT_GENERATION_UNVERIFIED' ? 'Unverified' : l.scriptGenerationReady ? 'Script Ready' : 'Not Implemented'}]
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="International Languages">
                      {registryLanguages
                        .filter((l: any) => l.region === 'international')
                        .map((l: any) => (
                          <option key={l.code} value={l.code}>
                            {l.nativeName === l.commonName ? l.commonName : `${l.commonName} — ${l.nativeName}`} ({l.code}) [{l.scriptStatus === 'SCRIPT_GENERATION_UNVERIFIED' ? 'Unverified' : l.scriptGenerationReady ? 'Script Ready' : 'Not Implemented'}]
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Legacy Mixed">
                      {registryLanguages
                        .filter((l: any) => l.region === 'mixed')
                        .map((l: any) => (
                          <option key={l.code} value={l.code}>
                            {l.commonName} ({l.code})
                          </option>
                        ))}
                    </optgroup>
                  </>
                ) : (
                  <>
                    <option value="en">English (en)</option>
                    <option value="bn">Bengali — বাংলা (bn)</option>
                  </>
                )}
              </select>
            </label>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Target Duration (sec)
              <input className="input" type="number" min={15} max={300} value={targetDurationSec} onChange={(e) => setTargetDurationSec(Number(e.target.value) || 60)} />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Tone &amp; Style
              <input className="input" value={tone} onChange={(e) => setTone(e.target.value)} placeholder="emotional storytelling" />
            </label>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Character / Narrator Context
              <select className="input" value={characterId ?? ''} onChange={(e) => setCharacterId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">None (General Narrator)</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          </div>

          {brands.length > 0 && (
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Brand Context (Optional)
              <select className="input" value={brandId ?? ''} onChange={(e) => setBrandId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">None (General Topic)</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
          )}

          <label style={{ fontSize: 12, color: '#cbd5e1' }}>
            Optional Reference Material
            <textarea className="input" rows={2} value={referenceText} onChange={(e) => setReferenceText(e.target.value)} placeholder="Paste notes, facts, or background details to include..." />
          </label>

          <label style={{ fontSize: 12, color: '#cbd5e1' }}>
            Existing Text to Transform (Optional)
            <textarea className="input" rows={2} value={sourceText} onChange={(e) => setSourceText(e.target.value)} placeholder="Paste an existing draft or article to turn into narration..." />
          </label>

          {selectedLangEntry && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                fontSize: 11,
                background: selectedLangEntry.scriptGenerationReady ? 'rgba(56,189,248,0.08)' : 'rgba(245,158,11,0.12)',
                border: `1px solid ${selectedLangEntry.scriptGenerationReady ? 'rgba(56,189,248,0.28)' : 'rgba(245,158,11,0.4)'}`,
                color: selectedLangEntry.scriptGenerationReady ? '#bae6fd' : '#fde68a',
              }}
            >
              <div>
                <strong>{selectedLangEntry.commonName} ({selectedLangEntry.code})</strong> ·{' '}
                {selectedLangEntry.scriptStatus === 'SCRIPT_GENERATION_AVAILABLE'
                  ? 'Verified (Office M1)'
                  : selectedLangEntry.scriptStatus === 'SCRIPT_GENERATION_UNVERIFIED'
                  ? 'Unverified (Experimental — native review required)'
                  : 'Not Implemented'}{' '}
                · Script: <b>{selectedLangEntry.scriptStatus}</b> · TTS: <b>{selectedLangEntry.ttsStatus}</b> · Subtitles: <b>{selectedLangEntry.subtitleStatus}</b>
                {selectedLangEntry.direction === 'rtl' && ' · RTL'}
              </div>
              {!selectedLangEntry.scriptGenerationReady && (
                <div style={{ marginTop: 4 }}>
                  {selectedLangEntry.unavailableReason || 'Script generation is not implemented for this language yet. No silent fallback will be used.'}
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-gold" disabled={isTaskInProgress || !isSelectedLanguageSupportedForScript} onClick={() => handleScriptAction('generate')}>
              {generatingScript ? 'Generating...' : '✨ Generate Script'}
            </button>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !isSelectedLanguageSupportedForScript || !sourceText.trim()} onClick={() => handleScriptAction('transform')}>
              Transform Existing Text
            </button>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !isSelectedLanguageSupportedForScript || !scriptText.trim()} onClick={() => handleScriptAction('generate')}>
              Regenerate
            </button>
          </div>

          {/* Saved Knowledge Status Display */}
          {ragInfo && (
            <div style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontWeight: 700, color: ragInfo.ragSources.length > 0 ? '#6ee7b7' : '#94a3b8' }}>
                {ragInfo.ragSources.length > 0
                  ? `Relevant saved knowledge used (${ragInfo.ragSources.length} source${ragInfo.ragSources.length === 1 ? '' : 's'}).`
                  : ragInfo.ragStatus === 'UNAVAILABLE'
                  ? 'Knowledge retrieval unavailable; generated without saved knowledge.'
                  : 'No relevant saved knowledge found; generated from your brief.'}
              </div>
              {Array.isArray(ragInfo.excludedRagSources) && ragInfo.excludedRagSources.length > 0 && (
                <div style={{ color: '#fbbf24', fontSize: 11 }}>
                  {ragInfo.excludedRagSources.length} unrelated saved source{ragInfo.excludedRagSources.length === 1 ? '' : 's'} excluded.
                </div>
              )}
              {(ragInfo.ragSources.length > 0 || (ragInfo.excludedRagSources && ragInfo.excludedRagSources.length > 0)) && (
                <details style={{ marginTop: 2 }}>
                  <summary style={{ cursor: 'pointer', color: '#93c5fd', fontSize: 11 }}>
                    Inspect knowledge sources ({ragInfo.ragSources.length} used, {ragInfo.excludedRagSources?.length || 0} excluded)
                  </summary>
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {ragInfo.ragSources.map((s, idx) => (
                      <div key={`inc-${idx}`} style={{ paddingTop: 6, borderTop: '1px solid #1e293b', color: '#cbd5e1' }}>
                        <span style={{ color: '#6ee7b7', fontWeight: 700 }}>[Used]</span> {s.title}
                      </div>
                    ))}
                    {(ragInfo.excludedRagSources || []).map((s, idx) => (
                      <div key={`exc-${idx}`} style={{ paddingTop: 6, borderTop: '1px solid #1e293b', color: '#94a3b8' }}>
                        <span style={{ color: '#fbbf24', fontWeight: 700 }}>[Excluded — not relevant]</span> {s.title}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Step 2 — Generate and edit your script + Step 3 — Generate spoken audio */}
        <div className="card" style={{ padding: 20, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {(() => {
            const liveWords = scriptText.trim() ? scriptText.trim().split(/\s+/).filter(Boolean).length : 0;
            const wpm = language === 'en' ? 135 : language === 'bn' ? 128 : 140;
            const liveEstSec = liveWords > 0 ? Math.max(3, Math.round((liveWords / wpm) * 60)) : 0;
            const minTarget = Math.max(18, Math.round((targetDurationSec / 60) * (language === 'en' ? 125 : 105)));
            const maxTarget = Math.max(minTarget + 10, Math.round((targetDurationSec / 60) * (language === 'en' ? 145 : 130)));
            const withinTarget = liveWords > 0 && liveWords >= minTarget && liveWords <= maxTarget;
            const contentOk = llmMeta?.validation?.contentAcceptable !== false;
            const languagePassed = llmMeta?.validation?.language?.passed !== false;
            const genStatus = llmMeta?.generationStatus;
            const isBadGen = genStatus === 'TRUNCATED' || genStatus === 'REJECTED' || !languagePassed;
            return (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Step 2 — Generate and edit your script</h3>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    {scriptText.trim() && (
                      <span className="badge" style={{ background: isApproved ? '#064e3b' : '#1e293b', color: isApproved ? '#6ee7b7' : '#cbd5e1', fontSize: 11 }}>
                        {isApproved ? '✓ Approved for Audio' : 'Needs Approval'}
                      </span>
                    )}
                    {llmMeta && (
                      <span
                        className="badge"
                        style={{
                          background: isBadGen ? '#7f1d1d' : llmMeta.isLlmGenerated ? '#1e3a8a' : '#78350f',
                          color: '#e2e8f0',
                          fontSize: 11,
                        }}
                      >
                        {isBadGen
                          ? genStatus === 'TRUNCATED'
                            ? 'Truncated — Edit or Regenerate'
                            : 'Rejected — Review Warnings'
                          : llmMeta.editedSinceGeneration
                          ? llmMeta.isLlmGenerated
                            ? `Edited Manually (from ${llmMeta.llmModel || 'Local LLM'})`
                            : 'Edited Manually (from Starter Draft)'
                          : llmMeta.isLlmGenerated
                          ? `AI (${llmMeta.llmModel || 'Local LLM'})`
                          : 'Starter Draft (Fallback)'}
                      </span>
                    )}
                  </div>
                </div>

                {liveWords > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, fontSize: 12, color: '#cbd5e1', background: '#090d16', padding: '10px 12px', borderRadius: 6, border: '1px solid #1e293b' }}>
                    <div>Language: <b>{selectedLangEntry ? `${selectedLangEntry.commonName} (${selectedLangEntry.code})` : language}</b></div>
                    <div>Requested: <b>{targetDurationSec}s</b></div>
                    <div>Words: <b>{liveWords}</b> <span style={{ color: '#94a3b8' }}>(target {minTarget}–{maxTarget})</span></div>
                    <div>Est. speaking: <b>~{liveEstSec}s</b>{language === 'bn' ? ' (provisional)' : ''}</div>
                    <div style={{ color: withinTarget ? '#6ee7b7' : '#fbbf24', fontWeight: 700 }}>
                      {withinTarget
                        ? '✓ Duration within target'
                        : liveWords < minTarget
                        ? '⚠ Shorter than target'
                        : '⚠ Longer than target'}
                    </div>
                  </div>
                )}

                {llmMeta && (!contentOk || !withinTarget || isBadGen || llmMeta.editedSinceGeneration) && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: isBadGen ? 'rgba(239,68,68,0.12)' : 'rgba(245,158,11,0.12)',
                      border: `1px solid ${isBadGen ? '#ef4444' : '#f59e0b'}`,
                      color: isBadGen ? '#fecaca' : '#fde68a',
                      fontSize: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div>
                      <b>Script Check:</b>{' '}
                      {contentOk && !isBadGen
                        ? '✓ Clean spoken script'
                        : (llmMeta.validation?.warnings || []).filter((w: string) => !w.includes('target')).join(' ') ||
                          llmMeta.rejectionReason ||
                          'Please edit or regenerate before approving.'}
                    </div>
                    {!withinTarget && (
                      <div>
                        <b>Duration Note:</b> Script is {liveWords} words (target {minTarget}–{maxTarget} for {targetDurationSec}s). Use Shorten/Expand or adjust Speech Speed in Step 3.
                      </div>
                    )}
                    {llmMeta && (
                      <details style={{ marginTop: 2 }}>
                        <summary style={{ cursor: 'pointer', color: '#93c5fd', fontSize: 11 }}>
                          {llmMeta.editedSinceGeneration
                            ? 'Historical details from previous generation (script edited since generation)'
                            : 'Technical generation details'}
                        </summary>
                        <div style={{ marginTop: 4, fontSize: 11, color: '#cbd5e1' }}>
                          {llmMeta.editedSinceGeneration ? 'Prior generation: ' : ''}
                          Provider: {llmMeta.llmProvider || 'unknown'} · Model: {llmMeta.llmModel || 'none'} · Status: {llmMeta.generationStatus || 'unknown'}
                          {typeof llmMeta.outputTokens === 'number'
                            ? ` · Output tokens (prior gen): ${llmMeta.outputTokens}`
                            : ''}
                          {llmMeta.tokenBudgetUsed ? ` / ${llmMeta.tokenBudgetUsed} budget` : ''}
                          {llmMeta.doneReason ? ` · Stop reason: ${llmMeta.doneReason}` : ''}
                          {llmMeta.languageProfileVersion ? ` · Profile: ${llmMeta.languageProfileVersion}` : ''}
                          {Array.isArray(llmMeta.appliedRuleIds) ? ` · Applied learning rules: ${llmMeta.appliedRuleIds.length}` : ''}
                          {typeof llmMeta.elapsedMs === 'number' ? ` · ${(llmMeta.elapsedMs / 1000).toFixed(1)}s` : ''}
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </>
            );
          })()}

          <textarea
            className="input"
            rows={9}
            value={scriptText}
            onChange={(e) => {
              setScriptText(e.target.value);
              setIsApproved(false);
              setLlmMeta((prev) =>
                prev
                  ? {
                      ...prev,
                      editedSinceGeneration: true,
                      doneReason: undefined,
                      generationStatus: prev.generationStatus === 'TRUNCATED' ? 'LLM_SUCCESS' : prev.generationStatus,
                      validation: prev.validation ? { ...prev.validation, truncated: false } : prev.validation,
                    }
                  : prev
              );
            }}
            placeholder="Generated narration script will appear here. Edit freely, then click Approve Script."
          />

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !scriptText.trim()} onClick={() => handleScriptAction('shorten')} style={{ fontSize: 12 }}>
              Shorten
            </button>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !scriptText.trim()} onClick={() => handleScriptAction('expand')} style={{ fontSize: 12 }}>
              Expand
            </button>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !scriptText.trim()} onClick={() => handleScriptAction('change_tone')} style={{ fontSize: 12 }}>
              Change Tone
            </button>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !scriptText.trim()} onClick={() => handleScriptAction('rewrite_section')} style={{ fontSize: 12 }}>
              Rewrite Opening
            </button>
            <button type="button" className="btn btn-outline" disabled={isTaskInProgress || !scriptText.trim()} onClick={handleSaveProject} style={{ fontSize: 12 }}>
              {saving ? 'Saving...' : 'Save Draft'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!scriptText.trim()}
              onClick={() => {
                const blob = new Blob([scriptText], { type: 'text/plain;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${(title || 'narration_script').replace(/[^a-z0-9_-]+/gi, '_')}_${language}.txt`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              style={{ fontSize: 12 }}
            >
              Export Script (.txt)
            </button>
            <button
              type="button"
              className="btn btn-gold"
              disabled={
                isTaskInProgress ||
                !scriptText.trim() ||
                llmMeta?.generationStatus === 'TRUNCATED' ||
                llmMeta?.generationStatus === 'REJECTED' ||
                llmMeta?.validation?.language?.passed === false
              }
              title={
                llmMeta?.generationStatus === 'TRUNCATED' ||
                llmMeta?.generationStatus === 'REJECTED' ||
                llmMeta?.validation?.language?.passed === false
                  ? 'Blocked: script was truncated or failed native-language quality check. Edit or regenerate first.'
                  : 'Approve script for spoken audio generation'
              }
              onClick={handleApproveScript}
              style={{ fontSize: 12 }}
            >
              {isApproved ? '✓ Approved' : 'Approve Script'}
            </button>
          </div>

          <hr style={{ borderColor: '#1e293b', margin: '4px 0' }} />

          <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Step 3 — Generate spoken audio</h3>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
            {availableLanguageVoices.length > 1 && (
              <label style={{ fontSize: 12, color: '#cbd5e1' }}>
                Narrator Presentation
                <select className="input" value={narratorPresentation} onChange={(e) => setNarratorPresentation(e.target.value as any)}>
                  <option value="any">Any Installed Voice</option>
                  <option value="female">Female Narrator</option>
                  <option value="male">Male Narrator</option>
                </select>
              </label>
            )}
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Voice ({language === 'bn' ? 'Bengali' : language === 'en' ? 'English' : 'English / Bengali'})
              <select className="input" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} disabled={selectableVoices.length === 0}>
                {selectableVoices.length === 0 ? (
                  <option value="">No installed voice for {language}</option>
                ) : (
                  selectableVoices.map((v: any) => (
                    <option key={v.id} value={v.id}>{v.label}</option>
                  ))
                )}
              </select>
            </label>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Audio Mode
              <select className="input" value={audioMode} onChange={(e) => setAudioMode(e.target.value as any)}>
                <option value="narration_only">Spoken Narration Only</option>
                <option value="narration_and_music">Narration + Background Music</option>
                <option value="music_only">Background Music Only</option>
              </select>
            </label>
          </div>
          {availableLanguageVoices.length === 1 && (
            <div style={{ fontSize: 11, color: '#94a3b8' }}>
              One installed voice is available for {language === 'bn' ? 'Bengali' : 'English'}: <b>{availableLanguageVoices[0].label}</b>.
            </div>
          )}
          {presentationUnavailableNote && (
            <div style={{ fontSize: 11, color: '#fbbf24' }}>{presentationUnavailableNote}</div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Speech Speed ({ttsSpeed}x)
              <input className="input" type="number" step={0.05} min={0.65} max={1.6} value={ttsSpeed} onChange={(e) => setTtsSpeed(Number(e.target.value) || 1.0)} />
            </label>
            <label style={{ fontSize: 12, color: '#cbd5e1' }}>
              Sentence Pause (ms)
              <input className="input" type="number" step={50} min={0} max={2000} value={pauseMs} onChange={(e) => setPauseMs(Number(e.target.value) || 350)} />
            </label>
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>
            Tip: 0.90x–1.10x adjusts audio length naturally without distorting speech.
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#cbd5e1', cursor: isTaskInProgress ? 'not-allowed' : 'pointer' }}>
            <input
              type="checkbox"
              checked={normalizeAudio}
              disabled={isTaskInProgress}
              onChange={(e) => setNormalizeAudio(e.target.checked)}
              style={{ width: 'auto', minWidth: 16, height: 16, margin: 0, flexShrink: 0 }}
            />
            <span style={{ color: '#cbd5e1', lineHeight: 1.4 }}>
              Normalize audio volume &amp; apply smooth fade-in/out
            </span>
          </label>

          <button
            type="button"
            className="btn btn-gold"
            disabled={isTaskInProgress || (!isApproved && audioMode !== 'music_only')}
            onClick={handleSynthesizeAudio}
          >
            {synthesizingAudio ? 'Generating Spoken Audio...' : '🔊 Generate Spoken Audio'}
          </button>

          {!isApproved && audioMode !== 'music_only' && (
            <div style={{ fontSize: 11, color: '#94a3b8' }}>
              Approve your script in Step 2 to enable spoken audio generation.
            </div>
          )}

          {audioResult && (
            <div style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #10b981', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h4 style={{ margin: 0, fontSize: 14, color: '#6ee7b7' }}>
                  Step 4 — Review and use the result
                </h4>
                {typeof audioResult.durationSec === 'number' && (
                  <span style={{ fontSize: 12, color: Math.abs(audioResult.durationSec - targetDurationSec) <= Math.max(6, Math.round(targetDurationSec * 0.18)) ? '#6ee7b7' : '#fbbf24', fontWeight: 700 }}>
                    Actual audio: {audioResult.durationSec}s (Requested: {targetDurationSec}s)
                  </span>
                )}
              </div>
              <audio controls src={audioResult.mp3Url || audioResult.wavUrl || undefined} style={{ width: '100%' }} />
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
                {audioResult.wavUrl && <a href={audioResult.wavUrl} download style={{ color: '#38bdf8' }}>⬇ Download WAV</a>}
                {audioResult.mp3Url && <a href={audioResult.mp3Url} download style={{ color: '#38bdf8' }}>⬇ Download MP3</a>}
                {audioResult.srtUrl && <a href={audioResult.srtUrl} download style={{ color: '#fbbf24' }}>⬇ Download SRT Subtitles</a>}
                {onUseInVideoStudio && activeProjectId && (
                  <button type="button" className="btn btn-gold" style={{ fontSize: 11, padding: '4px 10px' }} onClick={() => onUseInVideoStudio(activeProjectId, characterId)}>
                    Use in Video Studio →
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Saved Narration Projects */}
      <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 15, color: '#f8fafc' }}>Saved Narration Projects ({projects.length})</h3>
        {projects.length === 0 ? (
          <div style={{ fontSize: 12, color: '#94a3b8' }}>No saved narration projects yet.</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
            {projects.map((p) => (
              <div key={p.id} style={{ padding: 10, borderRadius: 8, border: '1px solid #1e293b', background: '#090d16', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>{p.title}</div>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>
                  #{p.id} · {p.language.toUpperCase()} · {p.status} {p.audioDurationSec ? `· ${p.audioDurationSec}s` : ''}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-outline" onClick={() => handleOpenProject(p)} style={{ fontSize: 11, padding: '4px 8px' }}>
                    Open / Play
                  </button>
                  {onUseInVideoStudio && (p.audioWavUrl || p.audioMp3Url) && (
                    <button type="button" className="btn btn-gold" onClick={() => onUseInVideoStudio(p.id, p.characterId)} style={{ fontSize: 11, padding: '4px 8px' }}>
                      Video Studio →
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
