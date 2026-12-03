import { useEffect, useState } from 'react';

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
    if (!r.ok) {
      const err: any = new Error(data?.error || data?.message || `HTTP ${r.status}`);
      err.status = r.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return null;
};

type StageKey = 'brief' | 'narration' | 'scenes' | 'characters' | 'motion' | 'video';

const STAGE_LABELS: Array<{ key: StageKey; label: string }> = [
  { key: 'brief', label: '1. Project Brief' },
  { key: 'narration', label: '2. Narration & Script' },
  { key: 'scenes', label: '3. Scenes & Story' },
  { key: 'characters', label: '4. Characters' },
  { key: 'motion', label: '5. Motion & Shots' },
  { key: 'video', label: '6. Video Prep' },
];

function badgeForStage(st?: string) {
  switch (st) {
    case 'APPROVED':
      return { text: 'Approved', bg: '#064e3b', color: '#6ee7b7' };
    case 'PREPARATION_ONLY':
      return { text: 'Prepared (Local)', bg: '#1e3a8a', color: '#93c5fd' };
    case 'READY_FOR_REVIEW':
      return { text: 'Needs Review', bg: '#78350f', color: '#fde68a' };
    case 'IN_PROGRESS':
      return { text: 'In Progress', bg: '#1e293b', color: '#cbd5e1' };
    case 'BLOCKED':
      return { text: 'Blocked', bg: '#7f1d1d', color: '#fca5a5' };
    default:
      return { text: 'Not Started', bg: '#0f172a', color: '#64748b' };
  }
}

