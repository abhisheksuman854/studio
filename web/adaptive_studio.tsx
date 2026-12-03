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
    if (!r.ok) throw new Error(data?.error || data?.message || `HTTP ${r.status}`);
    return data;
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return null;
};

export function AdaptiveStudio({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const [summary, setSummary] = useState<any>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedActionPlan, setSelectedActionPlan] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Text-first project creation / preparation state
  const [projName, setProjName] = useState('');
  const [storyBrief, setStoryBrief] = useState('');
  const [scriptDraft, setScriptDraft] = useState('');
  const [sceneNote, setSceneNote] = useState('');
  const [shotNote, setShotNote] = useState('');
  const [deferredPrompt, setDeferredPrompt] = useState('');
  const [exportedPkgJson, setExportedPkgJson] = useState<string | null>(null);
  const [exportedSummary, setExportedSummary] = useState<{
    filename: string;
    embeddedCount: number;
    logicalCount: number;
    missingCount: number;
    deferredCount: number;
    gzipBase64?: string;
  } | null>(null);
  const [importPkgJson, setImportPkgJson] = useState('');
  const [importGzipBase64, setImportGzipBase64] = useState<string | null>(null);
  const [inspection, setInspection] = useState<any | null>(null);
  const [conflictMode, setConflictMode] = useState<'import_as_new' | 'update_existing'>('import_as_new');
  const [resumingTaskId, setResumingTaskId] = useState<string | null>(null);

  const statusLabel = (st: string) => {
    switch (st) {
      case 'SUPPORTED':
        return { text: 'Available on this device', color: '#6ee7b7' };
      case 'SUPPORTED_WITH_LIMITATIONS':
        return { text: 'Available with limitations', color: '#fbbf24' };
      case 'PREPARATION_ONLY':
        return { text: 'Preparation possible; generation later', color: '#93c5fd' };
      case 'QUEUED_OR_BUSY':
        return { text: 'Temporarily busy', color: '#fbbf24' };
      case 'FALLBACK_AVAILABLE':
        return { text: 'Starter draft available (fallback)', color: '#93c5fd' };
      default:
        return { text: 'Unavailable, with alternative', color: '#fbbf24' };
    }
  };

  const loadAll = async () => {
    setLoading(true);
    setErr(null);
    try {
      const [sumRes, projRes] = await Promise.all([
        api('GET', '/adaptive/summary'),
        api('GET', '/adaptive/projects'),
      ]);
      setSummary(sumRes?.summary || null);
      setProjects(projRes?.projects || []);
    } catch (e: any) {
      setErr(e?.message || 'Unable to load Adaptive Studio.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCheckAction = async (operation: string) => {
    setErr(null);
    try {
      const res = await api('POST', '/adaptive/plan', { operation });
      setSelectedActionPlan(res?.decision || null);
    } catch (e: any) {
      setErr(e?.message || 'Unable to plan operation.');
    }
  };

  const handleCreatePreparedProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      const pendingGenerations = deferredPrompt.trim()
        ? [
            {
              id: `def_${Date.now()}`,
              type: 'CHARACTER_PORTRAIT',
              prompt: deferredPrompt.trim(),
              targetSlot: 'hero_portrait',
              status: 'PENDING_DEFERRED',
              createdAt: new Date().toISOString(),
            },
          ]
        : [];
      const scenes = sceneNote.trim()
        ? [
            {
              index: 0,
              title: 'Opening Scene',
              description: sceneNote.trim(),
              dialogue: scriptDraft.trim(),
              shotNotes: shotNote.trim(),
              durationSec: 15,
            },
          ]
        : [];

      const res = await api('POST', '/adaptive/projects', {
        name: projName.trim(),
        description: storyBrief.trim() || null,
        metadata: {
          storyBrief: storyBrief.trim(),
          script: scriptDraft.trim(),
          language: 'en',
          tone: 'emotional storytelling',
          targetDurationSec: 60,
          scenes,
          subtitles: [],
          characterRefs: [],
          assetRefs: deferredPrompt.trim()
            ? [{ kind: 'PLACEHOLDER', logicalId: 'hero_portrait_placeholder', label: 'Deferred portrait placeholder' }]
            : [],
          pendingGenerations,
        },
      });
      setProjName('');
      setStoryBrief('');
      setScriptDraft('');
      setSceneNote('');
      setShotNote('');
      setDeferredPrompt('');
      await loadAll();
      setMsg(
        pendingGenerations.length
          ? `Saved creative project "${res?.project?.name}" with a prepared placeholder (not yet generated). Export and open on a capable device to generate.`
          : `Saved creative project "${res?.project?.name}".`
      );
    } catch (e: any) {
      setErr(e?.message || 'Failed to save project.');
    }
  };

  const handleInspectPackage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!importPkgJson.trim() && !importGzipBase64) return;
    setErr(null);
    setMsg(null);
    try {
      const payload = importGzipBase64
        ? { gzipBase64: importGzipBase64 }
        : { package: JSON.parse(importPkgJson) };
      const res = await api('POST', '/adaptive/packages/inspect', payload);
      setInspection(res);
      setMsg('Package inspected. Review destination readiness and assets below before importing.');
    } catch (e: any) {
      setInspection(null);
      setErr(e?.message || 'Failed to inspect portable project package.');
    }
  };

  const handleImportPackage = async (confirmOverwrite = false) => {
    if (!importPkgJson.trim() && !importGzipBase64) return;
    setErr(null);
    setMsg(null);
    try {
      const base = importGzipBase64
        ? { gzipBase64: importGzipBase64 }
        : { package: JSON.parse(importPkgJson) };
      const res = await api('POST', '/adaptive/packages/import', {
        ...base,
        conflictResolution: conflictMode,
        confirmOverwrite,
      });
      setImportPkgJson('');
      setImportGzipBase64(null);
      setInspection(null);
      await loadAll();
      setMsg(
        `Imported "${res?.name}" (#${res?.projectId}): ${res?.extractedAssetCount ?? 0} embedded asset(s) restored, ${res?.eligibleCount ?? 0} task(s) ready to run, ${res?.blockedCount ?? 0} deferred.`
      );
    } catch (e: any) {
      setErr(e?.message || 'Failed to import portable project package.');
    }
  };

  const handlePackageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(null);
    setMsg(null);
    setInspection(null);
    try {
      if (file.name.endsWith('.gz')) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const b64 = btoa(bin);
        setImportGzipBase64(b64);
        setImportPkgJson('');
        const res = await api('POST', '/adaptive/packages/inspect', { gzipBase64: b64 });
        setInspection(res);
        setMsg(`Inspected compressed transfer package "${file.name}".`);
      } else {
        const text = await file.text();
        setImportGzipBase64(null);
        setImportPkgJson(text);
        const res = await api('POST', '/adaptive/packages/inspect', { package: JSON.parse(text) });
        setInspection(res);
        setMsg(`Inspected transfer package "${file.name}".`);
      }
    } catch (errObj: any) {
      setErr(errObj?.message || 'Could not read or inspect selected package file.');
    }
  };

  const handleExportPackage = async (projectId: number, encoding: 'json' | 'gzip' = 'json') => {
    setErr(null);
    try {
      const res = await api('GET', `/adaptive/projects/${projectId}/export?format=v2&includeAssets=1&encoding=${encoding}`);
      const pkg = res?.package;
      setExportedPkgJson(JSON.stringify(pkg, null, 2));
      const manifest = Array.isArray(pkg?.assetManifest) ? pkg.assetManifest : [];
      setExportedSummary({
        filename: res?.filename || `project-${projectId}-v2.auravo-pkg.json`,
        embeddedCount: manifest.filter((a: any) => a.classification === 'EMBEDDED').length,
        logicalCount: manifest.filter((a: any) => a.classification === 'LOGICAL_REFERENCE').length,
        missingCount: manifest.filter((a: any) => a.classification === 'MISSING').length,
        deferredCount: Array.isArray(pkg?.project?.metadata?.pendingGenerations)
          ? pkg.project.metadata.pendingGenerations.length
          : 0,
        gzipBase64: res?.gzipBase64,
      });
      setMsg(`Exported portable v2 project package for Project #${projectId}.`);
    } catch (e: any) {
      setErr(e?.message || 'Failed to export project package.');
    }
  };

  const downloadExportedFile = () => {
    if (!exportedSummary) return;
    let blob: Blob;
    if (exportedSummary.gzipBase64) {
      const bin = atob(exportedSummary.gzipBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: 'application/gzip' });
    } else if (exportedPkgJson) {
      blob = new Blob([exportedPkgJson], { type: 'application/json' });
    } else {
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportedSummary.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleResumeTask = async (projectId: number, taskId: string) => {
    setErr(null);
    setMsg(null);
    setResumingTaskId(taskId);
    try {
      await api('POST', `/workflow/projects/${projectId}/tasks/${encodeURIComponent(taskId)}/resume`, {});
      await loadAll();
      setMsg(`Completed deferred task "${taskId}" on this device.`);
    } catch (e: any) {
      setErr(e?.message || 'Failed to resume deferred task.');
    } finally {
      setResumingTaskId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card" style={{ padding: 20, border: '1px solid #1e293b', background: '#0d1322' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 22, color: '#f8fafc' }}>
              ✨ Adaptive Studio{' '}
              {summary && (
                <span className="badge" style={{ marginLeft: 8, background: '#1e3a8a', color: '#93c5fd', fontSize: 12 }}>
                  {summary.profileLabel} Profile
                </span>
              )}
            </h2>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
              {summary?.profileDescription || 'Checking which creative tools are ready on this device...'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => onNavigate('Narration Studio')}>
              Open Narration Studio
            </button>
            <button type="button" className="btn btn-outline" onClick={() => onNavigate('Characters')}>
              Open Characters
            </button>
          </div>
        </div>
      </div>

      {err && <div style={{ padding: 10, borderRadius: 8, border: '1px solid #ef4444', color: '#fca5a5', fontSize: 12 }}>{err}</div>}
      {msg && <div style={{ padding: 10, borderRadius: 8, border: '1px solid #10b981', color: '#6ee7b7', fontSize: 12 }}>{msg}</div>}

      {summary && !summary.storageReadyForSave && (
        <div style={{ padding: 12, borderRadius: 8, border: '1px solid #f59e0b', background: 'rgba(245,158,11,0.12)', color: '#fde68a', fontSize: 12 }}>
          <b>Low storage warning:</b> You can continue editing in this session, but saving or exporting a project package is disabled until you free local storage space.
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: 20, color: '#94a3b8', fontSize: 13 }}>Loading workspace capabilities...</div>
      ) : summary ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
          {/* Ready Now */}
          <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 16, color: '#6ee7b7' }}>✓ Available on This Device</h3>
            {(summary.readyCapabilities || []).map((c: any) => (
              <div key={c.id} style={{ padding: 10, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>{c.label}</div>
                  <div style={{ fontSize: 11, color: statusLabel(c.status).color, marginTop: 2 }}>{statusLabel(c.status).text}</div>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>{c.summary}</div>
                </div>
                <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 8px', whiteSpace: 'nowrap' }} onClick={() => handleCheckAction(c.id)}>
                  How it runs
                </button>
              </div>
            ))}
          </div>

          {/* Prepare Now, Generate Later */}
          <div className="card" style={{ padding: 18, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 16, color: '#fbbf24' }}>⏳ Prepare Now, Generate Later</h3>
            {(summary.limitedOrDeferredCapabilities || []).length === 0 ? (
              <div style={{ fontSize: 12, color: '#94a3b8' }}>All creative workflows are ready on this device.</div>
            ) : (
              summary.limitedOrDeferredCapabilities.map((c: any) => (
                <div key={c.id} style={{ padding: 10, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>{c.label}</span>
                    <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 8px' }} onClick={() => handleCheckAction(c.id)}>
                      See options
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: statusLabel(c.status).color }}>{statusLabel(c.status).text}</div>
                  <div style={{ fontSize: 12, color: '#cbd5e1' }}>{c.reason}</div>
                  <div style={{ fontSize: 11, color: '#93c5fd' }}>Alternative: {c.alternative}</div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {selectedActionPlan && (
        <div className="card" style={{ padding: 16, border: '1px solid #334155', background: '#0b1220', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <b style={{ color: '#f8fafc' }}>Action Plan ({selectedActionPlan.operation}):</b>{' '}
            <span style={{ color: selectedActionPlan.canRunNow ? '#6ee7b7' : '#fbbf24' }}>
              {selectedActionPlan.canRunNow ? 'Ready to run now' : 'Prepared for later / alternative available'}
            </span>
            <div style={{ color: '#cbd5e1', marginTop: 4 }}>{selectedActionPlan.explanation}</div>
            {selectedActionPlan.alternativeWorkflow && (
              <div style={{ color: '#93c5fd', marginTop: 2 }}>Suggested workflow: {selectedActionPlan.alternativeWorkflow}</div>
            )}
          </div>
          <button type="button" className="btn btn-outline" style={{ fontSize: 11 }} onClick={() => setSelectedActionPlan(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Text-First Creative Project Preparation (Works on Essential / Lightweight) */}
      <div className="card" style={{ padding: 20, border: '1px solid #1e293b', background: '#0d1322', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>Prepare a Portable Creative Project</h3>
        <p style={{ margin: 0, fontSize: 12, color: '#94a3b8' }}>
          Write your story brief, script, scene plan, and shot list now—even without image-generation hardware. You can export the project package anytime.
        </p>
        <form onSubmit={handleCreatePreparedProject} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
          <input className="input" required placeholder="Project title (e.g., Courage Under Pressure)" value={projName} onChange={(e) => setProjName(e.target.value)} />
          <input className="input" placeholder="Story brief / goal" value={storyBrief} onChange={(e) => setStoryBrief(e.target.value)} />
          <input className="input" placeholder="Opening scene description" value={sceneNote} onChange={(e) => setSceneNote(e.target.value)} />
          <input className="input" placeholder="Shot list / camera plan" value={shotNote} onChange={(e) => setShotNote(e.target.value)} />
          <textarea className="input" rows={2} placeholder="Script or dialogue notes..." value={scriptDraft} onChange={(e) => setScriptDraft(e.target.value)} style={{ gridColumn: '1 / -1' }} />
          <input
            className="input"
            placeholder="Optional deferred portrait prompt (saved as placeholder for later image generation)"
            value={deferredPrompt}
            onChange={(e) => setDeferredPrompt(e.target.value)}
            style={{ gridColumn: '1 / -1' }}
          />
          <div style={{ gridColumn: '1 / -1' }}>
            <button type="submit" className="btn btn-gold">Save Creative Project</button>
          </div>
        </form>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 10, marginTop: 6 }}>
          {projects.map((p) => {
            const tasks = Array.isArray(p.metadata?.pendingGenerations) ? p.metadata.pendingGenerations : [];
            return (
              <div key={p.id} style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontWeight: 700, color: '#f8fafc' }}>{p.name}</div>
                <div style={{ color: '#94a3b8', fontSize: 11 }}>
                  Scenes: {p.metadata?.scenes?.length || 0} · Revision: v{p.metadata?.revision || 1} · Deferred tasks: {tasks.length}
                </div>
                {tasks.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {tasks.map((t: any) => (
                      <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '4px 6px', borderRadius: 6, background: '#111827', fontSize: 11 }}>
                        <span style={{ color: t.status === 'COMPLETED' ? '#6ee7b7' : t.status === 'ELIGIBLE' ? '#93c5fd' : '#fbbf24' }}>
                          {t.type} · {t.status}
                        </span>
                        {(t.status === 'ELIGIBLE' || t.status === 'PENDING_DEFERRED' || t.status === 'FAILED') && (
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ fontSize: 10, padding: '2px 6px' }}
                            disabled={resumingTaskId === t.id}
                            onClick={() => handleResumeTask(p.id, t.id)}
                          >
                            {resumingTaskId === t.id ? 'Running...' : 'Resume'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 8px' }} onClick={() => handleExportPackage(p.id, 'json')}>
                    Export Package (v2)
                  </button>
                  <button type="button" className="btn btn-outline" style={{ fontSize: 11, padding: '4px 8px' }} onClick={() => handleExportPackage(p.id, 'gzip')}>
                    Export Compressed (.gz)
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {exportedSummary && (
          <div style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontSize: 12, color: '#cbd5e1' }}>
                <b>Ready to Transfer:</b> {exportedSummary.filename} — {exportedSummary.embeddedCount} embedded asset(s),{' '}
                {exportedSummary.logicalCount} logical reference(s), {exportedSummary.missingCount} missing,{' '}
                {exportedSummary.deferredCount} deferred task(s).
              </div>
              <button type="button" className="btn btn-primary" style={{ fontSize: 11, padding: '4px 10px' }} onClick={downloadExportedFile}>
                Download Transfer File
              </button>
            </div>
            {exportedPkgJson && (
              <pre style={{ margin: 0, padding: 10, background: '#05080f', borderRadius: 6, fontSize: 11, color: '#cbd5e1', maxHeight: 160, overflow: 'auto' }}>
                {exportedPkgJson}
              </pre>
            )}
          </div>
        )}

        <hr style={{ borderColor: '#1e293b', margin: '6px 0' }} />
        <form onSubmit={handleInspectPackage} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#f8fafc' }}>Inspect &amp; Import Transfer Package (v1 / v2 / .gz)</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="file" accept=".json,.gz,.auravo-pkg.json,.auravo-pkg.json.gz" onChange={handlePackageFileSelect} style={{ fontSize: 12, color: '#cbd5e1' }} />
          </div>
          <textarea
            className="input"
            rows={2}
            placeholder="Or paste an exported auravo.project.package/v2 (or v1) JSON package here..."
            value={importPkgJson}
            onChange={(e) => {
              setImportPkgJson(e.target.value);
              setImportGzipBase64(null);
              setInspection(null);
            }}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-outline" disabled={!importPkgJson.trim() && !importGzipBase64}>
              Inspect Package
            </button>
          </div>
        </form>

        {inspection?.inspection && (
          <div style={{ padding: 12, borderRadius: 8, background: '#090d16', border: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
            <div style={{ fontWeight: 700, color: '#f8fafc' }}>
              Package Review: {inspection.inspection.projectSummary.name} ({inspection.inspection.packageFormat})
            </div>
            <div style={{ color: '#cbd5e1' }}>
              Revision: v{inspection.inspection.exportRevision} · Scenes: {inspection.inspection.projectSummary.sceneCount} · Characters:{' '}
              {inspection.inspection.projectSummary.characterCount} · Language: {inspection.inspection.projectSummary.language}
            </div>
            <div style={{ color: '#94a3b8' }}>
              Assets: {inspection.inspection.assetSummary.embedded} embedded, {inspection.inspection.assetSummary.logicalReference} logical,{' '}
              {inspection.inspection.assetSummary.missing} missing, {inspection.inspection.assetSummary.unsupported} unsupported · Integrity:{' '}
              {inspection.inspection.assetSummary.checksumVerified ? 'Verified' : 'Legacy v1'}
            </div>
            <div style={{ color: '#93c5fd' }}>
              Destination Readiness ({inspection.destinationReadiness?.activeProfile}):{' '}
              {inspection.inspection.deferredTasksSummary.eligibleCount} deferred task(s) ready to run here,{' '}
              {inspection.inspection.deferredTasksSummary.blockedCount} still waiting for capable hardware.
            </div>
            {inspection.inspection.duplicateStatus !== 'NEW_PROJECT' && (
              <div style={{ padding: 8, borderRadius: 6, background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', color: '#fde68a' }}>
                Existing project detected: <b>{inspection.inspection.existingProject?.name}</b> (Status: {inspection.inspection.duplicateStatus}). Choose how to import:
                <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type="radio" checked={conflictMode === 'import_as_new'} onChange={() => setConflictMode('import_as_new')} />
                    Import as New Copy
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type="radio" checked={conflictMode === 'update_existing'} onChange={() => setConflictMode('update_existing')} />
                    Update Existing Project
                  </label>
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleImportPackage(inspection.inspection.duplicateStatus === 'CONFLICT_LOCAL_EDITS')}
              >
                Confirm Import into Workspace
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
