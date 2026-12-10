import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuravoCapabilities, getFeatureGate } from './product_views';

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
  const text = await r.text();
  if (!r.ok) throw new Error(text || `HTTP ${r.status}`);
  return text;
};

const triggerDownload = async (url: string, filename: string) => {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(blobUrl);
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
};

function parseJsonSafe<T>(val: any, fallback: T): T {
  if (val == null) return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function formatDate(iso?: string): string {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function PortraitImage({
  src,
  alt,
  style,
}: {
  src: string;
  alt: string;
  style?: React.CSSProperties;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (!src || broken) {
    return (
      <div
        style={{
          ...style,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0f172a',
          color: '#64748b',
          fontSize: 12,
          padding: 12,
          textAlign: 'center',
        }}
      >
        <span style={{ fontSize: 24, marginBottom: 4 }}>🖼️</span>
        <span>Portrait asset unavailable</span>
      </div>
    );
  }

  return <img src={src} alt={alt} onError={() => setBroken(true)} style={style} />;
}

const REGION_PRESETS: Record<
  string,
  { personality: string; appearance: string; clothingStyle: string; voiceStyle: string; visualPrompt: string }
> = {
  'South Asian / Indian': {
    personality: 'Warm, articulate, confident, curious',
    appearance: 'Young South Asian woman, dark wavy hair, warm brown eyes, natural skin texture',
    clothingStyle: 'Practical forest-green jacket over neutral studio top',
    voiceStyle: 'Expressive, clear, rhythmic',
    visualPrompt: 'Photorealistic 85mm studio portrait, natural lighting, neutral background',
  },
  'East Asian': {
    personality: 'Calm, observant, composed, expressive',
    appearance: 'Young East Asian adult, sleek dark hair, expressive dark eyes, soft natural skin',
    clothingStyle: 'Tailored minimalist slate blazer',
    voiceStyle: 'Measured, crisp, warm',
    visualPrompt: 'Photorealistic 85mm studio portrait, soft key light, clean studio backdrop',
  },
  'Western / American': {
    personality: 'Energetic, approachable, witty, confident',
    appearance: 'Young adult, textured chestnut hair, clear hazel eyes, natural freckles',
    clothingStyle: 'Casual denim jacket over cream tee',
    voiceStyle: 'Clear, conversational, upbeat',
    visualPrompt: 'Photorealistic 85mm studio portrait, natural window light, neutral backdrop',
  },
  'European / Modern Stage': {
    personality: 'Poised, thoughtful, creative, articulate',
    appearance: 'Young European adult, wavy dark blonde hair, grey-blue eyes, natural skin',
    clothingStyle: 'Structured charcoal turtleneck',
    voiceStyle: 'Warm, resonant, steady',
    visualPrompt: 'Photorealistic 85mm editorial portrait, balanced studio lighting',
  },
};

export function CharactersStudio({
  brands,
  onAnimateCharacter,
  onCreateVideo,
}: {
  brands: Row[];
  onAnimateCharacter?: (char: Row) => void;
  onCreateVideo?: (characterId: number) => void;
}) {
  const { caps, capError } = useAuravoCapabilities();
  const sdxlGate = getFeatureGate(caps, 'localSdxlPortraitGeneration');
  const vectorGate = getFeatureGate(caps, 'vectorCharacterGeneration');

  const [selectedBrandId, setSelectedBrandId] = useState<number>(brands[0]?.id || 0);
  const [characters, setCharacters] = useState<Row[]>([]);
  const [archetypes, setArchetypes] = useState<any[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  // Selection, detail & comparison
  const [selectedCharacterId, setSelectedCharacterId] = useState<number | null>(null);
  const [detailCharacter, setDetailCharacter] = useState<Row | null>(null);
  const [editingDetail, setEditingDetail] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [compareIds, setCompareIds] = useState<[number | null, number | null]>([null, null]);
  const [showCompareModal, setShowCompareModal] = useState(false);

  // Search / filter
  const [searchQuery, setSearchQuery] = useState('');
  const [modelFilter, setModelFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'name'>('newest');

  // Creation & preview state
  const [selectedRegion, setSelectedRegion] = useState('South Asian / Indian');
  const [name, setName] = useState('');
  const [role, setRole] = useState('Fictional Presenter');
  const [age, setAge] = useState(25);
  const [naturalDescription, setNaturalDescription] = useState('');
  const [appearance, setAppearance] = useState(REGION_PRESETS['South Asian / Indian'].appearance);
  const [clothingStyle, setClothingStyle] = useState(REGION_PRESETS['South Asian / Indian'].clothingStyle);
  const [personality, setPersonality] = useState(REGION_PRESETS['South Asian / Indian'].personality);
  const [voiceStyle, setVoiceStyle] = useState(REGION_PRESETS['South Asian / Indian'].voiceStyle);
  const [visualPrompt, setVisualPrompt] = useState(REGION_PRESETS['South Asian / Indian'].visualPrompt);
  const [negativePrompt, setNegativePrompt] = useState(
    'blurry, distorted, bad anatomy, deformed eyes, extra limbs, low resolution',
  );
  const [seed, setSeed] = useState<number>(505);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<any | null>(null);
  const [comfyJob, setComfyJob] = useState<any | null>(null);
  const [cancellingComfyJob, setCancellingComfyJob] = useState(false);
  const [savingChar, setSavingChar] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [authRole, setAuthRole] = useState<string | null>(null);
  const [evalConfirmed, setEvalConfirmed] = useState(false);
  const [evalPurpose, setEvalPurpose] = useState('Internal developer SDXL portrait quality & anatomy evaluation');

  useEffect(() => {
    api('GET', '/auth/me')
      .then((me: any) => setAuthRole(me?.role || null))
      .catch(() => setAuthRole(null));
  }, []);

  useEffect(() => {
    if (brands.length > 0 && !selectedBrandId) {
      setSelectedBrandId(brands[0].id);
    }
  }, [brands, selectedBrandId]);

  const loadLibrary = async () => {
    if (!selectedBrandId) {
      setLoadingLibrary(false);
      return;
    }
    setLoadingLibrary(true);
    setLibraryError(null);
    try {
      const [charsRes, arcRes] = await Promise.all([
        api('GET', `/characters?brandId=${selectedBrandId}`),
        api('GET', '/characters/archetypes').catch(() => []),
      ]);
      const list = Array.isArray(charsRes) ? charsRes : [];
      setCharacters(list);
      setArchetypes(Array.isArray(arcRes) ? arcRes : []);
      if (list.length > 0 && !list.some((c) => c.id === selectedCharacterId)) {
        setSelectedCharacterId(list[0].id);
      }
      if (list.length >= 2 && !compareIds[0] && !compareIds[1]) {
        setCompareIds([list[0].id, list[1].id]);
      }
    } catch (err: any) {
      setLibraryError(err?.message || 'Failed to load Character Library.');
    } finally {
      setLoadingLibrary(false);
    }
  };

  useEffect(() => {
    loadLibrary();
  }, [selectedBrandId]);

  // Escape closes open modals
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDetailCharacter(null);
        setShowCompareModal(false);
        setEditingDetail(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectedCharacter = useMemo(
    () => characters.find((c) => c.id === selectedCharacterId) || null,
    [characters, selectedCharacterId],
  );

  const availableModels = useMemo(() => {
    const set = new Set<string>();
    for (const c of characters) {
      if (c.generationModel) set.add(c.generationModel);
    }
    return Array.from(set);
  }, [characters]);

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = characters.filter((c) => {
      if (modelFilter !== 'ALL' && c.generationModel !== modelFilter) return false;
      if (!q) return true;
      const hay = `${c.name || ''} ${c.description || ''} ${c.appearance || ''} ${c.clothingStyle || ''} ${c.generationModel || ''}`.toLowerCase();
      return hay.includes(q);
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      return Number(b.id) - Number(a.id);
    });
  }, [characters, searchQuery, modelFilter, sortBy]);

  const applyRegionPreset = (r: string) => {
    setSelectedRegion(r);
    const p = REGION_PRESETS[r];
    if (p) {
      setAppearance(p.appearance);
      setClothingStyle(p.clothingStyle);
      setPersonality(p.personality);
      setVoiceStyle(p.voiceStyle);
      setVisualPrompt(p.visualPrompt);
    }
  };

  const handleGeneratePreview = async () => {
    if (!sdxlGate.allowed) {
      setPreviewError(sdxlGate.reason || 'Local SDXL preview is unavailable on this machine.');
      return;
    }
    if (!name.trim()) {
      setPreviewError('Please enter a character name before generating a preview.');
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setStatusBanner(null);
    try {
      const promptText = naturalDescription.trim()
        ? `${naturalDescription.trim()}, ${visualPrompt}`
        : `Portrait of ${name.trim()}, ${appearance}, wearing ${clothingStyle}. ${visualPrompt}`;
      const res = await api('POST', '/characters/preview-portrait', {
        name: name.trim(),
        role,
        region: selectedRegion,
        appearance,
        clothingStyle,
        visualPrompt: promptText,
        negativePrompt,
        seed,
      });
      setPreviewUrl(res.previewImageUrl || res.portraitUrl);
      setPreviewMeta(res);
      setStatusBanner({ type: 'success', text: `Preview generated for "${name.trim()}" (Seed: ${res.seed}).` });
    } catch (err: any) {
      setPreviewError(err?.message || 'Portrait preview failed.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleGenerateEvaluationPreview = async () => {
    if (!name.trim()) {
      setPreviewError('Please enter a character name before generating an evaluation preview.');
      return;
    }
    if (!evalConfirmed || evalPurpose.trim().length < 10) {
      setPreviewError('Evaluation mode requires explicit admin confirmation and a purpose (>= 10 characters).');
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setStatusBanner(null);
    try {
      const promptText = naturalDescription.trim()
        ? `${naturalDescription.trim()}, ${visualPrompt}`
        : `Portrait of ${name.trim()}, ${appearance}, wearing ${clothingStyle}. ${visualPrompt}`;
      const res = await api('POST', '/characters/preview-portrait', {
        name: name.trim(),
        role,
        region: selectedRegion,
        appearance,
        clothingStyle,
        visualPrompt: promptText,
        negativePrompt,
        seed,
        evaluationOnly: true,
        evaluationConfirmed: true,
        evaluationPurpose: evalPurpose.trim(),
      });
      setPreviewUrl(res.previewImageUrl || res.portraitUrl);
      setPreviewMeta(res);
      setStatusBanner({
        type: 'info',
        text: `Evaluation-only preview generated for "${name.trim()}" (Seed: ${res.seed}). Not approved for commercial distribution.`,
      });
    } catch (err: any) {
      setPreviewError(err?.message || 'Evaluation-only SDXL preview failed.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const pollComfyJobUntilTerminal = async (jobId: string) => {
    setPreviewLoading(true);
    let consecutiveNetErrors = 0;
    let currentJob: any = null;

    try {
      while (true) {
        try {
          const pollRes = await api('GET', `/characters/comfyui/jobs/${encodeURIComponent(jobId)}`);
          consecutiveNetErrors = 0;
          currentJob = pollRes.job;
          setComfyJob(currentJob);

          if (!currentJob || (currentJob.state !== 'QUEUED' && currentJob.state !== 'PREPARING' && currentJob.state !== 'RUNNING')) {
            break;
          }
        } catch (pollErr: any) {
          consecutiveNetErrors += 1;
          if (consecutiveNetErrors >= 5) {
            setPreviewError(
              `Network disconnection while polling ComfyUI job (${pollErr?.message || 'connection lost'}). Refresh or retry once reconnected.`
            );
            return;
          }
        }
        await new Promise((r) => setTimeout(r, 700));
      }

      try {
        sessionStorage.removeItem('auravo_active_comfy_job');
      } catch {}

      if (currentJob?.state === 'COMPLETED' && currentJob.result) {
        setPreviewUrl(currentJob.result.imageUrl);
        setPreviewMeta(currentJob.result);
        setStatusBanner({
          type: 'success',
          text: `ComfyUI job completed (v${currentJob.workflowVersion}, Seed: ${currentJob.result.seed}).`,
        });
      } else if (currentJob?.state === 'FAILED') {
        setPreviewError(`${currentJob.errorCode || 'FAILED'}: ${currentJob.errorMessage || 'ComfyUI generation failed.'}`);
      } else if (currentJob?.state === 'CANCELLED') {
        setStatusBanner({
          type: 'info',
          text: `ComfyUI generation cancelled (${currentJob.workerInterruptionStatus || 'CANCELLED'}).`,
        });
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  // Recover active ComfyUI job after browser refresh
  useEffect(() => {
    try {
      const savedJobId = sessionStorage.getItem('auravo_active_comfy_job');
      if (savedJobId) {
        pollComfyJobUntilTerminal(savedJobId);
      }
    } catch {}
  }, []);

  // Load latest persisted ComfyUI job when reopening a character
  useEffect(() => {
    if (!selectedCharacterId) return;
    let cancelled = false;
    api('GET', `/characters/comfyui/jobs?characterId=${selectedCharacterId}`)
      .then((res) => {
        if (cancelled || !Array.isArray(res?.jobs) || res.jobs.length === 0) return;
        const latest = res.jobs[0];
        setComfyJob(latest);
        if (latest.state === 'QUEUED' || latest.state === 'PREPARING' || latest.state === 'RUNNING') {
          try { sessionStorage.setItem('auravo_active_comfy_job', latest.jobId); } catch {}
          pollComfyJobUntilTerminal(latest.jobId);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedCharacterId]);

  const handleGenerateComfyUIPortrait = async () => {
    if (previewLoading) return;
    if (!name.trim()) {
      setPreviewError('Please enter a character name before starting a ComfyUI job.');
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setStatusBanner(null);
    try {
      const promptText = naturalDescription.trim()
        ? `${naturalDescription.trim()}, ${visualPrompt}`
        : `Portrait of ${name.trim()}, ${appearance}, wearing ${clothingStyle}. ${visualPrompt}`;

      const generationRequestId = `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const startRes = await api('POST', '/characters/comfyui/jobs', {
        characterId: selectedCharacterId || undefined,
        generationRequestId,
        name: name.trim(),
        templateId: 'sdxl_portrait_v1',
        prompt: promptText,
        negativePrompt,
        width: 1024,
        height: 1024,
        seed,
      });

      const currentJob = startRes.job;
      setComfyJob(currentJob);
      try {
        sessionStorage.setItem('auravo_active_comfy_job', currentJob.jobId);
      } catch {}

      await pollComfyJobUntilTerminal(currentJob.jobId);
    } catch (err: any) {
      setPreviewError(err?.message || 'Failed to start ComfyUI generation job.');
      setPreviewLoading(false);
    }
  };

  const handleCancelComfyUIJob = async () => {
    if (!comfyJob?.jobId || cancellingComfyJob) return;
    setCancellingComfyJob(true);
    try {
      const res = await api('POST', `/characters/comfyui/jobs/${encodeURIComponent(comfyJob.jobId)}/cancel`, {});
      if (res?.job) setComfyJob(res.job);
      try { sessionStorage.removeItem('auravo_active_comfy_job'); } catch {}
    } catch (err: any) {
      setPreviewError(err?.message || 'Failed to cancel ComfyUI job.');
    } finally {
      setCancellingComfyJob(false);
    }
  };

  const handleSaveCharacter = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedBrandId) {
      setStatusBanner({ type: 'error', text: 'Create or select a brand first.' });
      return;
    }
    if (!name.trim()) {
      setStatusBanner({ type: 'error', text: 'Character name is required.' });
      return;
    }
    setSavingChar(true);
    setStatusBanner(null);
    try {
      const evalProv = previewMeta?.evaluationProvenance;
      const created = await api('POST', '/characters/generate-entity', {
        brandId: selectedBrandId,
        name: name.trim(),
        role,
        region: selectedRegion,
        age,
        personality,
        appearance: naturalDescription.trim() ? `${naturalDescription.trim()}. ${appearance}` : appearance,
        clothingStyle,
        voiceStyle,
        customPrompt: visualPrompt,
        negativePrompt,
        seed,
        referenceImage: previewUrl || undefined,
        ...(evalProv
          ? {
              evaluationOnly: true,
              evaluationConfirmed: true,
              evaluationPurpose: evalProv.evaluationPurpose || evalPurpose.trim(),
            }
          : {}),
      });
      const saved = created?.character || created;
      setStatusBanner({
        type: 'success',
        text: `Saved "${saved?.name || name.trim()}" to Character Library (${saved?.generationModel || 'saved'}).`,
      });
      setPreviewUrl(null);
      setPreviewMeta(null);
      await loadLibrary();
      if (saved?.id) setSelectedCharacterId(saved.id);
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed to save character.' });
    } finally {
      setSavingChar(false);
    }
  };

  const handleReopenIntoStudio = (char: Row) => {
    setSelectedCharacterId(char.id);
    setName(char.name || '');
    setAge(Number(char.age) || 25);
    setAppearance(char.appearance || '');
    setClothingStyle(char.clothingStyle || '');
    setPersonality(char.personality || '');
    setVoiceStyle(char.voiceStyle || '');
    setVisualPrompt(char.visualPrompt || '');
    setNegativePrompt(char.negativePrompt || '');
    const genParams = parseJsonSafe<Record<string, any>>(char.generationParameters, {});
    if (typeof genParams.seed === 'number') setSeed(genParams.seed);
    setPreviewUrl(null);
    setPreviewMeta(null);
    setDetailCharacter(null);
    setStatusBanner({ type: 'info', text: `Loaded "${char.name}" into workspace.` });
  };

  const openDetailModal = (char: Row) => {
    setDetailCharacter(char);
    setEditingDetail(false);
    setEditForm({
      name: char.name || '',
      description: char.description || '',
      appearance: char.appearance || '',
      clothingStyle: char.clothingStyle || '',
      personality: char.personality || '',
      voiceStyle: char.voiceStyle || '',
    });
  };

  const handleSaveDetailEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!detailCharacter) return;
    if (!editForm.name?.trim()) {
      setStatusBanner({ type: 'error', text: 'Character name cannot be empty.' });
      return;
    }
    setEditSaving(true);
    try {
      const updated = await api('PATCH', `/characters/${detailCharacter.id}`, {
        name: editForm.name.trim(),
        description: editForm.description,
        appearance: editForm.appearance,
        clothingStyle: editForm.clothingStyle,
        personality: editForm.personality,
        voiceStyle: editForm.voiceStyle,
      });
      setDetailCharacter(updated);
      setEditingDetail(false);
      setStatusBanner({ type: 'success', text: `Updated "${updated.name}" metadata.` });
      await loadLibrary();
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed to update character.' });
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteCharacter = async (id: number) => {
    setDeletingId(id);
    try {
      await api('DELETE', `/characters/${id}`);
      setConfirmDeleteId(null);
      if (detailCharacter?.id === id) setDetailCharacter(null);
      if (selectedCharacterId === id) setSelectedCharacterId(null);
      setStatusBanner({ type: 'info', text: 'Character removed from library.' });
      await loadLibrary();
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Delete failed.' });
    } finally {
      setDeletingId(null);
    }
  };

  const toggleCompareSlot = (charId: number) => {
    setCompareIds(([a, b]) => {
      if (a === charId) return [b, null];
      if (b === charId) return [a, null];
      if (!a) return [charId, b];
      if (!b) return [a, charId];
      return [b, charId];
    });
  };

  const compareLeft = characters.find((c) => c.id === compareIds[0]) || null;
  const compareRight = characters.find((c) => c.id === compareIds[1]) || null;

  const activePortraitUrl = previewUrl || selectedCharacter?.referenceImage || '';
  const isShowingUnsavedPreview = Boolean(previewUrl);

  return (
    <div style={{ maxWidth: 1320, margin: '0 auto', paddingBottom: 60 }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
          marginBottom: 20,
          padding: '22px 26px',
          background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.85) 0%, rgba(15, 23, 42, 0.96) 100%)',
          borderRadius: 16,
          border: '1px solid rgba(56, 189, 248, 0.25)',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 24, color: '#f8fafc' }}>Character Studio</h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
            Create, inspect, compare, and organize persistent fictional character identities for Motion &amp; Video Studio.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {brands.length > 0 && (
            <select
              aria-label="Select Brand"
              value={selectedBrandId}
              onChange={(e) => setSelectedBrandId(Number(e.target.value))}
              style={{
                padding: '7px 12px',
                borderRadius: 8,
                background: '#0f172a',
                color: '#f8fafc',
                border: '1px solid #334155',
                fontSize: 12,
              }}
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  Brand: {b.name}
                </option>
              ))}
            </select>
          )}
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '5px 10px',
              borderRadius: 8,
              background: sdxlGate.allowed ? 'rgba(22, 163, 74, 0.15)' : 'rgba(245, 158, 11, 0.14)',
              border: `1px solid ${sdxlGate.allowed ? 'rgba(74, 222, 128, 0.4)' : 'rgba(251, 191, 36, 0.4)'}`,
              color: sdxlGate.allowed ? '#4ade80' : '#fbbf24',
            }}
          >
            SDXL: {sdxlGate.normalizedState} · Vector Fallback: {vectorGate.normalizedState}
          </span>
        </div>
      </div>

      {/* Capability / Status Alerts */}
      {capError && (
        <div
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 12,
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(251, 191, 36, 0.35)',
            color: '#fbbf24',
          }}
        >
          {capError}
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          style={{
            marginBottom: 16,
            padding: '10px 16px',
            borderRadius: 8,
            fontSize: 13,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background:
              statusBanner.type === 'success'
                ? 'rgba(22, 163, 74, 0.15)'
                : statusBanner.type === 'error'
                ? 'rgba(239, 68, 68, 0.15)'
                : 'rgba(56, 189, 248, 0.15)',
            border: `1px solid ${
              statusBanner.type === 'success'
                ? 'rgba(74, 222, 128, 0.4)'
                : statusBanner.type === 'error'
                ? 'rgba(248, 113, 113, 0.4)'
                : 'rgba(56, 189, 248, 0.4)'
            }`,
            color:
              statusBanner.type === 'success'
                ? '#4ade80'
                : statusBanner.type === 'error'
                ? '#f87171'
                : '#7dd3fc',
          }}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 14 }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Workspace Grid: A. Creation (Left) + B. Prominent Preview (Right) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: 20,
          marginBottom: 28,
          alignItems: 'start',
        }}
      >
        {/* Area A: Character Creation */}
        <form
          onSubmit={handleSaveCharacter}
          className="card"
          style={{ padding: 22, margin: 0, border: '1px solid #1e293b', background: '#0d1322' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, color: '#f8fafc' }}>A. Create Character</h3>
              <p style={{ margin: '3px 0 0', fontSize: 12, color: '#94a3b8' }}>
                Define identity traits and portrait prompt.
              </p>
            </div>
            <select
              aria-label="Region Preset"
              value={selectedRegion}
              onChange={(e) => applyRegionPreset(e.target.value)}
              style={{
                padding: '5px 8px',
                borderRadius: 6,
                background: '#0f172a',
                color: '#cbd5e1',
                border: '1px solid #334155',
                fontSize: 11,
              }}
            >
              {Object.keys(REGION_PRESETS).map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <div style={{ marginBottom: 12 }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#cbd5e1', marginBottom: 4 }}>
              Character Prompt / Description
            </label>
            <textarea
              rows={3}
              value={naturalDescription}
              onChange={(e) => setNaturalDescription(e.target.value)}
              placeholder="e.g., Original fictional explorer with dark wavy hair, warm brown eyes, olive travel jacket..."
              style={{
                width: '100%',
                padding: 10,
                borderRadius: 8,
                background: '#090d16',
                color: '#f8fafc',
                border: '1px solid #334155',
                fontSize: 13,
                resize: 'vertical',
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10, marginBottom: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Name *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Maya Lin"
                style={{ width: '100%', padding: '8px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 13 }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Role</label>
              <input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 13 }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Seed</label>
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value) || 0)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 13 }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Appearance</label>
              <input
                value={appearance}
                onChange={(e) => setAppearance(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Clothing Style</label>
              <input
                value={clothingStyle}
                onChange={(e) => setClothingStyle(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              />
            </div>
          </div>

          {!sdxlGate.allowed && (
            <div
              style={{
                fontSize: 11,
                color: '#fbbf24',
                background: 'rgba(245, 158, 11, 0.1)',
                border: '1px solid rgba(245, 158, 11, 0.3)',
                borderRadius: 8,
                padding: '8px 10px',
                marginBottom: 12,
                lineHeight: 1.45,
              }}
            >
              <div>
                <b>Photorealistic neural portrait generation disabled ({sdxlGate.status}):</b> {sdxlGate.reason || 'Unavailable on this machine.'}
              </div>
              {sdxlGate.gates && (
                <div style={{ marginTop: 4, color: '#cbd5e1', fontSize: 10 }}>
                  Files: {sdxlGate.gates.fileStatus} · Hashes: {sdxlGate.gates.hashStatus} · Provenance: {sdxlGate.gates.provenanceStatus} · Licence Review: {sdxlGate.gates.commercialReviewStatus}
                  {sdxlGate.gates.requiredHeadroomBytes && sdxlGate.gates.availableHeadroomBytes !== null && sdxlGate.gates.availableHeadroomBytes !== undefined
                    ? ` · Headroom: ${Math.round(sdxlGate.gates.availableHeadroomBytes / (1024 * 1024))} / ${Math.round(sdxlGate.gates.requiredHeadroomBytes / (1024 * 1024))} MB`
                    : ''}
                </div>
              )}
              <div style={{ marginTop: 4, color: '#93c5fd' }}>
                Illustrative Vector Fallback (<b>{sdxlGate.gates?.fallbackProviderId || 'AURAVO_LOCAL_VECTOR_V1'}</b>) produces stylized 2D illustrations only — not realistic human portraits. Your character prompt and identity metadata are preserved for later neural generation.
              </div>
              {(authRole === 'ROOT_ADMIN' || authRole === 'SYSTEM_ADMIN') &&
                sdxlGate.status === 'UNAVAILABLE_LICENCE' &&
                sdxlGate.gates?.provenanceStatus === 'VERIFIED' && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: 'rgba(15, 23, 42, 0.85)',
                      border: '1px solid #475569',
                      color: '#e2e8f0',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 4 }}>
                      Internal Developer Evaluation Mode (Admin Only — Non-Commercial)
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={evalConfirmed}
                        onChange={(e) => setEvalConfirmed(e.target.checked)}
                      />
                      <span>I confirm this run is evaluation-only under CreativeML Open RAIL++-M (not commercially cleared).</span>
                    </label>
                    <input
                      value={evalPurpose}
                      onChange={(e) => setEvalPurpose(e.target.value)}
                      placeholder="Document evaluation purpose (min 10 chars)"
                      style={{
                        width: '100%',
                        padding: '6px 8px',
                        borderRadius: 4,
                        background: '#090d16',
                        color: '#f8fafc',
                        border: '1px solid #334155',
                        fontSize: 11,
                        marginBottom: 6,
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={previewLoading || savingChar || !evalConfirmed || evalPurpose.trim().length < 10}
                      onClick={handleGenerateEvaluationPreview}
                      style={{ padding: '6px 10px', fontSize: 11 }}
                    >
                      {previewLoading ? 'Running Evaluation...' : 'Run Evaluation-Only SDXL Portrait'}
                    </button>
                  </div>
                )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-outline"
              disabled={previewLoading || savingChar || !sdxlGate.allowed}
              onClick={handleGeneratePreview}
              title={sdxlGate.reason || 'Generate local SDXL preview'}
              style={{
                flex: 1,
                minWidth: 160,
                padding: '10px 14px',
                opacity: sdxlGate.allowed ? 1 : 0.5,
              }}
            >
              {previewLoading ? 'Generating Preview...' : sdxlGate.allowed ? 'Generate SDXL Preview' : 'SDXL Preview Unavailable'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={previewLoading || savingChar}
              onClick={handleGenerateComfyUIPortrait}
              title="Run validated ComfyUI workflow via ResourceCoordinator"
              style={{
                flex: 1,
                minWidth: 160,
                padding: '10px 14px',
              }}
            >
              {previewLoading && comfyJob ? `ComfyUI: ${comfyJob.state}` : 'Generate via ComfyUI'}
            </button>
            <button
              type="submit"
              className="btn btn-gold"
              disabled={savingChar || previewLoading || (!previewUrl && !sdxlGate.allowed)}
              title={
                !previewUrl && !sdxlGate.allowed
                  ? 'Neural portrait generation is unavailable; generate a portrait via an available neural provider before saving.'
                  : 'Save character entity to library'
              }
              style={{
                flex: 1,
                minWidth: 160,
                padding: '10px 14px',
                fontWeight: 700,
                opacity: !previewUrl && !sdxlGate.allowed ? 0.5 : 1,
              }}
            >
              {savingChar ? 'Saving...' : previewUrl ? 'Approve & Save Character' : sdxlGate.allowed ? 'Generate & Save Neural Character' : 'Neural Save Unavailable'}
            </button>
          </div>

          {comfyJob && (
            <div
              style={{
                marginTop: 12,
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid #1e293b',
                background: '#090d16',
                fontSize: 12,
                color: '#cbd5e1',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>
                  <b>ComfyUI Job State:</b> {comfyJob.state} — {comfyJob.stageDetail}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(comfyJob.state === 'QUEUED' || comfyJob.state === 'PREPARING' || comfyJob.state === 'RUNNING') && (
                    <button type="button" className="btn btn-outline" disabled={cancellingComfyJob} onClick={handleCancelComfyUIJob} style={{ padding: '4px 8px', fontSize: 11 }}>
                      {cancellingComfyJob ? 'Cancelling...' : 'Cancel'}
                    </button>
                  )}
                  {(comfyJob.state === 'FAILED' || comfyJob.state === 'CANCELLED') && comfyJob.retryable && (
                    <button type="button" className="btn btn-outline" onClick={handleGenerateComfyUIPortrait} style={{ padding: '4px 8px', fontSize: 11 }}>
                      Retry
                    </button>
                  )}
                </div>
              </div>
              <div style={{ marginTop: 4, fontSize: 11, color: '#94a3b8' }}>
                Template: {comfyJob.workflowTemplateId} (v{comfyJob.workflowVersion}) · SHA-256: {String(comfyJob.workflowSha256 || '').slice(0, 16)}…
              </div>
              {comfyJob.errorMessage && (
                <div style={{ marginTop: 4, fontSize: 11, color: '#fca5a5' }}>
                  {comfyJob.errorMessage}
                </div>
              )}
            </div>
          )}
        </form>

        {/* Area B: Prominent Character Preview / Active Portrait */}
        <div
          className="card"
          style={{
            padding: 22,
            margin: 0,
            border: '1px solid #1e293b',
            background: '#0d1322',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, color: '#f8fafc' }}>
                {isShowingUnsavedPreview
                  ? `B. Unsaved Preview: ${name || 'Draft'}`
                  : selectedCharacter
                  ? `B. Selected: ${selectedCharacter.name}`
                  : 'B. Character Preview'}
              </h3>
              <p style={{ margin: '3px 0 0', fontSize: 12, color: '#94a3b8' }}>
                {isShowingUnsavedPreview
                  ? 'Unsaved draft preview — approve and save to persist.'
                  : selectedCharacter
                  ? `Saved Character #${selectedCharacter.id} · ${selectedCharacter.generationModel || 'Saved asset'}`
                  : 'Select a saved character or generate a new one.'}
              </p>
            </div>
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: '3px 8px',
                borderRadius: 6,
                background: isShowingUnsavedPreview ? 'rgba(245, 158, 11, 0.16)' : 'rgba(56, 189, 248, 0.16)',
                color: isShowingUnsavedPreview ? '#fbbf24' : '#38bdf8',
                border: `1px solid ${isShowingUnsavedPreview ? 'rgba(251, 191, 36, 0.4)' : 'rgba(56, 189, 248, 0.4)'}`,
              }}
            >
              {isShowingUnsavedPreview ? 'UNSAVED PREVIEW' : selectedCharacter ? 'SAVED IN LIBRARY' : 'EMPTY'}
            </span>
          </div>

          {((isShowingUnsavedPreview && previewMeta?.evaluationProvenance) ||
            (!isShowingUnsavedPreview &&
              (parseJsonSafe<Record<string, any>>(selectedCharacter?.metadata, {}).evaluationOnly ||
                parseJsonSafe<Record<string, any>>(selectedCharacter?.generationParameters, {}).evaluationOnly))) && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(248, 113, 113, 0.45)',
                color: '#fecaca',
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              EVALUATION ONLY — CreativeML Open RAIL++-M — NOT APPROVED FOR COMMERCIAL DISTRIBUTION.
            </div>
          )}

          {previewLoading ? (
            <div
              style={{
                minHeight: 340,
                borderRadius: 12,
                border: '1px dashed #38bdf8',
                background: '#090d16',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#cbd5e1',
                gap: 8,
              }}
            >
              <span style={{ fontSize: 28 }}>⏳</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>Generating Character Preview...</span>
            </div>
          ) : previewError ? (
            <div
              style={{
                minHeight: 340,
                borderRadius: 12,
                border: '1px solid rgba(248, 113, 113, 0.4)',
                background: 'rgba(239, 68, 68, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 20,
                textAlign: 'center',
                color: '#fca5a5',
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 6 }}>Preview Generation Failed</div>
              <div style={{ fontSize: 12, color: '#cbd5e1', maxWidth: 340 }}>{previewError}</div>
            </div>
          ) : activePortraitUrl ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  width: '100%',
                  maxWidth: 380,
                  aspectRatio: '1 / 1',
                  margin: '0 auto',
                  borderRadius: 12,
                  overflow: 'hidden',
                  border: '1px solid #334155',
                  background: '#090d16',
                }}
              >
                <PortraitImage
                  src={activePortraitUrl}
                  alt={isShowingUnsavedPreview ? name : selectedCharacter?.name || 'Character portrait'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }}
                />
              </div>

              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                {isShowingUnsavedPreview ? (
                  <>
                    <button type="button" className="btn btn-gold" onClick={() => handleSaveCharacter()} disabled={savingChar}>
                      {savingChar ? 'Saving...' : 'Approve & Save'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => triggerDownload(activePortraitUrl, `${(name || 'preview').replace(/[^a-z0-9]/gi, '_')}.png`)}
                    >
                      Download PNG
                    </button>
                  </>
                ) : (
                  selectedCharacter && (
                    <>
                      <button type="button" className="btn btn-outline" onClick={() => openDetailModal(selectedCharacter)}>
                        Inspect &amp; Edit Dossier
                      </button>
                      {onAnimateCharacter && (
                        <button type="button" className="btn btn-gold" onClick={() => onAnimateCharacter(selectedCharacter)}>
                          Use in Motion Studio
                        </button>
                      )}
                      {onCreateVideo && (
                        <button type="button" className="btn btn-outline" onClick={() => onCreateVideo(selectedCharacter.id)}>
                          Use in Video Studio
                        </button>
                      )}
                    </>
                  )
                )}
              </div>
              {previewMeta?.seed !== undefined && isShowingUnsavedPreview && (
                <div style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center' }}>
                  Model: {previewMeta.model} · Seed: {previewMeta.seed}
                </div>
              )}
            </div>
          ) : (
            <div
              style={{
                minHeight: 340,
                borderRadius: 12,
                border: '1px dashed #334155',
                background: '#090d16',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#94a3b8',
                padding: 24,
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 32, marginBottom: 8 }}>🎭</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#cbd5e1' }}>No Preview Active</div>
              <div style={{ fontSize: 12, marginTop: 4, maxWidth: 280 }}>
                Select a character from your library below or create a new character on the left.
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Area C: Character Library & Comparison */}
      <div className="card" style={{ padding: 22, margin: 0, border: '1px solid #1e293b', background: '#0d1322' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 18, color: '#f8fafc' }}>
              C. Character Library ({filteredCharacters.length} / {characters.length})
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 12, color: '#94a3b8' }}>
              Search, inspect provenance, compare saved characters side-by-side, or send to Motion &amp; Video Studio.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              aria-label="Search characters"
              placeholder="Search name, trait, model..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                background: '#090d16',
                color: '#f8fafc',
                border: '1px solid #334155',
                fontSize: 12,
                minWidth: 190,
              }}
            />
            <select
              aria-label="Filter by generation model"
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                background: '#090d16',
                color: '#cbd5e1',
                border: '1px solid #334155',
                fontSize: 12,
              }}
            >
              <option value="ALL">All Models</option>
              {availableModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort characters"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'newest' | 'name')}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                background: '#090d16',
                color: '#cbd5e1',
                border: '1px solid #334155',
                fontSize: 12,
              }}
            >
              <option value="newest">Newest First</option>
              <option value="name">Name (A–Z)</option>
            </select>
            {characters.length >= 2 && (
              <button
                type="button"
                className="btn btn-outline"
                disabled={!compareLeft || !compareRight}
                onClick={() => setShowCompareModal(true)}
                style={{ fontSize: 12, padding: '6px 12px', borderColor: '#38bdf8', color: '#38bdf8' }}
              >
                Compare Selected ({[compareLeft, compareRight].filter(Boolean).length}/2)
              </button>
            )}
          </div>
        </div>

        {loadingLibrary ? (
          <div style={{ padding: 32, textAlign: 'center', color: '#94a3b8' }}>Loading Character Library...</div>
        ) : libraryError ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#fca5a5', background: 'rgba(239, 68, 68, 0.08)', borderRadius: 10 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Could not load Character Library</div>
            <div style={{ fontSize: 12, marginBottom: 10 }}>{libraryError}</div>
            <button type="button" className="btn btn-outline" onClick={loadLibrary}>
              Retry
            </button>
          </div>
        ) : filteredCharacters.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: '#94a3b8', background: '#090d16', borderRadius: 12, border: '1px dashed #334155' }}>
            <div style={{ fontSize: 28, marginBottom: 8 }}>👥</div>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#cbd5e1' }}>
              {characters.length === 0 ? 'No Characters Saved Yet' : 'No Characters Match Your Filter'}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              {characters.length === 0
                ? 'Use the Character Creator above to create and save your first character.'
                : 'Clear the search or model filter to view all saved characters.'}
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
            {filteredCharacters.map((c) => {
              const isSelected = c.id === selectedCharacterId;
              const isCompared = compareIds[0] === c.id || compareIds[1] === c.id;
              const arc = archetypes.find((a: any) => a.name?.toLowerCase() === c.name?.toLowerCase());
              const portrait = c.referenceImage || arc?.portraitUrl || '';
              const tokens = parseJsonSafe<string[]>(c.identityTokens, []);

              return (
                <div
                  key={c.id}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setSelectedCharacterId(c.id);
                  }}
                  style={{
                    background: '#090d16',
                    border: isSelected ? '2px solid #38bdf8' : '1px solid #1e293b',
                    borderRadius: 12,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                    outline: 'none',
                  }}
                >
                  <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    <div
                      onClick={() => setSelectedCharacterId(c.id)}
                      style={{
                        width: 96,
                        height: 96,
                        borderRadius: 10,
                        overflow: 'hidden',
                        flexShrink: 0,
                        cursor: 'pointer',
                        border: '1px solid #334155',
                      }}
                    >
                      <PortraitImage
                        src={portrait}
                        alt={c.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }}
                      />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                        <h4
                          onClick={() => setSelectedCharacterId(c.id)}
                          style={{ margin: 0, fontSize: 15, color: '#f8fafc', cursor: 'pointer' }}
                        >
                          {c.name}
                        </h4>
                        <span style={{ fontSize: 10, color: '#64748b' }}>#{c.id}</span>
                      </div>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                        {c.description || c.appearance || 'Saved character entity'}
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                        {c.generationModel && (
                          <span
                            style={{
                              fontSize: 10,
                              background: c.generationModel.includes('VECTOR') ? 'rgba(245, 158, 11, 0.16)' : '#1e293b',
                              color: c.generationModel.includes('VECTOR') ? '#fbbf24' : '#38bdf8',
                              padding: '2px 6px',
                              borderRadius: 4,
                            }}
                          >
                            {c.generationModel.includes('VECTOR') ? `2D Vector Illustration (${c.generationModel})` : c.generationModel}
                          </span>
                        )}
                        <span style={{ fontSize: 10, color: '#64748b' }}>{formatDate(c.createdAt)}</span>
                      </div>
                    </div>
                  </div>

                  {tokens.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {tokens.slice(0, 3).map((tok, i) => (
                        <span
                          key={i}
                          style={{
                            fontSize: 10,
                            background: '#0f172a',
                            color: '#93c5fd',
                            padding: '2px 6px',
                            borderRadius: 4,
                            border: '1px solid rgba(59, 130, 246, 0.25)',
                          }}
                        >
                          {tok}
                        </span>
                      ))}
                    </div>
                  )}

                  {confirmDeleteId === c.id ? (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 8px',
                        borderRadius: 6,
                        background: 'rgba(239, 68, 68, 0.12)',
                        border: '1px solid rgba(248, 113, 113, 0.35)',
                      }}
                    >
                      <span style={{ fontSize: 11, color: '#fca5a5' }}>Delete "{c.name}"?</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={deletingId === c.id}
                          onClick={() => handleDeleteCharacter(c.id)}
                          style={{ fontSize: 11, padding: '3px 8px' }}
                        >
                          {deletingId === c.id ? 'Deleting...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => setConfirmDeleteId(null)}
                          style={{ fontSize: 11, padding: '3px 8px' }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => openDetailModal(c)}
                          style={{ fontSize: 11, padding: '4px 8px' }}
                        >
                          Dossier
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => toggleCompareSlot(c.id)}
                          style={{
                            fontSize: 11,
                            padding: '4px 8px',
                            borderColor: isCompared ? '#38bdf8' : undefined,
                            color: isCompared ? '#38bdf8' : undefined,
                          }}
                        >
                          {isCompared ? 'Compared ✓' : 'Compare'}
                        </button>
                        {onAnimateCharacter && (
                          <button
                            type="button"
                            className="btn btn-gold"
                            onClick={() => onAnimateCharacter(c)}
                            style={{ fontSize: 11, padding: '4px 8px' }}
                          >
                            Motion
                          </button>
                        )}
                        {onCreateVideo && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            onClick={() => onCreateVideo(c.id)}
                            style={{ fontSize: 11, padding: '4px 8px' }}
                          >
                            Video
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => setConfirmDeleteId(c.id)}
                        style={{ fontSize: 11, padding: '4px 8px' }}
                        aria-label={`Delete ${c.name}`}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Character Detail / Dossier Modal */}
      {detailCharacter && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Character Dossier: ${detailCharacter.name}`}
          onClick={() => setDetailCharacter(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.85)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#0d1322',
              border: '1px solid #334155',
              borderRadius: 16,
              maxWidth: 880,
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: 24,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 20, color: '#f8fafc' }}>{detailCharacter.name}</h3>
                <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                  Character #{detailCharacter.id} · Created {formatDate(detailCharacter.createdAt)}
                  {detailCharacter.updatedAt ? ` · Updated ${formatDate(detailCharacter.updatedAt)}` : ''}
                </div>
              </div>
              <button type="button" className="btn btn-outline" onClick={() => setDetailCharacter(null)}>
                Close
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
              <div>
                <div style={{ borderRadius: 12, overflow: 'hidden', border: '1px solid #334155', aspectRatio: '1 / 1', background: '#090d16' }}>
                  <PortraitImage
                    src={detailCharacter.referenceImage || ''}
                    alt={detailCharacter.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-outline" onClick={() => handleReopenIntoStudio(detailCharacter)}>
                    Reopen in Creator
                  </button>
                  {onAnimateCharacter && (
                    <button
                      type="button"
                      className="btn btn-gold"
                      onClick={() => {
                        setDetailCharacter(null);
                        onAnimateCharacter(detailCharacter);
                      }}
                    >
                      Motion Studio
                    </button>
                  )}
                  {onCreateVideo && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => {
                        setDetailCharacter(null);
                        onCreateVideo(detailCharacter.id);
                      }}
                    >
                      Video Studio
                    </button>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {editingDetail ? (
                  <form onSubmit={handleSaveDetailEdit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <h4 style={{ margin: 0, color: '#38bdf8' }}>Edit Character Metadata</h4>
                    <input
                      required
                      value={editForm.name || ''}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                      placeholder="Name"
                      style={{ padding: 8, borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155' }}
                    />
                    <input
                      value={editForm.description || ''}
                      onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                      placeholder="Short description"
                      style={{ padding: 8, borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155' }}
                    />
                    <textarea
                      rows={2}
                      value={editForm.appearance || ''}
                      onChange={(e) => setEditForm({ ...editForm, appearance: e.target.value })}
                      placeholder="Appearance"
                      style={{ padding: 8, borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155' }}
                    />
                    <input
                      value={editForm.clothingStyle || ''}
                      onChange={(e) => setEditForm({ ...editForm, clothingStyle: e.target.value })}
                      placeholder="Clothing style"
                      style={{ padding: 8, borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155' }}
                    />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="submit" className="btn btn-gold" disabled={editSaving}>
                        {editSaving ? 'Saving...' : 'Save Changes'}
                      </button>
                      <button type="button" className="btn btn-outline" onClick={() => setEditingDetail(false)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div style={{ background: '#090d16', padding: 14, borderRadius: 10, border: '1px solid #1e293b' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <strong style={{ color: '#f8fafc', fontSize: 13 }}>Identity</strong>
                        <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => setEditingDetail(true)}>
                          Edit Metadata
                        </button>
                      </div>
                      <div style={{ fontSize: 12, color: '#cbd5e1', lineHeight: 1.55 }}>
                        <div><b>Description:</b> {detailCharacter.description || 'Unavailable'}</div>
                        <div><b>Appearance:</b> {detailCharacter.appearance || 'Unavailable'}</div>
                        <div><b>Clothing:</b> {detailCharacter.clothingStyle || 'Unavailable'}</div>
                        <div><b>Personality:</b> {detailCharacter.personality || 'Unavailable'}</div>
                        <div><b>Voice Style:</b> {detailCharacter.voiceStyle || 'Unavailable'}</div>
                      </div>
                    </div>

                    <div style={{ background: '#090d16', padding: 14, borderRadius: 10, border: '1px solid #1e293b' }}>
                      <strong style={{ color: '#38bdf8', fontSize: 13, display: 'block', marginBottom: 8 }}>
                        Generation Provenance (Persisted)
                      </strong>
                      {(() => {
                        const gp = parseJsonSafe<Record<string, any>>(detailCharacter.generationParameters, {});
                        return (
                          <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.55 }}>
                            <div><b>Model:</b> {detailCharacter.generationModel || 'Unavailable'}</div>
                            <div><b>Seed:</b> {gp.seed !== undefined ? String(gp.seed) : 'Unavailable'}</div>
                            <div><b>Asset Reference:</b> {detailCharacter.referenceImage || 'Unavailable'}</div>
                            <div><b>Prompt:</b> {detailCharacter.visualPrompt || 'Unavailable'}</div>
                          </div>
                        );
                      })()}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Comparison Modal (Real Saved Portraits Only) */}
      {showCompareModal && compareLeft && compareRight && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Compare Saved Characters"
          onClick={() => setShowCompareModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.88)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#0d1322',
              border: '1px solid #334155',
              borderRadius: 16,
              maxWidth: 960,
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: 24,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 19, color: '#f8fafc' }}>Side-by-Side Character Comparison</h3>
                <p style={{ margin: '3px 0 0', fontSize: 12, color: '#94a3b8' }}>
                  Comparing real saved portraits and persisted identity metadata.
                </p>
              </div>
              <button type="button" className="btn btn-outline" onClick={() => setShowCompareModal(false)}>
                Close
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 20 }}>
              {[compareLeft, compareRight].map((item) => {
                const gp = parseJsonSafe<Record<string, any>>(item.generationParameters, {});
                return (
                  <div key={item.id} style={{ background: '#090d16', border: '1px solid #1e293b', borderRadius: 12, padding: 14 }}>
                    <div style={{ aspectRatio: '1 / 1', borderRadius: 10, overflow: 'hidden', marginBottom: 10, border: '1px solid #334155' }}>
                      <PortraitImage
                        src={item.referenceImage || ''}
                        alt={item.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }}
                      />
                    </div>
                    <h4 style={{ margin: '0 0 6px', color: '#f8fafc' }}>{item.name} (#{item.id})</h4>
                    <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.55 }}>
                      <div><b>Model:</b> {item.generationModel || 'Unavailable'}</div>
                      <div><b>Seed:</b> {gp.seed !== undefined ? String(gp.seed) : 'Unavailable'}</div>
                      <div><b>Appearance:</b> {item.appearance || 'Unavailable'}</div>
                      <div><b>Clothing:</b> {item.clothingStyle || 'Unavailable'}</div>
                      <div><b>Prompt:</b> {item.visualPrompt || 'Unavailable'}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