export function ConnectedWorkspace({
  onOpenVideoStudio,
  onOpenNarrationStudio,
}: {
  onOpenVideoStudio?: (narrationProjectId?: number | null) => void;
  onOpenNarrationStudio?: () => void;
}) {
  const [projects, setProjects] = useState<any[]>([]);
  const [activeProject, setActiveProject] = useState<any | null>(null);
  const [savedCharacters, setSavedCharacters] = useState<any[]>([]);
  const [stage, setStage] = useState<StageKey>('brief');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  const handleApiError = (e: any) => {
    if (e?.status === 409 && e?.data?.error === 'CONFLICT_STALE_REVISION') {
      setConflictNotice(e.data.message || 'This project was updated in another session. Reload the latest version before saving.');
      return;
    }
    setErr(e?.message || 'Request failed.');
  };

  // Brief form
  const [newName, setNewName] = useState('');
  const [newBrief, setNewBrief] = useState('');
  const [newDuration, setNewDuration] = useState(60);
  const [newLang, setNewLang] = useState<'en' | 'bn' | 'en-bn'>('en');

  // Narration script editor
  const [scriptDraft, setScriptDraft] = useState('');

  // Confirm replace scenes when scenes already exist
  const [confirmReplaceScenes, setConfirmReplaceScenes] = useState(false);

  // New character form (Stage 4)
  const [charSceneId, setCharSceneId] = useState<string>('');
  const [newCharName, setNewCharName] = useState('');
  const [newCharBio, setNewCharBio] = useState('');
  const [newCharVoice, setNewCharVoice] = useState('');

  // Video prep form (Stage 6)
  const [videoAspect, setVideoAspect] = useState<'9:16' | '16:9' | '1:1'>('9:16');

  const loadList = async () => {
    const [pRes, cRes] = await Promise.all([
      api('GET', '/workflow/projects'),
      api('GET', '/characters').catch(() => []),
    ]);
    setProjects(pRes?.projects || []);
    setSavedCharacters(Array.isArray(cRes) ? cRes : []);
  };

  useEffect(() => {
    loadList().catch((e) => setErr(e.message));
  }, []);

  const syncProject = (proj: any) => {
    setActiveProject(proj);
    setScriptDraft(proj?.metadata?.narration?.script || '');
    setVideoAspect(proj?.metadata?.videoPlan?.aspectRatio || '9:16');
    if (proj?.metadata?.scenes?.length > 0 && !charSceneId) {
      setCharSceneId(proj.metadata.scenes[0].id);
    }
  };

  const openProject = async (id: number) => {
    setErr(null);
    setMsg(null);
    try {
      const res = await api('GET', `/workflow/projects/${id}`);
      syncProject(res.project);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newBrief.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api('POST', '/workflow/projects', {
        name: newName.trim(),
        storyBrief: newBrief.trim(),
        targetDurationSec: newDuration,
        language: newLang,
      });
      setNewName('');
      setNewBrief('');
      syncProject(res.project);
      await loadList();
      setStage('narration');
      setMsg(`Created project "${res.project.name}". Next: write or generate your narration script.`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateNarration = async () => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api('POST', `/workflow/projects/${activeProject.id}/narration/generate`, {
        confirmOverwriteApproved: true,
      });
      syncProject(res.project);
      await loadList();
      setMsg(
        res.generation?.isLlmGenerated
          ? `Script drafted (${res.generation.wordCount} words). Review, edit, and approve when ready.`
          : 'Starter draft created (AI writer unavailable). Edit freely and approve when ready.'
      );
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOrApproveNarration = async (approve: boolean) => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setConflictNotice(null);
    setMsg(null);
    try {
      const res = await api('PATCH', `/workflow/projects/${activeProject.id}/narration`, {
        script: scriptDraft,
        approve,
        expectedRevision: activeProject.metadata?.revision,
      });
      syncProject(res.project);
      await loadList();
      setMsg(approve ? 'Script approved. You can now build your scenes.' : 'Script draft saved.');
    } catch (e: any) {
      handleApiError(e);
    } finally {
      setBusy(false);
    }
  };

  const handleBuildScenes = async (confirmReplace = false) => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api('POST', `/workflow/projects/${activeProject.id}/scenes/from-narration`, {
        confirmReplace,
      });
      setConfirmReplaceScenes(false);
      syncProject(res.project);
      await loadList();
      setStage('scenes');
      setMsg('Scenes created from your approved script.');
    } catch (e: any) {
      if (e.status === 409) {
        setConfirmReplaceScenes(true);
      } else {
        setErr(e.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const saveScenes = async (nextScenes: any[], notice: string) => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setConflictNotice(null);
    try {
      const res = await api('PUT', `/workflow/projects/${activeProject.id}/scenes`, {
        scenes: nextScenes,
        expectedRevision: activeProject.metadata?.revision,
      });
      syncProject(res.project);
      await loadList();
      setMsg(notice);
    } catch (e: any) {
      handleApiError(e);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCharacter = async (sceneId: string, charId: number, currentIds: number[]) => {
    if (!activeProject) return;
    const exists = currentIds.includes(charId);
    const nextIds = exists ? currentIds.filter((id) => id !== charId) : [...currentIds, charId];
    setBusy(true);
    setErr(null);
    try {
      const res = await api('PUT', `/workflow/projects/${activeProject.id}/scenes/${sceneId}/characters`, {
        characterIds: nextIds,
      });
      syncProject(res.project);
      await loadList();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndAssignChar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newCharName.trim()) return;
    const targetScene = charSceneId || activeProject.metadata.scenes[0]?.id;
    if (!targetScene) {
      setErr('Create scenes first before assigning a character.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await api('PUT', `/workflow/projects/${activeProject.id}/scenes/${targetScene}/characters`, {
        createCharacter: {
          name: newCharName.trim(),
          description: newCharBio.trim(),
          voiceStyle: newCharVoice.trim(),
        },
      });
      setNewCharName('');
      setNewCharBio('');
      setNewCharVoice('');
      syncProject(res.project);
      await loadList();
      setMsg('Character saved to your Character Library and assigned to the scene.');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMotion = async (scene: any) => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setConflictNotice(null);
    try {
      const res = await api('PUT', `/workflow/projects/${activeProject.id}/scenes/${scene.id}/motion`, {
        ...scene.motion,
        expectedRevision: activeProject.metadata?.revision,
      });
      syncProject(res.project);
      await loadList();
      setMsg(`Saved motion & camera plan for "${scene.title}".`);
    } catch (e: any) {
      handleApiError(e);
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareVideo = async () => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setConflictNotice(null);
    try {
      const res = await api('POST', `/workflow/projects/${activeProject.id}/video-prepare`, {
        title: activeProject.name,
        aspectRatio: videoAspect,
        expectedRevision: activeProject.metadata?.revision,
      });
      syncProject(res.project);
      await loadList();
      setMsg('Video project prepared with all scenes, characters, and motion plans.');
    } catch (e: any) {
      handleApiError(e);
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (stageKey: 'scenes' | 'characters' | 'motion' | 'video' | 'all') => {
    if (!activeProject) return;
    setBusy(true);
    setErr(null);
    setConflictNotice(null);
    try {
      const res = await api('POST', `/workflow/projects/${activeProject.id}/reconcile`, {
        stage: stageKey,
        expectedRevision: activeProject.metadata?.revision,
      });
      syncProject(res.project);
      await loadList();
      setMsg('Marked downstream stages as reviewed and in sync.');
    } catch (e: any) {
      handleApiError(e);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProject = async (projId: number, projName: string) => {
    if (!window.confirm(`Delete project "${projName}"? Shared characters in your library will be preserved.`)) return;
    setBusy(true);
    setErr(null);
    try {
      await api('DELETE', `/workflow/projects/${projId}`);
      if (activeProject?.id === projId) setActiveProject(null);
      await loadList();
      setMsg(`Deleted project "${projName}". Shared characters were preserved.`);
    } catch (e: any) {
      handleApiError(e);
    } finally {
      setBusy(false);
    }
  };

  const scenes: any[] = activeProject?.metadata?.scenes || [];
  const stages = activeProject?.stages;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 21, color: '#f8fafc' }}>🎬 Connected Story Workflow</h2>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#94a3b8' }}>
            One continuous project from brief to narration, scenes, characters, motion planning, and video preparation.
          </p>
        </div>
        {activeProject && (
          <button type="button" className="btn btn-outline" onClick={() => setActiveProject(null)}>
            ← All Projects
          </button>
        )}
      </div>

      {err && <div style={{ padding: 10, borderRadius: 8, border: '1px solid #ef4444', color: '#fca5a5', fontSize: 12 }}>{err}</div>}
      {msg && <div style={{ padding: 10, borderRadius: 8, border: '1px solid #10b981', color: '#6ee7b7', fontSize: 12 }}>{msg}</div>}
      {conflictNotice && activeProject && (
        <div style={{ padding: 10, borderRadius: 8, border: '1px solid #ef4444', background: '#1a0b0e', color: '#fca5a5', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span><b>Update Conflict:</b> {conflictNotice}</span>
          <button
            type="button"
            className="btn btn-gold"
            style={{ fontSize: 11 }}
            onClick={() => {
              setConflictNotice(null);
              openProject(activeProject.id);
            }}
          >
            Reload Latest Project
          </button>
        </div>
      )}

      {!activeProject ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>Start a New Connected Project</h3>
            <form onSubmit={handleCreateProject} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input className="input" required placeholder="Project title (e.g., Rising After Failure)" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <textarea className="input" required rows={3} placeholder="Describe your story idea or brief..." value={newBrief} onChange={(e) => setNewBrief(e.target.value)} />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <select className="input" value={newLang} onChange={(e) => setNewLang(e.target.value as any)}>
                  <option value="en">English</option>
                  <option value="bn">Bengali (বাংলা)</option>
                  <option value="en-bn">Mixed (EN + BN)</option>
                </select>
                <input className="input" type="number" min={15} max={300} value={newDuration} onChange={(e) => setNewDuration(Number(e.target.value) || 60)} />
              </div>
              <button type="submit" className="btn btn-gold" disabled={busy}>
                {busy ? 'Creating...' : 'Create Project & Start Narration →'}
              </button>
            </form>
          </div>

          <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 16, color: '#f8fafc' }}>Saved Connected Projects ({projects.length})</h3>
            {projects.length === 0 ? (
              <div style={{ fontSize: 12, color: '#94a3b8' }}>No connected projects yet. Create one on the left to begin.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {projects.map((p) => (
                  <div key={p.id} style={{ padding: 10, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>{p.name}</div>
                      <div style={{ fontSize: 11, color: '#94a3b8' }}>
                        Scenes: {p.metadata?.scenes?.length || 0} · Script: {p.stages?.narration} · Video: {p.stages?.video}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 10px' }} onClick={() => openProject(p.id)}>
                        Open
                      </button>
                      <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 8px', color: '#fca5a5' }} onClick={() => handleDeleteProject(p.id, p.name)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 6-Stage Progression Bar */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {STAGE_LABELS.map((s) => {
              const b = badgeForStage(stages?.[s.key]);
              return (
                <button
                  key={s.key}
                  type="button"
                  className={`btn ${stage === s.key ? 'btn-gold' : 'btn-outline'}`}
                  onClick={() => setStage(s.key)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}
                >
                  <span>{s.label}</span>
                  <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: b.bg, color: b.color }}>{b.text}</span>
                </button>
              );
            })}
          </div>

          {(stages?.stale?.scenes || stages?.stale?.characters || stages?.stale?.motion || stages?.stale?.video) && (
            <div style={{ padding: 12, borderRadius: 8, border: '1px solid #f59e0b', background: 'rgba(245,158,11,0.12)', color: '#fde68a', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <b>Downstream stages need review (your existing work is preserved):</b>
                {stages.staleReasons?.scenes && <span>• Scenes: {stages.staleReasons.scenes}</span>}
                {stages.staleReasons?.characters && <span>• Characters: {stages.staleReasons.characters}</span>}
                {stages.staleReasons?.motion && <span>• Motion: {stages.staleReasons.motion}</span>}
                {stages.staleReasons?.video && <span>• Video Prep: {stages.staleReasons.video}</span>}
              </div>
              <button type="button" className="btn btn-outline" style={{ fontSize: 11 }} onClick={() => handleReconcile('all')}>
                Mark All Reviewed
              </button>
            </div>
          )}

          {/* Stage 1: Brief */}
          {stage === 'brief' && (
            <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Stage 1 — Project Brief</h3>
              <div style={{ fontSize: 13, color: '#cbd5e1' }}><b>Title:</b> {activeProject.name}</div>
              <div style={{ fontSize: 13, color: '#cbd5e1' }}><b>Brief:</b> {activeProject.metadata.storyBrief}</div>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                Language: {activeProject.metadata.language.toUpperCase()} · Target Duration: {activeProject.metadata.targetDurationSec}s
              </div>
              <div>
                <button type="button" className="btn btn-gold" onClick={() => setStage('narration')}>
                  Continue to Narration &amp; Script →
                </button>
              </div>
            </div>
          )}

          {/* Stage 2: Narration & Script */}
          {stage === 'narration' && (
            <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Stage 2 — Narration &amp; Script</h3>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-outline" disabled={busy} onClick={handleGenerateNarration}>
                    {busy ? 'Working...' : '✨ Draft Script'}
                  </button>
                  {onOpenNarrationStudio && (
                    <button type="button" className="btn btn-outline" onClick={onOpenNarrationStudio}>
                      Open Audio Studio
                    </button>
                  )}
                </div>
              </div>
              <textarea
                className="input"
                rows={8}
                value={scriptDraft}
                onChange={(e) => setScriptDraft(e.target.value)}
                placeholder="Generate a draft or write your narration script here..."
              />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-outline" disabled={busy} onClick={() => handleSaveOrApproveNarration(false)}>
                  Save Draft
                </button>
                <button type="button" className="btn btn-gold" disabled={busy || !scriptDraft.trim()} onClick={() => handleSaveOrApproveNarration(true)}>
                  {activeProject.metadata.narration.isApproved ? '✓ Approved' : 'Approve Script'}
                </button>
                {activeProject.metadata.narration.isApproved && (
                  <button type="button" className="btn btn-outline" disabled={busy} onClick={() => handleBuildScenes(false)}>
                    Build Scenes from Approved Script →
                  </button>
                )}
              </div>
              {confirmReplaceScenes && (
                <div style={{ padding: 10, borderRadius: 8, border: '1px solid #f59e0b', background: '#1c1917', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <span style={{ color: '#fde68a' }}>Existing scenes will be replaced. Confirm replacing scenes from your approved script?</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-gold" style={{ fontSize: 11 }} onClick={() => handleBuildScenes(true)}>Confirm Replace</button>
                    <button type="button" className="btn btn-outline" style={{ fontSize: 11 }} onClick={() => setConfirmReplaceScenes(false)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Stage 3: Scenes & Story */}
          {stage === 'scenes' && (
            <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Stage 3 — Scenes &amp; Story ({scenes.length})</h3>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() =>
                      saveScenes(
                        [
                          ...scenes,
                          {
                            id: `scene_${Date.now()}`,
                            sceneNumber: scenes.length + 1,
                            title: `Scene ${scenes.length + 1}`,
                            summary: 'New scene',
                            narrationSegment: '',
                            dialogue: '',
                            characterIds: [],
                            location: '',
                            visualDescription: '',
                            shotPlan: 'Medium shot',
                            durationSec: 10,
                            status: 'IN_PROGRESS',
                            source: 'MANUAL',
                            motion: { movement: 'Natural subtle motion', gesture: '', posture: '', cameraFraming: 'medium', cameraMovement: 'push_in', shotDurationSec: 10, status: 'NOT_STARTED' },
                          },
                        ],
                        'Added new scene.'
                      )
                    }
                  >
                    + Add Scene
                  </button>
                  <button type="button" className="btn btn-gold" onClick={() => setStage('characters')}>
                    Continue to Characters →
                  </button>
                </div>
              </div>

              {scenes.length === 0 ? (
                <div style={{ fontSize: 12, color: '#94a3b8' }}>No scenes yet. Approve your script in Stage 2 and click "Build Scenes from Approved Script", or add a scene manually.</div>
              ) : (
                scenes.map((sc, idx) => (
                  <div key={sc.id} style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <input
                        className="input"
                        value={sc.title}
                        onChange={(e) => {
                          const copy = scenes.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x));
                          setActiveProject({ ...activeProject, metadata: { ...activeProject.metadata, scenes: copy } });
                        }}
                        style={{ fontWeight: 700, flex: 1 }}
                      />
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={idx === 0}
                          onClick={() => {
                            const copy = [...scenes];
                            [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                            saveScenes(copy, 'Reordered scenes.');
                          }}
                          style={{ fontSize: 11, padding: '4px 8px' }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={idx === scenes.length - 1}
                          onClick={() => {
                            const copy = [...scenes];
                            [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                            saveScenes(copy, 'Reordered scenes.');
                          }}
                          style={{ fontSize: 11, padding: '4px 8px' }}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => {
                            if (window.confirm(`Delete "${sc.title}"?`)) {
                              saveScenes(scenes.filter((_, i) => i !== idx), 'Deleted scene.');
                            }
                          }}
                          style={{ fontSize: 11, padding: '4px 8px', color: '#fca5a5' }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <textarea
                      className="input"
                      rows={2}
                      value={sc.narrationSegment}
                      onChange={(e) => {
                        const copy = scenes.map((x, i) => (i === idx ? { ...x, narrationSegment: e.target.value } : x));
                        setActiveProject({ ...activeProject, metadata: { ...activeProject.metadata, scenes: copy } });
                      }}
                      placeholder="Narration segment..."
                    />
                    <input
                      className="input"
                      value={sc.visualDescription}
                      onChange={(e) => {
                        const copy = scenes.map((x, i) => (i === idx ? { ...x, visualDescription: e.target.value } : x));
                        setActiveProject({ ...activeProject, metadata: { ...activeProject.metadata, scenes: copy } });
                      }}
                      placeholder="Visual description / setting..."
                    />
                  </div>
                ))
              )}

              {scenes.length > 0 && (
                <div>
                  <button type="button" className="btn btn-outline" disabled={busy} onClick={() => saveScenes(scenes, 'Saved scene changes.')}>
                    Save Scene Edits
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Stage 4: Characters */}
          {stage === 'characters' && (
            <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Stage 4 — Characters</h3>
              {!activeProject.capabilities?.imageGenerationReady && (
                <div style={{ padding: 8, borderRadius: 6, background: '#090d16', border: '1px solid #334155', color: '#93c5fd', fontSize: 12 }}>
                  Preparation mode: You can assign saved characters or prepare new character descriptions now without portrait image hardware.
                </div>
              )}
              {scenes.map((sc) => (
                <div key={sc.id} style={{ padding: 10, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>Scene {sc.sceneNumber}: {sc.title}</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {savedCharacters.length === 0 ? (
                      <span style={{ fontSize: 12, color: '#94a3b8' }}>No saved characters yet. Create one below.</span>
                    ) : (
                      savedCharacters.map((ch) => {
                        const checked = (sc.characterIds || []).includes(ch.id);
                        return (
                          <label key={ch.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#cbd5e1', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleCharacter(sc.id, ch.id, sc.characterIds || [])}
                            />
                            {ch.name}
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              ))}

              <form onSubmit={handleCreateAndAssignChar} style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b style={{ fontSize: 12, color: '#f8fafc' }}>Prepare &amp; Save a New Character</b>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                  <select className="input" value={charSceneId} onChange={(e) => setCharSceneId(e.target.value)}>
                    {scenes.map((s) => (
                      <option key={s.id} value={s.id}>Scene {s.sceneNumber}: {s.title}</option>
                    ))}
                  </select>
                  <input className="input" required placeholder="Character name" value={newCharName} onChange={(e) => setNewCharName(e.target.value)} />
                  <input className="input" placeholder="Voice / speaking style" value={newCharVoice} onChange={(e) => setNewCharVoice(e.target.value)} />
                </div>
                <input className="input" placeholder="Character role & description" value={newCharBio} onChange={(e) => setNewCharBio(e.target.value)} />
                <div>
                  <button type="submit" className="btn btn-gold" disabled={busy || scenes.length === 0}>
                    Save Character &amp; Assign to Scene
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Stage 5: Motion & Shot Plan */}
          {stage === 'motion' && (
            <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Stage 5 — Motion &amp; Shot Planning</h3>
              {scenes.map((sc, idx) => (
                <div key={sc.id} style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>Scene {sc.sceneNumber}: {sc.title}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                    <input
                      className="input"
                      placeholder="Movement / action"
                      value={sc.motion?.movement || ''}
                      onChange={(e) => {
                        const copy = scenes.map((x, i) => (i === idx ? { ...x, motion: { ...x.motion, movement: e.target.value } } : x));
                        setActiveProject({ ...activeProject, metadata: { ...activeProject.metadata, scenes: copy } });
                      }}
                    />
                    <select
                      className="input"
                      value={sc.motion?.cameraFraming || 'medium'}
                      onChange={(e) => {
                        const copy = scenes.map((x, i) => (i === idx ? { ...x, motion: { ...x.motion, cameraFraming: e.target.value } } : x));
                        setActiveProject({ ...activeProject, metadata: { ...activeProject.metadata, scenes: copy } });
                      }}
                    >
                      <option value="wide">Wide</option>
                      <option value="medium">Medium</option>
                      <option value="close_up">Close Up</option>
                    </select>
                    <select
                      className="input"
                      value={sc.motion?.cameraMovement || 'push_in'}
                      onChange={(e) => {
                        const copy = scenes.map((x, i) => (i === idx ? { ...x, motion: { ...x.motion, cameraMovement: e.target.value } } : x));
                        setActiveProject({ ...activeProject, metadata: { ...activeProject.metadata, scenes: copy } });
                      }}
                    >
                      <option value="push_in">Push In</option>
                      <option value="pull_out">Pull Out</option>
                      <option value="pan_left">Pan Left</option>
                      <option value="pan_right">Pan Right</option>
                      <option value="subtle_float">Subtle Float</option>
                      <option value="static">Static</option>
                    </select>
                  </div>
                  <div>
                    <button type="button" className="btn btn-outline" style={{ fontSize: 11 }} onClick={() => handleSaveMotion(sc)}>
                      Save Motion Plan
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Stage 6: Video Preparation */}
          {stage === 'video' && (
            <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Stage 6 — Video Preparation</h3>
              <div style={{ fontSize: 12, color: '#cbd5e1' }}>
                Ready to bundle <b>{scenes.length}</b> scene(s), <b>{activeProject.assignedCharacters?.length || 0}</b> assigned character(s), and your narration script into a connected Video Studio plan.
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="input" value={videoAspect} onChange={(e) => setVideoAspect(e.target.value as any)} style={{ width: 160 }}>
                  <option value="9:16">9:16 Vertical</option>
                  <option value="16:9">16:9 Widescreen</option>
                  <option value="1:1">1:1 Square</option>
                </select>
                <button type="button" className="btn btn-gold" disabled={busy || scenes.length === 0} onClick={handlePrepareVideo}>
                  {busy ? 'Preparing...' : 'Prepare Video Project'}
                </button>
                {onOpenVideoStudio && activeProject.metadata.videoPlan?.handoffReady && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => onOpenVideoStudio(activeProject.metadata.narration?.narrationProjectId)}
                  >
                    Open in Video Studio →
                  </button>
                )}
              </div>
              {activeProject.metadata.videoPlan?.preparedAt && (
                <div style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #334155', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ color: '#93c5fd', fontWeight: 700 }}>
                    Status: {activeProject.metadata.videoPlan.status === 'PREPARATION_ONLY' ? 'Prepared for Later Rendering' : 'Ready for Video Studio'}
                  </div>
                  {(activeProject.metadata.videoPlan.deferredNotes || []).map((n: string, i: number) => (
                    <div key={i} style={{ color: '#cbd5e1' }}>• {n}</div>
                  ))}
                </div>
              )}

              {/* Cross-Device Handoff & Deferred Tasks */}
              <div style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#f8fafc' }}>
                    Cross-Device Transfer &amp; Deferred Tasks
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: 11, padding: '4px 10px' }}
                    onClick={async () => {
                      setErr(null);
                      try {
                        const res = await api('GET', `/adaptive/projects/${activeProject.id}/export?format=v2&includeAssets=1`);
                        const blob = new Blob([JSON.stringify(res?.package, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = res?.filename || `project-${activeProject.id}-v2.auravo-pkg.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                        setMsg(`Exported portable v2 package (${res?.filename}).`);
                      } catch (e: any) {
                        setErr(e?.message || 'Failed to export portable package.');
                      }
                    }}
                  >
                    Export Updated Package (v2)
                  </button>
                </div>
                {(activeProject.deferredTasksSummary?.tasks || []).length === 0 ? (
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>No deferred tasks queued on this project.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {activeProject.deferredTasksSummary.tasks.map((t: any) => (
                      <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, background: '#111827', fontSize: 11 }}>
                        <div>
                          <div style={{ fontWeight: 700, color: t.status === 'COMPLETED' ? '#6ee7b7' : t.eligibleOnThisDevice ? '#93c5fd' : '#fbbf24' }}>
                            {t.type} — {t.status}
                          </div>
                          <div style={{ color: '#94a3b8' }}>{t.readinessReason}</div>
                        </div>
                        {(t.status === 'ELIGIBLE' || t.status === 'FAILED') && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ fontSize: 11, padding: '3px 8px' }}
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              setErr(null);
                              try {
                                const res = await api('POST', `/workflow/projects/${activeProject.id}/tasks/${encodeURIComponent(t.id)}/resume`, {});
                                if (res?.project) setActiveProject(res.project);
                                setMsg(`Completed deferred task ${t.type}.`);
                              } catch (e: any) {
                                setErr(e?.message || 'Failed to resume task.');
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            Resume
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
