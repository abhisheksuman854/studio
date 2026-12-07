import React, { useEffect, useState } from 'react';

interface ProviderStatus {
  available: boolean;
  status: string;
  providerId: string;
  isPhotorealistic: boolean;
  licenceStatus: string;
  blockerReason: string | null;
  forbiddenDependenciesExcluded: string[];
}

interface PerformanceKeyframe {
  timeSec: number;
  phase: string;
  eyeGaze: { horizontal: number; vertical: number };
  blink: { left: number; right: number; naturalCurve: boolean };
  expression: { preset: string; intensity: number };
}

interface PerformanceSpec {
  title: string;
  durationSec: number;
  fps: number;
  keyframes: PerformanceKeyframe[];
}

export function PhotorealisticFacePanel({
  selectedCharacterId,
  api,
}: {
  selectedCharacterId: number | null;
  api: (method: string, url: string, body?: any) => Promise<any>;
}) {
  const [provider, setProvider] = useState<ProviderStatus | null>(null);
  const [defaultPerf, setDefaultPerf] = useState<PerformanceSpec | null>(null);

  // Separated control channels
  const [gazeX, setGazeX] = useState(0);
  const [gazeY, setGazeY] = useState(0);
  const [leftUpper, setLeftUpper] = useState(0);
  const [rightUpper, setRightUpper] = useState(0);
  const [leftLower, setLeftLower] = useState(0);
  const [rightLower, setRightLower] = useState(0);
  const [blinkL, setBlinkL] = useState(0);
  const [blinkR, setBlinkR] = useState(0);
  const [naturalBlinkCurve, setNaturalBlinkCurve] = useState(true);
  const [expressionPreset, setExpressionPreset] = useState('neutral');
  const [expressionIntensity, setExpressionIntensity] = useState(0.35);
  const [yawDeg, setYawDeg] = useState(0);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [rollDeg, setRollDeg] = useState(0);

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [renderOutput, setRenderOutput] = useState<{ relativeUrl: string; type: 'preview' | 'video' } | null>(null);

  useEffect(() => {
    api('GET', '/videos/photorealistic-face/status')
      .then((res) => {
        if (res?.provider) setProvider(res.provider);
        if (res?.defaultPerformance) setDefaultPerf(res.defaultPerformance);
      })
      .catch(() => {});
  }, []);

  const handlePreviewFrame = async () => {
    if (!selectedCharacterId) {
      setActionError('Select a character portrait first.');
      return;
    }
    setBusy(true);
    setActionError(null);
    setRenderOutput(null);
    try {
      const res = await api('POST', '/videos/photorealistic-face/preview', {
        characterId: selectedCharacterId,
        eyeGaze: { horizontal: gazeX, vertical: gazeY },
        eyelid: { leftUpper, rightUpper, leftLower, rightLower },
        blink: { left: blinkL, right: blinkR, naturalCurve: naturalBlinkCurve },
        expression: { preset: expressionPreset, intensity: expressionIntensity },
        headMovement: { yawDeg, pitchDeg, rollDeg },
      });
      if (res?.relativeUrl) {
        setRenderOutput({ relativeUrl: res.relativeUrl, type: 'preview' });
      }
    } catch (err: any) {
      setActionError(err?.message || 'Photorealistic preview unavailable.');
    } finally {
      setBusy(false);
    }
  };

  const handleRenderPerformance = async () => {
    if (!selectedCharacterId) {
      setActionError('Select a character portrait first.');
      return;
    }
    setBusy(true);
    setActionError(null);
    setRenderOutput(null);
    try {
      const res = await api('POST', '/videos/photorealistic-face/render-performance', {
        characterId: selectedCharacterId,
        fps: 30,
        durationSec: 10,
      });
      if (res?.relativeUrl) {
        setRenderOutput({ relativeUrl: res.relativeUrl, type: 'video' });
      }
    } catch (err: any) {
      setActionError(err?.message || 'Photorealistic performance render unavailable.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      style={{
        marginTop: 22,
        padding: 18,
        borderRadius: 12,
        background: 'rgba(15, 23, 42, 0.85)',
        border: '1px solid rgba(56, 189, 248, 0.28)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc' }}>
            Photorealistic Eye Gaze &amp; Facial Performance (Phase 1)
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#94a3b8' }}>
            Genuine identity-preserving neural facial performance boundary. Legacy 2D warps &amp; eyelid overlays are strictly excluded.
          </p>
        </div>
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            padding: '4px 10px',
            borderRadius: 6,
            background: provider?.available ? 'rgba(22, 163, 74, 0.16)' : 'rgba(239, 68, 68, 0.16)',
            border: `1px solid ${provider?.available ? 'rgba(74, 222, 128, 0.4)' : 'rgba(248, 113, 113, 0.4)'}`,
            color: provider?.available ? '#4ade80' : '#fca5a5',
          }}
        >
          Provider: {provider ? `${provider.status} (${provider.providerId})` : 'Checking...'}
        </span>
      </div>

      {provider && !provider.available && (
        <div
          style={{
            marginTop: 12,
            padding: '10px 12px',
            borderRadius: 8,
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(251, 191, 36, 0.35)',
            color: '#fde68a',
            fontSize: 12,
          }}
        >
          <strong>Honest Availability Report:</strong> {provider.blockerReason}
        </div>
      )}

      {/* Separated Control Channels */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 12,
          marginTop: 14,
        }}
      >
        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(2, 6, 23, 0.65)', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8', marginBottom: 6 }}>1. Eye Gaze</div>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Horizontal ({gazeX.toFixed(2)})
            <input type="range" min={-1} max={1} step={0.05} value={gazeX} onChange={(e) => setGazeX(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Vertical ({gazeY.toFixed(2)})
            <input type="range" min={-1} max={1} step={0.05} value={gazeY} onChange={(e) => setGazeY(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
        </div>

        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(2, 6, 23, 0.65)', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8', marginBottom: 6 }}>2. Eyelid Movement</div>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Upper L/R ({leftUpper.toFixed(2)} / {rightUpper.toFixed(2)})
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={leftUpper}
              onChange={(e) => {
                const v = Number(e.target.value);
                setLeftUpper(v);
                setRightUpper(v);
              }}
              style={{ width: '100%' }}
            />
          </label>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Lower L/R ({leftLower.toFixed(2)} / {rightLower.toFixed(2)})
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={leftLower}
              onChange={(e) => {
                const v = Number(e.target.value);
                setLeftLower(v);
                setRightLower(v);
              }}
              style={{ width: '100%' }}
            />
          </label>
        </div>

        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(2, 6, 23, 0.65)', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8', marginBottom: 6 }}>3. Blink</div>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Closure L/R ({blinkL.toFixed(2)} / {blinkR.toFixed(2)})
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={blinkL}
              onChange={(e) => {
                const v = Number(e.target.value);
                setBlinkL(v);
                setBlinkR(v);
              }}
              style={{ width: '100%' }}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#cbd5e1', marginTop: 6 }}>
            <input type="checkbox" checked={naturalBlinkCurve} onChange={(e) => setNaturalBlinkCurve(e.target.checked)} />
            Asymmetric natural blink curve
          </label>
        </div>

        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(2, 6, 23, 0.65)', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8', marginBottom: 6 }}>4. Expression</div>
          <select
            value={expressionPreset}
            onChange={(e) => setExpressionPreset(e.target.value)}
            style={{ width: '100%', padding: 4, borderRadius: 4, background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', fontSize: 12 }}
          >
            <option value="neutral">Neutral</option>
            <option value="gentle_smile">Gentle Smile</option>
            <option value="soft_warmth">Soft Warmth</option>
            <option value="happy">Happy</option>
            <option value="thinking">Thinking</option>
            <option value="surprised">Surprised</option>
          </select>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1', marginTop: 6 }}>
            Intensity ({expressionIntensity.toFixed(2)})
            <input type="range" min={0} max={1.5} step={0.05} value={expressionIntensity} onChange={(e) => setExpressionIntensity(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
        </div>

        <div style={{ padding: 10, borderRadius: 8, background: 'rgba(2, 6, 23, 0.65)', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8', marginBottom: 6 }}>5. Head Movement</div>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Yaw ({yawDeg}°)
            <input type="range" min={-25} max={25} step={1} value={yawDeg} onChange={(e) => setYawDeg(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
          <label style={{ display: 'block', fontSize: 11, color: '#cbd5e1' }}>
            Pitch ({pitchDeg}°) / Roll ({rollDeg}°)
            <input type="range" min={-20} max={20} step={1} value={pitchDeg} onChange={(e) => setPitchDeg(Number(e.target.value))} style={{ width: '100%' }} />
          </label>
        </div>
      </div>

      {/* 10-Second 7-Phase Timeline Summary */}
      {defaultPerf && (
        <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: 'rgba(2, 6, 23, 0.5)', border: '1px solid #1e293b' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0', marginBottom: 4 }}>
            {defaultPerf.title} ({defaultPerf.durationSec}s @ {defaultPerf.fps} fps, {defaultPerf.keyframes.length} keyframes)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {defaultPerf.keyframes.map((k, idx) => (
              <span key={idx} style={{ fontSize: 10, padding: '2px 7px', borderRadius: 4, background: '#1e293b', color: '#cbd5e1' }}>
                {k.timeSec.toFixed(2)}s: {k.phase}
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-outline" onClick={handlePreviewFrame} disabled={busy}>
          {busy ? 'Working...' : 'Preview Photorealistic Frame'}
        </button>
        <button type="button" className="btn btn-gold" onClick={handleRenderPerformance} disabled={busy}>
          {busy ? 'Rendering...' : 'Render 10s Performance MP4'}
        </button>
      </div>

      {actionError && (
        <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 6, background: 'rgba(239, 68, 68, 0.14)', color: '#fca5a5', fontSize: 12 }}>
          {actionError}
        </div>
      )}

      {renderOutput && (
        <div style={{ marginTop: 12 }}>
          {renderOutput.type === 'video' ? (
            <video src={renderOutput.relativeUrl} controls style={{ maxWidth: 320, borderRadius: 8 }} />
          ) : (
            <img src={renderOutput.relativeUrl} alt="Photorealistic frame preview" style={{ maxWidth: 320, borderRadius: 8 }} />
          )}
        </div>
      )}
    </section>
  );
}
