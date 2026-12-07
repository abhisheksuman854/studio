import React, { useEffect, useState } from 'react';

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
    if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
    return data;
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return null;
};

export function LearningExplorer() {
  const [events, setEvents] = useState<any[]>([]);
  const [traces, setTraces] = useState<any[]>([]);
  const [profiles, setProfiles] = useState<any[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<any | null>(null);
  const [selectedTrace, setSelectedTrace] = useState<any | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Filters
  const [language, setLanguage] = useState('');
  const [dialect, setDialect] = useState('');
  const [category, setCategory] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [status, setStatus] = useState('');
  const [profileVersion, setProfileVersion] = useState('');
  const [minConfidence, setMinConfidence] = useState('');
  const [dateFrom, setDateFrom] = useState('');

  // Submit correction form
  const [corrLang, setCorrLang] = useState('bho');
  const [corrDialect, setCorrDialect] = useState('standard');
  const [corrOriginal, setCorrOriginal] = useState('');
  const [corrCorrected, setCorrCorrected] = useState('');
  const [corrEvidence, setCorrEvidence] = useState('');
  const [corrApproveNow, setCorrApproveNow] = useState(true);
  const [corrSharedConsent, setCorrSharedConsent] = useState(false);

  const loadAll = async () => {
    const qs = new URLSearchParams();
    if (language) qs.set('language', language);
    if (dialect) qs.set('dialect', dialect);
    if (category) qs.set('category', category);
    if (sourceType) qs.set('sourceType', sourceType);
    if (status) qs.set('status', status);
    if (profileVersion) qs.set('profileVersion', profileVersion);
    if (minConfidence) qs.set('minConfidence', minConfidence);
    if (dateFrom) qs.set('dateFrom', dateFrom);

    try {
      const [evRes, trRes, prRes] = await Promise.all([
        api('GET', `/learning/events?${qs.toString()}`),
        api('GET', `/learning/traces${language ? `?language=${encodeURIComponent(language)}` : ''}`),
        api('GET', '/learning/profiles'),
      ]);
      const evList = evRes?.events || [];
      setEvents(evList);
      setTraces(trRes?.traces || []);
      setProfiles(prRes?.profiles || []);
      if (selectedEvent) {
        const refreshed = evList.find((e: any) => e.eventId === selectedEvent.eventId);
        setSelectedEvent(refreshed || null);
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load learning provenance ledger.' });
    }
  };

  useEffect(() => {
    loadAll();
  }, [language, dialect, category, sourceType, status, profileVersion, minConfidence, dateFrom]);

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await api('POST', '/learning/corrections', {
        language: corrLang,
        dialect: corrDialect,
        originalText: corrOriginal,
        correctedText: corrCorrected,
        supportingEvidence: corrEvidence || undefined,
        privacyScope: corrSharedConsent ? 'SHARED_CONSENTED' : 'PERSONAL',
        sharedConsentGranted: corrSharedConsent,
        approveImmediately: corrApproveNow,
      });
      setCorrOriginal('');
      setCorrCorrected('');
      setCorrEvidence('');
      setSelectedEvent(res?.event || null);
      setBanner({ type: 'success', text: `Recorded correction event ${res?.event?.eventId || ''}.` });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to submit correction.' });
    }
  };

  const handleGovernanceAction = async (eventId: string, action: 'approve' | 'disable' | 'rollback' | 'delete') => {
    setBanner(null);
    try {
      const res =
        action === 'delete'
          ? await api('DELETE', `/learning/events/${eventId}`, { reason: 'User deleted contribution' })
          : await api('POST', `/learning/events/${eventId}/${action}`, {
              approvalType: action === 'approve' ? 'USER_EXPLICIT' : undefined,
              reason: `Action ${action} via Learning Explorer`,
            });
      setSelectedEvent(action === 'delete' ? null : res?.event || null);
      setBanner({ type: 'success', text: `Completed ${action} on ${eventId}.` });
      await loadAll();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || `Action ${action} failed.` });
    }
  };

  const handleExportEvent = async (eventId: string) => {
    try {
      const bundle = await api('GET', `/learning/events/${eventId}/export`);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${eventId}_evidence.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Export failed.' });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1360, margin: '0 auto' }}>
      <div className="card" style={{ padding: 18, background: '#0d1322', border: '1px solid #1e293b' }}>
        <h2 style={{ margin: 0, fontSize: 20, color: '#f8fafc' }}>🧭 Learning Provenance &amp; Evidence Explorer</h2>
        <p style={{ margin: '4px 0 0', fontSize: 12, color: '#94a3b8' }}>
          Auditable append-only ledger of language learning events, original-to-corrected diffs, profile versions (prompt/RAG rules only—no weight training), and generation traces.
        </p>
      </div>

      {banner && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 13,
            background: banner.type === 'error' ? 'rgba(239,68,68,0.14)' : 'rgba(22,163,74,0.14)',
            color: banner.type === 'error' ? '#fca5a5' : '#86efac',
            border: '1px solid rgba(148,163,184,0.3)',
          }}
        >
          {banner.text}
        </div>
      )}

      {/* Active Language Profiles */}
      <div className="card" style={{ padding: 14, background: '#090d16', border: '1px solid #1e293b' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', marginBottom: 8 }}>Active Language &amp; Dialect Profiles</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {profiles.length === 0 ? (
            <span style={{ fontSize: 12, color: '#64748b' }}>No language profiles initialized yet.</span>
          ) : (
            profiles.map((p) => (
              <span key={`${p.language}-${p.dialect}`} style={{ fontSize: 12, padding: '4px 10px', borderRadius: 6, background: '#1e293b', color: '#e2e8f0' }}>
                <strong>{p.language}/{p.dialect}</strong> · {p.profileVersion} · {p.activeRules.length} verified rule(s)
              </span>
            ))
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="card" style={{ padding: 14, background: '#0d1322', border: '1px solid #1e293b', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <input className="input" placeholder="Language (e.g. bho, bn, hi)" value={language} onChange={(e) => setLanguage(e.target.value)} />
        <input className="input" placeholder="Dialect (e.g. standard)" value={dialect} onChange={(e) => setDialect(e.target.value)} />
        <input className="input" placeholder="Category" value={category} onChange={(e) => setCategory(e.target.value)} />
        <select className="input" value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
          <option value="">All Source Types</option>
          <option value="USER_APPROVED_CORRECTION">User-Approved Correction</option>
          <option value="USER_PROVIDED_REFERENCE">User-Provided Reference</option>
          <option value="LICENSED_DATASET">Licensed Dataset</option>
          <option value="PUBLIC_SOURCE_REFERENCE">Public-Source Reference</option>
          <option value="EXISTING_APPLICATION_KNOWLEDGE">Existing App Knowledge</option>
          <option value="PRETRAINED_MODEL_UNKNOWN_SOURCE">Pretrained Model (Unknown)</option>
          <option value="AUTOMATED_INFERENCE">Automated Inference</option>
          <option value="HUMAN_LANGUAGE_REVIEW_APPROVAL">Human Language Review</option>
        </select>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All Statuses</option>
          <option value="VERIFIED">VERIFIED</option>
          <option value="PENDING_REVIEW">PENDING_REVIEW</option>
          <option value="UNVERIFIED">UNVERIFIED</option>
          <option value="DISABLED">DISABLED</option>
          <option value="ROLLED_BACK">ROLLED_BACK</option>
        </select>
        <input className="input" placeholder="Profile Version (e.g. bho-v1.0.1)" value={profileVersion} onChange={(e) => setProfileVersion(e.target.value)} />
        <input className="input" type="number" step="0.1" min="0" max="1" placeholder="Min Confidence" value={minConfidence} onChange={(e) => setMinConfidence(e.target.value)} />
        <input className="input" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
      </div>

      {/* Main Split: Ledger List + Detail Inspector */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 14 }}>
        <div className="card" style={{ padding: 14, background: '#0d1322', border: '1px solid #1e293b', maxHeight: 520, overflowY: 'auto' }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#f8fafc', marginBottom: 10 }}>Learning Evidence Ledger ({events.length})</div>
          {events.length === 0 ? (
            <div style={{ fontSize: 12, color: '#64748b' }}>No learning events match the current filters.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {events.map((ev) => (
                <button
                  key={ev.eventId}
                  type="button"
                  onClick={() => setSelectedEvent(ev)}
                  style={{
                    textAlign: 'left',
                    padding: 10,
                    borderRadius: 8,
                    cursor: 'pointer',
                    background: selectedEvent?.eventId === ev.eventId ? 'rgba(56,189,248,0.12)' : '#090d16',
                    border: selectedEvent?.eventId === ev.eventId ? '1px solid #38bdf8' : '1px solid #1e293b',
                    color: '#f8fafc',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#94a3b8' }}>
                    <span>{ev.language}/{ev.dialect} · {ev.sourceType}</span>
                    <span>{ev.verificationStatus} · {(ev.confidence * 100).toFixed(0)}%</span>
                  </div>
                  <div style={{ fontSize: 12, marginTop: 4, color: '#e2e8f0' }}>{ev.diffSummary || ev.sourceTitle}</div>
                  <div style={{ fontSize: 11, marginTop: 3, color: '#64748b' }}>
                    {ev.languageProfileVersion} · {ev.learningMechanism} · Used in {ev.futureUsage?.length || 0} trace(s)
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card" style={{ padding: 14, background: '#0d1322', border: '1px solid #1e293b', maxHeight: 520, overflowY: 'auto' }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#f8fafc', marginBottom: 10 }}>Event Provenance &amp; Governance Detail</div>
          {!selectedEvent ? (
            <div style={{ fontSize: 12, color: '#64748b' }}>Select an event from the ledger to inspect full provenance, approvals, and future usage.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#cbd5e1' }}>
              <div><strong>Event ID:</strong> {selectedEvent.eventId}</div>
              <div><strong>Scope &amp; Licence:</strong> {selectedEvent.privacyScope} · Licence: {selectedEvent.sourceLicence} · Location: {selectedEvent.sourceLocation}</div>
              <div><strong>Original Instance:</strong> <span style={{ color: '#fca5a5' }}>{selectedEvent.originalText || '—'}</span></div>
              <div><strong>Corrected Instance:</strong> <span style={{ color: '#86efac' }}>{selectedEvent.correctedText || '—'}</span></div>
              <div><strong>Supporting Evidence:</strong> {selectedEvent.supportingEvidence}</div>
              <div><strong>Learning Decision:</strong> {selectedEvent.learningMechanism} ({selectedEvent.languageProfileVersion})</div>
              <div><strong>Approval:</strong> {selectedEvent.approvalType} ({selectedEvent.approvalIdentity || 'None'})</div>
              <div><strong>Future Usage Traces ({selectedEvent.futureUsage?.length || 0}):</strong> {selectedEvent.futureUsage?.map((u: any) => u.traceId).join(', ') || 'None yet'}</div>
              <div><strong>Audit History ({selectedEvent.auditHistory?.length || 0}):</strong></div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: '#94a3b8' }}>
                {(selectedEvent.auditHistory || []).map((a: any) => (
                  <li key={a.id}>{a.createdAt} — {a.action} ({a.previousStatus || '—'} → {a.newStatus}): {a.reason}</li>
                ))}
              </ul>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                <button type="button" className="btn btn-gold" onClick={() => handleGovernanceAction(selectedEvent.eventId, 'approve')} style={{ fontSize: 11 }}>Approve &amp; Incorporate</button>
                <button type="button" className="btn btn-outline" onClick={() => handleGovernanceAction(selectedEvent.eventId, 'disable')} style={{ fontSize: 11 }}>Disable</button>
                <button type="button" className="btn btn-outline" onClick={() => handleGovernanceAction(selectedEvent.eventId, 'rollback')} style={{ fontSize: 11 }}>Rollback</button>
                <button type="button" className="btn btn-outline" onClick={() => handleExportEvent(selectedEvent.eventId)} style={{ fontSize: 11 }}>Export JSON</button>
                <button type="button" className="btn btn-outline" onClick={() => handleGovernanceAction(selectedEvent.eventId, 'delete')} style={{ fontSize: 11, color: '#fca5a5' }}>Delete</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Submit Correction + Generation Traces */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 14 }}>
        <form onSubmit={handleSubmitCorrection} className="card" style={{ padding: 14, background: '#0d1322', border: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#f8fafc' }}>Submit Traceable Language Correction</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" placeholder="Language (bho, bn, hi)" value={corrLang} onChange={(e) => setCorrLang(e.target.value)} required />
            <input className="input" placeholder="Dialect (standard)" value={corrDialect} onChange={(e) => setCorrDialect(e.target.value)} />
          </div>
          <input className="input" placeholder="Original generated expression" value={corrOriginal} onChange={(e) => setCorrOriginal(e.target.value)} required />
          <input className="input" placeholder="Corrected natural expression" value={corrCorrected} onChange={(e) => setCorrCorrected(e.target.value)} required />
          <input className="input" placeholder="Supporting evidence or note" value={corrEvidence} onChange={(e) => setCorrEvidence(e.target.value)} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#cbd5e1' }}>
            <input type="checkbox" checked={corrApproveNow} onChange={(e) => setCorrApproveNow(e.target.checked)} style={{ width: 'auto' }} />
            Approve &amp; incorporate into language profile immediately
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#cbd5e1' }}>
            <input type="checkbox" checked={corrSharedConsent} onChange={(e) => setCorrSharedConsent(e.target.checked)} style={{ width: 'auto' }} />
            Grant explicit consent for shared language knowledge
          </label>
          <button type="submit" className="btn btn-gold">Record Correction Event</button>
        </form>

        <div className="card" style={{ padding: 14, background: '#0d1322', border: '1px solid #1e293b', maxHeight: 360, overflowY: 'auto' }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>Generation Traces — &ldquo;Why did Auravo generate this?&rdquo; ({traces.length})</div>
          {traces.length === 0 ? (
            <div style={{ fontSize: 12, color: '#64748b' }}>No generation traces recorded yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {traces.map((t) => (
                <div key={t.traceId} style={{ padding: 10, borderRadius: 8, background: '#090d16', border: '1px solid #1e293b', fontSize: 12, color: '#cbd5e1' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: 11 }}>
                    <span>{t.language}/{t.dialect} · {t.modelName} ({t.promptProfileVersion})</span>
                    <button type="button" className="btn btn-outline" onClick={() => setSelectedTrace(selectedTrace?.traceId === t.traceId ? null : t)} style={{ fontSize: 10, padding: '2px 8px' }}>
                      {selectedTrace?.traceId === t.traceId ? 'Hide Why' : 'Why did Auravo generate this?'}
                    </button>
                  </div>
                  <div style={{ marginTop: 4, color: '#f8fafc' }}>{t.generatedScript}</div>
                  {selectedTrace?.traceId === t.traceId && (
                    <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #1e293b', fontSize: 11, color: '#94a3b8' }}>
                      <div><strong>Retrieved Evidence IDs:</strong> {t.retrievedEvidenceIds?.join(', ') || 'None'}</div>
                      <div><strong>Applied Rule IDs:</strong> {t.appliedRuleIds?.join(', ') || 'None'}</div>
                      <div><strong>Adapted Examples:</strong> {JSON.stringify(t.attributionBreakdown?.adaptedExamples || [])}</div>
                      <div><strong>Evaluation:</strong> {t.evaluationScore !== null && t.evaluationScore !== undefined ? `${t.evaluationScore} — ${t.evaluationNotes}` : 'Not evaluated'}</div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
