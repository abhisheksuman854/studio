import React, { useEffect, useState } from 'react';

interface TrendReleaseProps {
  userRole?: string;
}

export function TrendReleaseView({ userRole }: TrendReleaseProps) {
  const [releases, setReleases] = useState<any[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [ackCultural, setAckCultural] = useState<Record<number, boolean>>({});

  async function loadReleases() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/trend-release/releases', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load releases');
      setReleases(data.releases || []);
      setIsAdmin(Boolean(data.isAdmin));
    } catch (e: any) {
      setError(e?.message || 'Failed to load trend releases');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReleases();
  }, []);

  async function handleRunPipeline() {
    setRunning(true);
    setError(null);
    setStatusMsg('Researching Hindi, Bhojpuri, Bengali & English trends, generating script, Piper audio, subtitles, and 1080x1920 MP4...');
    try {
      const res = await fetch('/api/trend-release/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Pipeline failed');
      setStatusMsg(`Generated release #${data.release?.id}: "${data.release?.title}" — entered Admin Review Queue.`);
      await loadReleases();
    } catch (e: any) {
      setError(e?.message || 'Pipeline failed');
      setStatusMsg(null);
    } finally {
      setRunning(false);
    }
  }

  async function handleApprove(id: number, decision: 'APPROVED' | 'REJECTED') {
    setError(null);
    try {
      const res = await fetch(`/api/trend-release/releases/${id}/approve`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          acknowledgeCulturalReview: Boolean(ackCultural[id]),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Approval failed');
      setStatusMsg(`Admin ${decision} recorded for release #${id}.`);
      await loadReleases();
    } catch (e: any) {
      setError(e?.message || 'Approval failed');
    }
  }

  async function handlePublish(id: number) {
    setError(null);
    try {
      const res = await fetch(`/api/trend-release/releases/${id}/publish`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: 'youtube_shorts_manual' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Publish initiation failed');
      setStatusMsg(data.message || `Release #${id} locked for publication.`);
      await loadReleases();
    } catch (e: any) {
      setError(e?.message || 'Publish initiation failed');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>🚀 Automated Trend-to-Video Release</h2>
          <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: 13 }}>
            Research 4 languages → Select topic → Generate script → Cultural validation → Piper TTS &amp; 1080×1920 MP4 → Admin Review Queue
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-outline" onClick={loadReleases} disabled={loading || running}>
            Refresh Queue
          </button>
          <button className="btn btn-gold" onClick={handleRunPipeline} disabled={running}>
            {running ? 'Running Pipeline...' : 'Run Trend-to-Video Now'}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="card" style={{ borderColor: '#38bdf8', color: '#e0f2fe' }}>{statusMsg}</div>
      )}
      {error && (
        <div className="card" style={{ borderColor: '#ef4444', color: '#fecaca' }}>Error: {error}</div>
      )}

      {releases.length === 0 && !loading && (
        <div className="card" style={{ color: '#94a3b8' }}>
          No automated trend releases yet. Click <strong>Run Trend-to-Video Now</strong> to research live trends and produce a publish-ready Short.
        </div>
      )}

      {releases.map((r) => (
        <div key={r.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h3 style={{ margin: 0 }}>#{r.id}: {r.title}</h3>
              <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
                Language: <strong>{r.language}</strong> · Validation: <strong>{r.validationStatus}</strong> · Admin Approval: <strong>{r.adminApprovalStatus}</strong> · Publish: <strong>{r.publishStatus}</strong>
              </div>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              Subtitles: <strong>{r.subtitleRenderMode}</strong> · LLM: <strong>{r.llmProvider}</strong>
            </div>
          </div>

          {r.run?.selectionReason && (
            <div style={{ fontSize: 13, background: '#0f172a', padding: 10, borderRadius: 8 }}>
              <strong>Selection Evidence:</strong> {r.run.selectionReason}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
            <div>
              <h4 style={{ margin: '0 0 6px' }}>Generated Script</h4>
              <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0 }}>{r.scriptText}</p>
              <h4 style={{ margin: '12px 0 6px' }}>Cultural Validation ({r.validationStatus})</h4>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#cbd5e1' }}>
                {(r.validationFindings || []).length === 0 && <li>No issues flagged by automated screening.</li>}
                {(r.validationFindings || []).map((f: any, idx: number) => (
                  <li key={idx}>[{f.severity}] {f.category}: {f.message}</li>
                ))}
              </ul>
              <h4 style={{ margin: '12px 0 6px' }}>Publishing Package</h4>
              <div style={{ fontSize: 12, color: '#cbd5e1' }}>
                <div><strong>Title:</strong> {r.publishingPackage?.title}</div>
                <div><strong>Hashtags:</strong> {(r.publishingPackage?.hashtags || []).join(' ')}</div>
                <div><strong>SRT:</strong> {r.subtitleSrtUrl}</div>
              </div>
            </div>

            <div>
              <h4 style={{ margin: '0 0 6px' }}>Video Preview (1080×1920)</h4>
              {r.videoUrl && (
                <video src={r.videoUrl} controls style={{ width: '100%', maxHeight: 360, borderRadius: 8, background: '#000' }} />
              )}
            </div>
          </div>

          {isAdmin ? (
            <div style={{ borderTop: '1px solid #1e293b', paddingTop: 10, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#facc15' }}>ADMIN REVIEW ({userRole}):</span>
              {r.validationStatus === 'REVIEW_REQUIRED' && r.adminApprovalStatus === 'PENDING' && (
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(ackCultural[r.id])}
                    onChange={(e) => setAckCultural({ ...ackCultural, [r.id]: e.target.checked })}
                  />
                  Acknowledge cultural/language review
                </label>
              )}
              <button className="btn btn-gold" onClick={() => handleApprove(r.id, 'APPROVED')} disabled={r.adminApprovalStatus === 'APPROVED'}>
                Approve Release
              </button>
              <button className="btn btn-outline" onClick={() => handleApprove(r.id, 'REJECTED')}>
                Reject
              </button>
              <button
                className="btn btn-outline"
                onClick={() => handlePublish(r.id)}
                disabled={r.adminApprovalStatus !== 'APPROVED' || r.publishStatus === 'READY_FOR_MANUAL_UPLOAD' || r.publishStatus === 'PUBLISHED'}
              >
                Prepare / Initiate Publish
              </button>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: '#94a3b8', borderTop: '1px solid #1e293b', paddingTop: 8 }}>
              Awaiting authorised Admin approval &amp; publication.
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
