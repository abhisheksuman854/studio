import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuravoCapabilities, getFeatureGate } from './product_views';
import { PhotorealisticFacePanel } from './photorealistic_face_panel';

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

export interface StudioScene {
  id: string;
  title: string;
  description: string;
  durationSec: number;
  cameraPreset: string;
  transitionToNext: 'crossfade' | 'fade_black' | 'wipe_left' | 'cut';
  titleText: string;
  subtitleText: string;
  titlePlacement: 'top' | 'center' | 'bottom';
  subtitlePlacement: 'top' | 'center' | 'bottom';
  showTitle: boolean;
  showSubtitle: boolean;
  boxStyle: 'pill' | 'box' | 'clean';
  mediaType: 'image' | 'living_character';
  livingBehavior?: string;
}

const CAMERA_LABELS: Record<string, string> = {
  push_in: 'Camera: Gentle Push-In',
  pull_out: 'Camera: Pull-Back',
  pan_right: 'Camera: Pan Right',
  pan_left: 'Camera: Pan Left',
  pan_up: 'Camera: Pan Up',
  pan_down: 'Camera: Pan Down',
  diagonal: 'Camera: Diagonal Glide',
  subtle_float: 'Camera: Subtle Float',
};

const ASPECT_RESOLUTIONS: Record<'9:16' | '16:9' | '1:1', string> = {
  '9:16': '1080x1920 (Vertical Reels / Shorts)',
  '16:9': '1920x1080 (Landscape HD)',
  '1:1': '1080x1080 (Square)',
};

function makeDefaultScene(index: number, charName?: string): StudioScene {
  return {
    id: `scene-${Date.now()}-${index}`,
    title: `Scene ${index}`,
    description: charName ? `Scene ${index} featuring ${charName}` : `Scene ${index}`,
    durationSec: 3,
    cameraPreset: index === 1 ? 'push_in' : index === 2 ? 'pan_right' : 'pull_out',
    transitionToNext: 'crossfade',
    titleText: charName ? (index === 1 ? `Meet ${charName}` : `Scene ${index}`) : `Scene ${index}`,
    subtitleText: '',
    titlePlacement: 'top',
    subtitlePlacement: 'bottom',
    showTitle: true,
    showSubtitle: false,
    boxStyle: 'pill',
    mediaType: 'image',
    livingBehavior: 'gentle_smile',
  };
}

function parseMeta(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function VideoStudio({
  brands,
  initialCharacterId,
  initialAnimationId,
  initialProjectId,
  initialNarrationProjectId,
  onGoToAssetLibrary,
  onAnimateMore,
}: {
  brands: Row[];
  initialCharacterId?: number | null;
  initialAnimationId?: number | null;
  initialProjectId?: number | null;
  initialNarrationProjectId?: number | null;
  onGoToAssetLibrary?: () => void;
  onAnimateMore?: (characterId: number) => void;
}) {
  const { caps, capError } = useAuravoCapabilities();
  const videoGate = getFeatureGate(caps, 'videoExport');
  const kineticGate = getFeatureGate(caps, 'kineticPortraiture');
  const livingGate = getFeatureGate(caps, 'facialAnimation');
  const neuralGate = getFeatureGate(caps, 'neuralPortraitAnimation');

  const [selectedBrandId, setSelectedBrandId] = useState<number>(brands[0]?.id || 0);
  const [characters, setCharacters] = useState<Row[]>([]);
  const [projects, setProjects] = useState<Row[]>([]);
  const [presets, setPresets] = useState<any | null>(null);
  const [animations, setAnimations] = useState<Row[]>([]);

  // Project state
  const [activeProjectId, setActiveProjectId] = useState<number | null>(initialProjectId || null);
  const [projectMode, setProjectMode] = useState<'character' | 'general'>('character');
  const [projectName, setProjectName] = useState('Untitled Video Project');
  const [projectDescription, setProjectDescription] = useState('');
  const [selectedCharacterId, setSelectedCharacterId] = useState<number | null>(initialCharacterId || null);
  const [selectedAnimationId, setSelectedAnimationId] = useState<number | null>(initialAnimationId || null);

  // Format & audio settings (supported by FFmpeg renderer)
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [canvasStyle, setCanvasStyle] = useState<'stage_matte' | 'blurred_backdrop' | 'cinematic_letterbox' | 'full_bleed'>('stage_matte');
  const [audioTrack, setAudioTrack] = useState<string>('auravo_ambient_lounge');
  const [audioVolume, setAudioVolume] = useState<number>(0.25);

  // Scenes
  const [scenes, setScenes] = useState<StudioScene[]>([makeDefaultScene(1), makeDefaultScene(2)]);
  const [activeSceneIdx, setActiveSceneIdx] = useState<number>(0);
  const [confirmDeleteSceneIdx, setConfirmDeleteSceneIdx] = useState<number | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  // Preview, render & export states
  const [savingProject, setSavingProject] = useState(false);
  const [previewState, setPreviewState] = useState<'idle' | 'rendering' | 'ready' | 'error'>('idle');
  const [previewResult, setPreviewResult] = useState<any | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [renderJobStatus, setRenderJobStatus] = useState<'idle' | 'queued' | 'preparing' | 'rendering' | 'finalizing' | 'completed' | 'failed'>('idle');
  const [composedResult, setComposedResult] = useState<any | null>(null);
  const [exportedVideo, setExportedVideo] = useState<any | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [newProjTitle, setNewProjTitle] = useState('');
  const [newProjMode, setNewProjMode] = useState<'character' | 'general'>('character');

  useEffect(() => {
    if (brands.length > 0 && !selectedBrandId) setSelectedBrandId(brands[0].id);
  }, [brands, selectedBrandId]);

  // Load presets, characters, and projects
  useEffect(() => {
    api('GET', '/videos/kinetic/presets').then(setPresets).catch(() => {});
  }, []);

  const loadWorkspaceData = async () => {
    if (!selectedBrandId) return;
    try {
      const [charsRes, projRes] = await Promise.all([
        api('GET', `/characters?brandId=${selectedBrandId}`).catch(() => []),
        api('GET', '/projects').catch(() => []),
      ]);
      const charList = Array.isArray(charsRes) ? charsRes : [];
      const projList = Array.isArray(projRes) ? projRes : [];
      setCharacters(charList);
      setProjects(projList);

      if (initialProjectId) {
        const found = projList.find((p: any) => p.id === initialProjectId);
        if (found) openProjectRecord(found);
      } else if (initialCharacterId) {
        setProjectMode('character');
        setSelectedCharacterId(initialCharacterId);
      } else if (!selectedCharacterId && charList.length > 0 && projectMode === 'character') {
        setSelectedCharacterId(charList[0].id);
      }
    } catch {
      // keep existing state
    }
  };

  useEffect(() => {
    loadWorkspaceData();
  }, [selectedBrandId]);

  // Import narration project handoff from Narration Studio when provided
  useEffect(() => {
    if (!initialNarrationProjectId) return;
    api('GET', `/narration/projects/${initialNarrationProjectId}/video-handoff`)
      .then((res) => {
        const h = res?.handoff;
        if (!h) return;
        setProjectName(h.title || 'Narrated Video Project');
        setProjectDescription(
          `Imported from Narration Project #${h.narrationProjectId} (${h.ttsEngine || 'Local TTS'}, ${h.audioDurationSec || 0}s)`
        );
        if (h.characterId) {
          setProjectMode('character');
          setSelectedCharacterId(h.characterId);
        } else {
          setProjectMode('general');
        }
        if (Array.isArray(h.scenes) && h.scenes.length > 0) {
          setScenes(
            h.scenes.map((sc: any, idx: number) => ({
              ...makeDefaultScene(idx + 1),
              title: sc.title || `Scene ${idx + 1}`,
              description: sc.narration || '',
              subtitleText: sc.narration || '',
              showSubtitle: true,
              durationSec: Math.max(2, Math.round(sc.estimatedDurationSec || 5)),
            }))
          );
        } else if (h.approvedScript) {
          setScenes([
            {
              ...makeDefaultScene(1),
              title: h.title || 'Narration',
              description: h.approvedScript,
              subtitleText: h.approvedScript,
              showSubtitle: true,
              durationSec: Math.max(3, Math.round(h.audioDurationSec || 10)),
            },
          ]);
        }
      })
      .catch(() => {});
  }, [initialNarrationProjectId]);

  // Load animations when character changes
  useEffect(() => {
    if (!selectedCharacterId || projectMode !== 'character') {
      setAnimations([]);
      return;
    }
    api('GET', `/videos/animations/${selectedCharacterId}`)
      .then((res) => {
        const list = Array.isArray(res?.animations) ? res.animations : [];
        setAnimations(list);
        if (initialAnimationId && list.some((a: any) => a.id === initialAnimationId)) {
          setSelectedAnimationId(initialAnimationId);
        }
      })
      .catch(() => setAnimations([]));
  }, [selectedCharacterId, projectMode]);

  const selectedCharacter = useMemo(
    () => characters.find((c) => c.id === selectedCharacterId) || null,
    [characters, selectedCharacterId],
  );

  const activeScene = scenes[activeSceneIdx] || scenes[0];
  const totalDurationSec = useMemo(
    () => scenes.reduce((acc, s) => acc + (Number(s.durationSec) || 0), 0),
    [scenes],
  );

  const openProjectRecord = (proj: Row) => {
    const meta = parseMeta(proj.metadata);
    setActiveProjectId(proj.id);
    setProjectName(proj.name || 'Untitled Project');
    setProjectDescription(proj.description || '');
    const mode = meta.projectMode === 'general' || !proj.characterId ? 'general' : 'character';
    setProjectMode(mode);
    setSelectedCharacterId(proj.characterId || null);
    setSelectedAnimationId(proj.animationId || null);
    if (meta.aspectRatio) setAspectRatio(meta.aspectRatio);
    if (meta.canvasStyle) setCanvasStyle(meta.canvasStyle);
    if (meta.audioTrack !== undefined) setAudioTrack(meta.audioTrack);
    if (meta.audioVolume !== undefined) setAudioVolume(Number(meta.audioVolume));
    if (Array.isArray(meta.scenes) && meta.scenes.length > 0) {
      setScenes(meta.scenes);
      setActiveSceneIdx(0);
    }
    setHasUnsavedChanges(false);
    setStatusBanner({ type: 'info', text: `Opened project "${proj.name}" (#${proj.id}).` });
  };

  const handleCreateNewProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedBrandId) return;
    const title = newProjTitle.trim() || 'Untitled Video Project';
    const charId = newProjMode === 'character' ? (selectedCharacterId || characters[0]?.id || null) : null;
    const charObj = charId ? characters.find((c) => c.id === charId) : null;
    const initialScenes = [makeDefaultScene(1, charObj?.name), makeDefaultScene(2, charObj?.name)];

    setSavingProject(true);
    try {
      const created = await api('POST', '/projects', {
        brandId: selectedBrandId,
        name: title,
        description: newProjMode === 'general' ? 'General text-based video project' : `Character video project`,
        characterId: charId,
        status: 'ACTIVE',
        metadata: {
          projectMode: newProjMode,
          aspectRatio,
          canvasStyle,
          audioTrack,
          audioVolume,
          scenes: initialScenes,
        },
      });
      setShowNewProjectModal(false);
      setNewProjTitle('');
      await loadWorkspaceData();
      openProjectRecord(created);
      setStatusBanner({ type: 'success', text: `Created project "${created.name}" (#${created.id}).` });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed to create project.' });
    } finally {
      setSavingProject(false);
    }
  };

  const handleSaveProject = async () => {
    if (!selectedBrandId) return;
    setSavingProject(true);
    setStatusBanner(null);
    const payload = {
      brandId: selectedBrandId,
      name: projectName.trim() || 'Untitled Video Project',
      description: projectDescription.trim(),
      characterId: projectMode === 'character' ? selectedCharacterId : null,
      animationId: projectMode === 'character' ? selectedAnimationId : null,
      status: exportedVideo ? 'COMPLETED' : 'ACTIVE',
      metadata: {
        projectMode,
        aspectRatio,
        canvasStyle,
        audioTrack,
        audioVolume,
        scenes,
      },
    };
    try {
      let saved: Row;
      if (activeProjectId) {
        saved = await api('PATCH', `/projects/${activeProjectId}`, payload);
      } else {
        saved = await api('POST', '/projects', payload);
        setActiveProjectId(saved.id);
      }
      setHasUnsavedChanges(false);
      await loadWorkspaceData();
      setStatusBanner({ type: 'success', text: `Saved "${saved.name}" (#${saved.id}) with ${scenes.length} scene(s).` });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'Failed to save project.' });
    } finally {
      setSavingProject(false);
    }
  };

  // Scene operations
  const updateScene = (patch: Partial<StudioScene>) => {
    setScenes((prev) => prev.map((s, idx) => (idx === activeSceneIdx ? { ...s, ...patch } : s)));
    setHasUnsavedChanges(true);
  };

  const handleAddScene = () => {
    if (scenes.length >= 5) {
      setStatusBanner({ type: 'info', text: 'Sequential timeline supports up to 5 scenes per export.' });
      return;
    }
    const next = makeDefaultScene(scenes.length + 1, projectMode === 'character' ? selectedCharacter?.name : undefined);
    setScenes((prev) => [...prev, next]);
    setActiveSceneIdx(scenes.length);
    setHasUnsavedChanges(true);
  };

  const handleDuplicateScene = (idx: number) => {
    if (scenes.length >= 5) {
      setStatusBanner({ type: 'info', text: 'Sequential timeline supports up to 5 scenes per export.' });
      return;
    }
    const src = scenes[idx];
    if (!src) return;
    const copy: StudioScene = {
      ...src,
      id: `scene-${Date.now()}`,
      title: `${src.title} (Copy)`,
    };
    const next = [...scenes.slice(0, idx + 1), copy, ...scenes.slice(idx + 1)];
    setScenes(next);
    setActiveSceneIdx(idx + 1);
    setHasUnsavedChanges(true);
  };

  const handleMoveScene = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= scenes.length) return;
    const next = [...scenes];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setScenes(next);
    setActiveSceneIdx(target);
    setHasUnsavedChanges(true);
  };

  const handleDeleteScene = (idx: number) => {
    if (scenes.length <= 1) {
      setStatusBanner({ type: 'info', text: 'A project must keep at least 1 scene.' });
      setConfirmDeleteSceneIdx(null);
      return;
    }
    const next = scenes.filter((_, i) => i !== idx);
    setScenes(next);
    setActiveSceneIdx(Math.max(0, Math.min(activeSceneIdx, next.length - 1)));
    setConfirmDeleteSceneIdx(null);
    setHasUnsavedChanges(true);
  };

  // Real scene preview via /api/videos/kinetic/preview-scene
  const handlePreviewScene = async () => {
    if (!kineticGate.allowed || !videoGate.allowed) {
      setPreviewState('error');
      setPreviewError(kineticGate.reason || videoGate.reason || 'FFmpeg video composition is unavailable on this host.');
      return;
    }
    if (projectMode !== 'character' || !selectedCharacterId) {
      setPreviewState('error');
      setPreviewError('FFmpeg scene preview requires a linked character portrait. Select a character or switch to Character-based mode.');
      return;
    }
    if (previewState === 'rendering') return;
    setPreviewState('rendering');
    setPreviewError(null);
    try {
      const res = await api('POST', '/videos/kinetic/preview-scene', {
        characterId: selectedCharacterId,
        aspectRatio,
        canvasStyle,
        scene: activeScene,
      });
      setPreviewResult(res);
      setPreviewState('ready');
    } catch (err: any) {
      setPreviewState('error');
      setPreviewError(err?.message || 'Scene preview failed.');
    }
  };

  // Real full timeline render & export
  const handleRenderAndExport = async () => {
    if (!kineticGate.allowed || !videoGate.allowed) {
      setRenderJobStatus('failed');
      setStatusBanner({ type: 'error', text: videoGate.reason || 'Video export unavailable.' });
      return;
    }
    if (projectMode !== 'character' || !selectedCharacterId) {
      setRenderJobStatus('failed');
      setStatusBanner({
        type: 'error',
        text: 'Exporting to MP4 requires a character portrait in the current backend pipeline. General text-only projects can be saved and configured, and exported once linked to a character.',
      });
      return;
    }
    if (renderJobStatus === 'queued' || renderJobStatus === 'preparing' || renderJobStatus === 'rendering' || renderJobStatus === 'finalizing') {
      return; // prevent duplicate submissions
    }
    setRenderJobStatus('preparing');
    setExportedVideo(null);
    setStatusBanner(null);
    try {
      setRenderJobStatus('rendering');
      const composed = await api('POST', '/videos/kinetic/compose-timeline', {
        characterId: selectedCharacterId,
        aspectRatio,
        canvasStyle,
        exportPreset: 'standard_preview',
        scenes: scenes.map((s) => ({
          cameraPreset: s.cameraPreset,
          durationSec: s.durationSec,
          titleText: s.titleText,
          subtitleText: s.subtitleText,
          titlePlacement: s.titlePlacement,
          subtitlePlacement: s.subtitlePlacement,
          showTitle: s.showTitle,
          showSubtitle: s.showSubtitle,
          boxStyle: s.boxStyle,
          transitionToNext: s.transitionToNext,
          mediaType: s.mediaType,
          livingBehavior: s.livingBehavior,
        })),
        audioTrack: audioTrack || undefined,
        audioVolume,
      });
      setComposedResult(composed);
      setRenderJobStatus('finalizing');

      const savedExport = await api('POST', '/videos/kinetic/export', {
        characterId: selectedCharacterId,
        projectId: activeProjectId,
        title: projectName.trim() || 'Video Studio Export',
        description: projectDescription.trim(),
        aspectRatio,
        resolution: composed.probe?.width && composed.probe?.height ? `${composed.probe.width}x${composed.probe.height}` : '1080x1920',
        width: composed.probe?.width || 1080,
        height: composed.probe?.height || 1920,
        durationSec: composed.probe?.durationSec || totalDurationSec,
        fps: composed.probe?.fps || 30,
        videoUrl: composed.videoUrl,
        thumbnailUrl: composed.thumbnailUrl,
        sha256: composed.sha256,
        fileSize: composed.probe?.fileSizeBytes || 0,
        scenes,
        canvasStyle,
        exportPreset: 'standard_preview',
        audioTrack,
      });
      setExportedVideo(savedExport);
      setRenderJobStatus('completed');
      setStatusBanner({ type: 'success', text: `Exported MP4 verified and saved to Video Library.` });
    } catch (err: any) {
      setRenderJobStatus('failed');
      setStatusBanner({ type: 'error', text: err?.message || 'Render/export failed.' });
    }
  };

  const isBusyRendering =
    renderJobStatus === 'queued' ||
    renderJobStatus === 'preparing' ||
    renderJobStatus === 'rendering' ||
    renderJobStatus === 'finalizing';

  return (
    <div style={{ maxWidth: 1360, margin: '0 auto', paddingBottom: 60 }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 14,
          marginBottom: 16,
          padding: '20px 24px',
          background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.85) 0%, rgba(15, 23, 42, 0.96) 100%)',
          borderRadius: 16,
          border: '1px solid rgba(245, 158, 11, 0.3)',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 23, color: '#f8fafc' }}>Video Studio: Sequential Video Composition</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#94a3b8' }}>
            Create character-based or general text projects, arrange scenes, configure camera movement &amp; audio, preview, and export MP4.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-outline" onClick={() => setShowNewProjectModal(true)}>
            + New Project
          </button>
          <button
            type="button"
            className="btn btn-gold"
            onClick={handleSaveProject}
            disabled={savingProject}
            style={{ fontWeight: 700 }}
          >
            {savingProject ? 'Saving...' : hasUnsavedChanges ? 'Save Project *' : 'Save Project'}
          </button>
        </div>
      </div>

      {/* Honest Capability Bar */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        <span
          style={{
            fontSize: 11,
            padding: '4px 10px',
            borderRadius: 6,
            background: videoGate.allowed ? 'rgba(22, 163, 74, 0.14)' : 'rgba(239, 68, 68, 0.14)',
            border: `1px solid ${videoGate.allowed ? 'rgba(74, 222, 128, 0.4)' : 'rgba(248, 113, 113, 0.4)'}`,
            color: videoGate.allowed ? '#4ade80' : '#f87171',
          }}
        >
          FFmpeg Video Composition &amp; Export: {videoGate.normalizedState}
        </span>
        <span
          style={{
            fontSize: 11,
            padding: '4px 10px',
            borderRadius: 6,
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(251, 191, 36, 0.35)',
            color: '#fbbf24',
          }}
        >
          Neural Portrait Animation: {neuralGate.normalizedState} (Camera movement is not neural animation)
        </span>
        <span
          style={{
            fontSize: 11,
            padding: '4px 10px',
            borderRadius: 6,
            background: 'rgba(100, 116, 139, 0.16)',
            border: '1px solid rgba(148, 163, 184, 0.35)',
            color: '#cbd5e1',
          }}
        >
          Facial Animation: {livingGate.allowed ? 'EXPERIMENTAL (Blink gate failed)' : livingGate.normalizedState}
        </span>
      </div>

      {capError && (
        <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, fontSize: 12, background: 'rgba(245, 158, 11, 0.12)', color: '#fbbf24' }}>
          {capError}
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          style={{
            marginBottom: 14,
            padding: '10px 14px',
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
          <button type="button" onClick={() => setStatusBanner(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
            ✕
          </button>
        </div>
      )}

      {/* Project Setup & Mode Bar */}
      <div className="card" style={{ padding: 16, marginBottom: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, alignItems: 'end' }}>
          <div>
            <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>Open Saved Project</label>
            <select
              aria-label="Open Saved Project"
              value={activeProjectId || ''}
              onChange={(e) => {
                const id = Number(e.target.value);
                const found = projects.find((p) => p.id === id);
                if (found) openProjectRecord(found);
              }}
              style={{ width: '100%', padding: '7px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
            >
              <option value="">-- Current / Unsaved Draft --</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  #{p.id} · {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>Project Name</label>
            <input
              aria-label="Project Name"
              value={projectName}
              onChange={(e) => {
                setProjectName(e.target.value);
                setHasUnsavedChanges(true);
              }}
              style={{ width: '100%', padding: '7px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>Project Mode</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`btn ${projectMode === 'character' ? 'btn-gold' : 'btn-outline'}`}
                onClick={() => {
                  setProjectMode('character');
                  if (!selectedCharacterId && characters.length > 0) setSelectedCharacterId(characters[0].id);
                  setHasUnsavedChanges(true);
                }}
                style={{ flex: 1, fontSize: 11, padding: '6px 8px' }}
              >
                Character Video
              </button>
              <button
                type="button"
                className={`btn ${projectMode === 'general' ? 'btn-gold' : 'btn-outline'}`}
                onClick={() => {
                  setProjectMode('general');
                  setHasUnsavedChanges(true);
                }}
                style={{ flex: 1, fontSize: 11, padding: '6px 8px' }}
              >
                General Text Project
              </button>
            </div>
          </div>

          {projectMode === 'character' && (
            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>Saved Character</label>
              <select
                aria-label="Select Character"
                value={selectedCharacterId || ''}
                onChange={(e) => {
                  setSelectedCharacterId(Number(e.target.value) || null);
                  setHasUnsavedChanges(true);
                }}
                style={{ width: '100%', padding: '7px 10px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              >
                <option value="">-- Select Character --</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.id} · {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Main 3-Column Workspace: A. Scene Nav | B. Main Preview | C. Inspector */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: 16,
          marginBottom: 18,
          alignItems: 'start',
        }}
      >
        {/* Area A: Project & Scene Navigation */}
        <div className="card" style={{ padding: 16, margin: 0, border: '1px solid #1e293b', background: '#0d1322' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15, color: '#f8fafc' }}>A. Scenes ({scenes.length}/5)</h3>
            <button type="button" className="btn btn-outline" onClick={handleAddScene} style={{ fontSize: 11, padding: '4px 10px' }}>
              + Add Scene
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {scenes.map((sc, idx) => {
              const isActive = idx === activeSceneIdx;
              return (
                <div
                  key={sc.id}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    background: '#090d16',
                    border: isActive ? '2px solid #f59e0b' : '1px solid #1e293b',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => setActiveSceneIdx(idx)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#f8fafc',
                        fontWeight: 700,
                        fontSize: 13,
                        cursor: 'pointer',
                        textAlign: 'left',
                        padding: 0,
                        flex: 1,
                      }}
                    >
                      {idx + 1}. {sc.title} ({sc.durationSec}s)
                    </button>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        aria-label={`Move scene ${idx + 1} up`}
                        disabled={idx === 0}
                        onClick={() => handleMoveScene(idx, -1)}
                        className="btn btn-outline"
                        style={{ fontSize: 10, padding: '2px 6px' }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Move scene ${idx + 1} down`}
                        disabled={idx === scenes.length - 1}
                        onClick={() => handleMoveScene(idx, 1)}
                        className="btn btn-outline"
                        style={{ fontSize: 10, padding: '2px 6px' }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={`Duplicate scene ${idx + 1}`}
                        onClick={() => handleDuplicateScene(idx)}
                        className="btn btn-outline"
                        style={{ fontSize: 10, padding: '2px 6px' }}
                      >
                        Dup
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete scene ${idx + 1}`}
                        onClick={() => setConfirmDeleteSceneIdx(idx)}
                        className="btn btn-danger"
                        style={{ fontSize: 10, padding: '2px 6px' }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                    {CAMERA_LABELS[sc.cameraPreset] || sc.cameraPreset} · Transition: {sc.transitionToNext}
                  </div>
                  {confirmDeleteSceneIdx === idx && (
                    <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 8px', borderRadius: 6, background: 'rgba(239, 68, 68, 0.14)' }}>
                      <span style={{ fontSize: 11, color: '#fca5a5' }}>Delete scene?</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn btn-danger" style={{ fontSize: 10, padding: '2px 8px' }} onClick={() => handleDeleteScene(idx)}>
                          Confirm
                        </button>
                        <button type="button" className="btn btn-outline" style={{ fontSize: 10, padding: '2px 8px' }} onClick={() => setConfirmDeleteSceneIdx(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Area B: Main Preview & Render/Export */}
        <div className="card" style={{ padding: 16, margin: 0, border: '1px solid #1e293b', background: '#0d1322' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 15, color: '#f8fafc' }}>B. Preview &amp; Export</h3>
              <div style={{ fontSize: 11, color: '#94a3b8' }}>
                Output: {ASPECT_RESOLUTIONS[aspectRatio]} · 30fps · {totalDurationSec}s total
              </div>
            </div>
            <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: '#1e293b', color: '#38bdf8' }}>
              {renderJobStatus !== 'idle' ? `EXPORT: ${renderJobStatus.toUpperCase()}` : `PREVIEW: ${previewState.toUpperCase()}`}
            </span>
          </div>

          <div
            style={{
              minHeight: 300,
              borderRadius: 12,
              background: '#090d16',
              border: '1px solid #1e293b',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
              marginBottom: 12,
            }}
          >
            {exportedVideo?.video?.videoUrl || exportedVideo?.videoUrl || composedResult?.videoUrl || previewResult?.clipUrl ? (
              <video
                key={exportedVideo?.video?.videoUrl || exportedVideo?.videoUrl || composedResult?.videoUrl || previewResult?.clipUrl}
                src={exportedVideo?.video?.videoUrl || exportedVideo?.videoUrl || composedResult?.videoUrl || previewResult?.clipUrl}
                controls
                style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8 }}
              />
            ) : projectMode === 'character' && selectedCharacter?.referenceImage ? (
              <div style={{ textAlign: 'center' }}>
                <img
                  src={selectedCharacter.referenceImage}
                  alt={selectedCharacter.name}
                  style={{ maxHeight: 240, borderRadius: 10, objectFit: 'cover', border: '1px solid #334155' }}
                />
                <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 8 }}>
                  Static Portrait Reference: <b>{selectedCharacter.name}</b> (#{selectedCharacter.id})
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>
                  Click "Preview Scene" or "Render &amp; Export MP4" to generate real FFmpeg video output.
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', color: '#94a3b8', fontSize: 12 }}>
                <div style={{ fontSize: 28, marginBottom: 6 }}>🎬</div>
                <div>
                  {projectMode === 'general'
                    ? `General Text Project: "${activeScene?.titleText || activeScene?.title}"`
                    : 'Select a saved character to preview and export.'}
                </div>
              </div>
            )}
          </div>

          {previewError && (
            <div style={{ marginBottom: 10, padding: '8px 10px', borderRadius: 6, fontSize: 11, background: 'rgba(239, 68, 68, 0.12)', color: '#fca5a5' }}>
              {previewError}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={handlePreviewScene}
              disabled={previewState === 'rendering' || !kineticGate.allowed}
              style={{ flex: 1 }}
            >
              {previewState === 'rendering' ? 'Rendering Preview...' : 'Preview Scene (FFmpeg)'}
            </button>
            <button
              type="button"
              className="btn btn-gold"
              onClick={handleRenderAndExport}
              disabled={isBusyRendering || !videoGate.allowed}
              style={{ flex: 1, fontWeight: 700 }}
            >
              {isBusyRendering ? `Exporting (${renderJobStatus})...` : 'Render & Export MP4'}
            </button>
          </div>

          {onGoToAssetLibrary && exportedVideo && (
            <div style={{ marginTop: 10, textAlign: 'center' }}>
              <button type="button" className="btn btn-outline" onClick={onGoToAssetLibrary} style={{ fontSize: 12 }}>
                Open Asset Library →
              </button>
            </div>
          )}
        </div>

        {/* Area C: Scene & Format Inspector */}
        <div className="card" style={{ padding: 16, margin: 0, border: '1px solid #1e293b', background: '#0d1322' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 15, color: '#f8fafc' }}>
            C. Inspector: {activeScene?.title}
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Scene Title</label>
                <input
                  value={activeScene?.title || ''}
                  onChange={(e) => updateScene({ title: e.target.value })}
                  style={{ width: '100%', padding: '6px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Duration (s)</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={activeScene?.durationSec || 3}
                  onChange={(e) => updateScene({ durationSec: Math.max(1, Math.min(10, Number(e.target.value) || 3)) })}
                  style={{ width: '100%', padding: '6px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Camera Movement (FFmpeg Filter)</label>
              <select
                aria-label="Camera Movement"
                value={activeScene?.cameraPreset || 'push_in'}
                onChange={(e) => updateScene({ cameraPreset: e.target.value })}
                style={{ width: '100%', padding: '6px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              >
                {Object.entries(CAMERA_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Transition to Next Scene</label>
              <select
                aria-label="Transition"
                value={activeScene?.transitionToNext || 'crossfade'}
                onChange={(e) => updateScene({ transitionToNext: e.target.value as any })}
                style={{ width: '100%', padding: '6px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              >
                <option value="crossfade">Crossfade</option>
                <option value="fade_black">Fade to Black</option>
                <option value="wipe_left">Wipe Left</option>
                <option value="cut">Hard Cut</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Overlay Title Text</label>
              <input
                value={activeScene?.titleText || ''}
                onChange={(e) => updateScene({ titleText: e.target.value })}
                style={{ width: '100%', padding: '6px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>Subtitle Text</label>
              <input
                value={activeScene?.subtitleText || ''}
                onChange={(e) => updateScene({ subtitleText: e.target.value, showSubtitle: Boolean(e.target.value.trim()) })}
                placeholder="Optional scene subtitle..."
                style={{ width: '100%', padding: '6px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
              />
            </div>

            <div style={{ borderTop: '1px solid #1e293b', paddingTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#cbd5e1', marginBottom: 6 }}>Project Output &amp; Audio</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>Aspect Ratio</label>
                  <select
                    aria-label="Aspect Ratio"
                    value={aspectRatio}
                    onChange={(e) => {
                      setAspectRatio(e.target.value as any);
                      setHasUnsavedChanges(true);
                    }}
                    style={{ width: '100%', padding: '5px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 11 }}
                  >
                    <option value="9:16">9:16 Vertical (1080x1920)</option>
                    <option value="16:9">16:9 Landscape (1920x1080)</option>
                    <option value="1:1">1:1 Square (1080x1080)</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>Canvas Framing</label>
                  <select
                    aria-label="Canvas Framing"
                    value={canvasStyle}
                    onChange={(e) => {
                      setCanvasStyle(e.target.value as any);
                      setHasUnsavedChanges(true);
                    }}
                    style={{ width: '100%', padding: '5px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 11 }}
                  >
                    <option value="stage_matte">Stage Matte</option>
                    <option value="blurred_backdrop">Blurred Backdrop</option>
                    <option value="cinematic_letterbox">Letterbox</option>
                    <option value="full_bleed">Full Bleed</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginTop: 8 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>Background Audio</label>
                  <select
                    aria-label="Background Audio"
                    value={audioTrack}
                    onChange={(e) => {
                      setAudioTrack(e.target.value);
                      setHasUnsavedChanges(true);
                    }}
                    style={{ width: '100%', padding: '5px 8px', borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155', fontSize: 11 }}
                  >
                    <option value="">Silent (No Audio)</option>
                    {(presets?.bgmTracks || [{ id: 'auravo_ambient_lounge', name: 'Auravo Ambient Lounge' }]).map((t: any) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>
                    Volume ({Math.round(audioVolume * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={audioVolume}
                    onChange={(e) => {
                      setAudioVolume(Number(e.target.value));
                      setHasUnsavedChanges(true);
                    }}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {projectMode === 'character' && selectedCharacterId && onAnimateMore && (
                <div style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => onAnimateMore(selectedCharacterId)}
                    style={{ width: '100%', fontSize: 11, padding: '5px 8px' }}
                  >
                    Open Motion Studio for Character ({animations.length} saved 2D animations)
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Area D: Scene Sequence Timeline */}
      <div className="card" style={{ padding: 16, margin: 0, border: '1px solid #1e293b', background: '#0d1322' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 15, color: '#f8fafc' }}>D. Scene Sequence Timeline</h3>
          <span style={{ fontSize: 12, color: '#94a3b8' }}>
            {scenes.length} sequential scenes · Total Duration: <b>{totalDurationSec}s</b> · Audio: {audioTrack || 'Silent'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
          {scenes.map((sc, idx) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => setActiveSceneIdx(idx)}
              style={{
                minWidth: 180,
                flex: sc.durationSec,
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 8,
                cursor: 'pointer',
                background: idx === activeSceneIdx ? 'rgba(245, 158, 11, 0.14)' : '#090d16',
                border: idx === activeSceneIdx ? '2px solid #f59e0b' : '1px solid #334155',
                color: '#f8fafc',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700 }}>
                {idx + 1}. {sc.title}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                {sc.durationSec}s · {CAMERA_LABELS[sc.cameraPreset] || sc.cameraPreset}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Phase 1 Photorealistic Eye Gaze & Facial Performance Boundary */}
      <PhotorealisticFacePanel selectedCharacterId={selectedCharacterId} api={api} />

      {/* New Project Modal */}
      {showNewProjectModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create New Video Project"
          onClick={() => setShowNewProjectModal(false)}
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
          <form
            onSubmit={handleCreateNewProject}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#0d1322',
              border: '1px solid #334155',
              borderRadius: 14,
              maxWidth: 460,
              width: '100%',
              padding: 22,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <h3 style={{ margin: 0, color: '#f8fafc' }}>Create New Video Project</h3>
            <div>
              <label style={{ display: 'block', fontSize: 12, color: '#cbd5e1', marginBottom: 4 }}>Project Name *</label>
              <input
                required
                value={newProjTitle}
                onChange={(e) => setNewProjTitle(e.target.value)}
                placeholder="e.g., Aria Brand Reel"
                style={{ width: '100%', padding: 8, borderRadius: 6, background: '#090d16', color: '#f8fafc', border: '1px solid #334155' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, color: '#cbd5e1', marginBottom: 4 }}>Starting Path</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn ${newProjMode === 'character' ? 'btn-gold' : 'btn-outline'}`}
                  onClick={() => setNewProjMode('character')}
                  style={{ flex: 1 }}
                >
                  Character-Based
                </button>
                <button
                  type="button"
                  className={`btn ${newProjMode === 'general' ? 'btn-gold' : 'btn-outline'}`}
                  onClick={() => setNewProjMode('general')}
                  style={{ flex: 1 }}
                >
                  General Text-Based
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowNewProjectModal(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-gold" disabled={savingProject}>
                {savingProject ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
