import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  OHM_LAW_V3_CONFIG,
  TITRATION_REFERENCE_TRIALS_ML,
  computeTitrationConcentration,
  fitResistanceThroughOrigin,
  simulateDilution,
  simulateOhmLaw,
  simulateTitration
} from '@ai/domain';
import { FlaskConical, Lock, Undo2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';

export function LabVersePage({ lang }: { lang: Lang }) {
  const { runId } = useParams();
  const navigate = useNavigate();

  const [tab, setTab] = useState<'ohm' | 'titration' | 'dilution'>('ohm');
  const [run, setRun] = useState<any | null>(null);
  const [prediction, setPrediction] = useState('');
  const [voltageV, setVoltageV] = useState(1.0);
  const [resValue, setResValue] = useState('');
  const [resUnit, setResUnit] = useState('Ω');
  const [conclusion, setConclusion] = useState('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // P1 Chemistry states
  const [addedBaseMl, setAddedBaseMl] = useState(24.0);
  const [c1, setC1] = useState(1.0);
  const [v1, setV1] = useState(25);
  const [v2, setV2] = useState(100);

  useEffect(() => {
    const load = async () => {
      if (!runId) return;
      try {
        const data = await apiFetch<any>(`/api/v1/lab-runs/${runId}`);
        setRun(data);
        setPrediction(data.prediction ?? '');
        setConclusion(data.conclusion ?? '');
        if (data.result_value !== null) setResValue(String(data.result_value));
      } catch (err) {
        setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not load lab run.' });
      }
    };
    load();
  }, [runId]);

  const startNewRun = async (isReference = false) => {
    setMsg(null);
    try {
      const created = await apiFetch<any>('/api/v1/lab-runs', {
        method: 'POST',
        body: JSON.stringify({ experiment_code: 'ohm-law', resistor_ohm: 10, is_reference: isReference })
      });
      navigate(`/labs/${created.id}`);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not start lab run.' });
    }
  };

  const handleSavePrediction = async () => {
    if (!run) return;
    setMsg(null);
    setSaving(true);
    try {
      await apiFetch(`/api/v1/lab-runs/${run.id}/prediction`, {
        method: 'PUT',
        body: JSON.stringify({ prediction })
      });
      setRun({ ...run, prediction });
      setMsg({ type: 'ok', text: 'Prediction saved. Apparatus controls unlocked.' });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Write 10–500 characters first.' });
    } finally {
      setSaving(false);
    }
  };

  const liveReading = run
    ? simulateOhmLaw(
        Math.min(6, Math.max(0, voltageV)),
        'V',
        Number(run.settings?.resistor_ohm ?? 10),
        Number(run.seed),
        Boolean(run.is_reference),
        OHM_LAW_V3_CONFIG
      )
    : null;

  const handleRecord = async () => {
    if (!run || !liveReading) return;
    setMsg(null);
    setSaving(true);
    try {
      const idemKey = typeof crypto !== 'undefined' && crypto.randomUUID
        ? `obs-${run.id}-${crypto.randomUUID()}`
        : `obs-${run.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const obs = await apiFetch<any>(`/api/v1/lab-runs/${run.id}/observations`, {
        method: 'POST',
        idempotencyKey: idemKey,
        body: JSON.stringify({
          control_value: voltageV,
          control_unit: 'V',
          client_result: liveReading.currentA
        })
      });
      const updatedObs = [...(run.observations ?? []), obs];
      const fit = fitResistanceThroughOrigin(updatedObs.map((o: any) => ({ v: o.control_value, i: o.result_value })), 10);
      setRun({ ...run, observations: updatedObs, fit });
      setMsg({ type: 'ok', text: `Recorded: ${obs.control_value} V → A1 = ${obs.result_value.toFixed(2)} A, A2 = ${obs.meter_a2_value.toFixed(2)} A.` });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not record reading.' });
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    if (!run) return;
    try {
      await apiFetch(`/api/v1/lab-runs/${run.id}/undo-last`, { method: 'POST' });
      const refreshed = await apiFetch<any>(`/api/v1/lab-runs/${run.id}`);
      setRun(refreshed);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not undo.' });
    }
  };

  const handleSubmitNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!run) return;
    setMsg(null);
    setSaving(true);
    try {
      const res = await apiFetch<any>(`/api/v1/lab-runs/${run.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          result_value: Number(resValue),
          result_unit: resUnit,
          conclusion
        })
      });
      setRun({ ...run, review_status: res.review_status, fit: res.fit });
      setMsg({ type: 'ok', text: res.message });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Check your readings, units, and conclusion.' });
    } finally {
      setSaving(false);
    }
  };

  const titrationLive = simulateTitration(25.0, 0.1, addedBaseMl);
  const titrationRef = computeTitrationConcentration(25.0, 0.1, TITRATION_REFERENCE_TRIALS_ML);
  const dilutionLive = simulateDilution(c1, v1, Math.max(v1, v2));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">LabVerse Virtual Laboratory</h1>
          <p className="text-xs text-slate-600">Bounded, syllabus-reviewed simulations — same pure engine in browser and server.</p>
        </div>
        <div className="flex gap-1.5 rounded-lg bg-white border border-slate-200 p-1">
          <button type="button" onClick={() => setTab('ohm')} className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === 'ohm' ? 'bg-navy text-white' : 'text-slate-700'}`}>
            Ohm's law (P0)
          </button>
          <button type="button" onClick={() => setTab('titration')} className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === 'titration' ? 'bg-navy text-white' : 'text-slate-700'}`}>
            Titration (P1)
          </button>
          <button type="button" onClick={() => setTab('dilution')} className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === 'dilution' ? 'bg-navy text-white' : 'text-slate-700'}`}>
            Dilution (P1)
          </button>
        </div>
      </div>

      {tab === 'ohm' && !run && (
        <div className="card p-8 text-center space-y-4">
          <FlaskConical className="h-10 w-10 text-teal-accent mx-auto" />
          <h2 className="text-lg font-bold text-slate-900">Ohm's Law with Two Ammeters (ohm-law v3)</h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            Predict whether current changes after a resistor, record at least 5 readings across 4+ voltages (0–6 V), graph current against voltage, calculate resistance, and explain your findings.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => startNewRun(false)} className="btn-primary">Start seeded run (2% meter noise)</button>
            <button type="button" onClick={() => startNewRun(true)} className="btn-secondary">Start reference run (fixture 9.94 Ω)</button>
          </div>
          {msg && <p className="text-sm text-red-700">{msg.text}</p>}
        </div>
      )}

      {tab === 'ohm' && run && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className={run.prediction ? 'text-teal-accent font-semibold' : 'font-bold text-cta'}>1 {t(lang, 'predict')}</span>
            <span>→</span>
            <span className={(run.observations?.length ?? 0) >= 5 ? 'text-teal-accent font-semibold' : ''}>2 {t(lang, 'measure')}</span>
            <span>→</span>
            <span className={resValue ? 'text-teal-accent font-semibold' : ''}>3 {t(lang, 'calculate')}</span>
            <span>→</span>
            <span>4 {t(lang, 'explain')}</span>
            <span className="ml-auto font-mono text-[11px] bg-slate-100 px-2 py-0.5 rounded">
              {run.version_label} · seed {run.seed} {run.is_reference ? '(reference fixture)' : ''}
            </span>
          </div>

          {msg && (
            <div role={msg.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2.5 text-sm flex items-center gap-2 ${msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
              {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
              {msg.text}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Apparatus Left */}
            <section className="lg:col-span-6 card p-5 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <svg viewBox="0 0 420 130" className="w-full" role="img" aria-label="Circuit: battery 0 to 6 V, ammeter A1, 10 ohm resistor, ammeter A2, voltmeter in parallel across resistor">
                  <rect x="30" y="34" width="360" height="72" rx="8" fill="none" stroke="#1e293b" strokeWidth="2.5" />
                  {/* Battery */}
                  <rect x="14" y="54" width="32" height="32" rx="4" fill="#fff" stroke="#0f243e" strokeWidth="2" />
                  <text x="30" y="74" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#0f243e">{voltageV.toFixed(1)}V</text>
                  {/* A1 */}
                  <circle cx="120" cy="34" r="18" fill="#fff" stroke="#0d7377" strokeWidth="2.5" />
                  <text x="120" y="31" textAnchor="middle" fontSize="8" fill="#64748b">A1</text>
                  <text x="120" y="42" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0d7377">{liveReading?.meterA1A.toFixed(2)}A</text>
                  {/* Resistor */}
                  <rect x="176" y="22" width="68" height="24" rx="4" fill="#fef3c7" stroke="#b45309" strokeWidth="2" />
                  <text x="210" y="38" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#92400e">R = 10 Ω</text>
                  {/* Voltmeter parallel */}
                  <path d="M168 34 L168 12 L252 12 L252 34" fill="none" stroke="#64748b" strokeWidth="1.5" strokeDasharray="3 2" />
                  <circle cx="210" cy="12" r="9" fill="#fff" stroke="#475569" strokeWidth="1.5" />
                  <text x="210" y="15" textAnchor="middle" fontSize="8" fontWeight="bold" fill="#475569">V</text>
                  {/* A2 */}
                  <circle cx="300" cy="34" r="18" fill="#fff" stroke="#0d7377" strokeWidth="2.5" />
                  <text x="300" y="31" textAnchor="middle" fontSize="8" fill="#64748b">A2</text>
                  <text x="300" y="42" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0d7377">{liveReading?.meterA2A.toFixed(2)}A</text>
                  <text x="210" y="122" textAnchor="middle" fontSize="10" fill="#475569">Constant 25 °C · No heating model assumption</text>
                </svg>
              </div>

              {!run.prediction && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <Lock className="h-4 w-4 shrink-0" />
                  Write your prediction in the notebook on the right to unlock the voltage controls.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="v-field" className="block text-xs font-medium text-slate-700">Voltage (0 to 6 V)</label>
                  <input
                    id="v-field"
                    type="number"
                    min={0}
                    max={6}
                    step={0.5}
                    disabled={!run.prediction || run.review_status === 'submitted' || run.review_status === 'accepted'}
                    value={voltageV}
                    onChange={(e) => setVoltageV(Math.min(6, Math.max(0, Number(e.target.value))))}
                    className="input-field mt-1 font-mono"
                  />
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] text-slate-500">Meter A1 (before)</div>
                  <div className="font-mono text-base font-bold text-teal-accent">{liveReading?.meterA1A.toFixed(2)} A</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] text-slate-500">Meter A2 (after)</div>
                  <div className="font-mono text-base font-bold text-teal-accent">{liveReading?.meterA2A.toFixed(2)} A</div>
                </div>
              </div>

              <div>
                <label htmlFor="v-slider" className="sr-only">Adjust voltage slider</label>
                <input
                  id="v-slider"
                  type="range"
                  min={0}
                  max={6}
                  step={0.5}
                  disabled={!run.prediction || run.review_status === 'submitted' || run.review_status === 'accepted'}
                  value={voltageV}
                  onChange={(e) => setVoltageV(Number(e.target.value))}
                  className="w-full accent-teal-accent"
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400">
                  <span>0 V</span><span>2 V</span><span>4 V</span><span>6 V (limit)</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!run.prediction || saving || run.review_status === 'submitted' || run.review_status === 'accepted'}
                  onClick={handleRecord}
                  className="btn-primary"
                >
                  {t(lang, 'recordReading')}
                </button>
                <button
                  type="button"
                  disabled={(run.observations?.length ?? 0) === 0 || run.review_status === 'submitted' || run.review_status === 'accepted'}
                  onClick={handleUndo}
                  className="btn-secondary"
                >
                  <Undo2 className="h-4 w-4" /> {t(lang, 'undoLast')}
                </button>
              </div>

              {/* I-V Graph SVG */}
              <div className="border-t border-slate-200 pt-3">
                <h3 className="text-xs font-semibold text-slate-700 mb-2">Voltage (V) against Current (A)</h3>
                <svg viewBox="0 0 360 150" className="w-full bg-white border border-slate-200 rounded-lg" role="img" aria-label="Voltage versus current plot from recorded observations">
                  <line x1="40" y1="125" x2="340" y2="125" stroke="#94a3b8" strokeWidth="1.5" />
                  <line x1="40" y1="15" x2="40" y2="125" stroke="#94a3b8" strokeWidth="1.5" />
                  <text x="190" y="144" textAnchor="middle" fontSize="10" fill="#475569">Current I (A)</text>
                  <text x="12" y="70" textAnchor="middle" fontSize="10" fill="#475569" transform="rotate(-90 12 70)">Voltage V (V)</text>
                  {run.fit && (
                    <line
                      x1="40"
                      y1="125"
                      x2={Math.min(335, 40 + (6 / run.fit.resistanceOhm) * 420)}
                      y2="20"
                      stroke="#0d7377"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                  )}
                  {(run.observations ?? []).map((o: any) => {
                    const cx = 40 + Math.min(295, o.result_value * 420);
                    const cy = 125 - (o.control_value / 6) * 105;
                    return <circle key={o.id} cx={cx} cy={cy} r="4.5" fill="#c2410c" />;
                  })}
                </svg>
              </div>
              <p className="text-[11px] text-slate-500">Safety notice: {run.safety_notice}</p>
            </section>

            {/* Notebook Right */}
            <section className="lg:col-span-6 card p-5 space-y-4">
              <h2 className="text-base font-bold text-slate-900">Notebook</h2>

              <div className="space-y-2">
                <label htmlFor="pred-input" className="block text-xs font-semibold text-slate-700">Step 1: My prediction (10–500 chars)</label>
                <textarea
                  id="pred-input"
                  rows={2}
                  disabled={run.review_status === 'submitted' || run.review_status === 'accepted'}
                  value={prediction}
                  onChange={(e) => setPrediction(e.target.value)}
                  placeholder="Will the second ammeter read more, less, or the same as the first?"
                  className="input-field"
                />
                {run.review_status !== 'submitted' && run.review_status !== 'accepted' && (
                  <button type="button" onClick={handleSavePrediction} disabled={saving} className="btn-secondary text-xs min-h-[34px]">
                    Save prediction & unlock controls
                  </button>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-700 mb-1.5">Step 2: Recorded readings ({run.observations?.length ?? 0} of 5 min)</h3>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 text-left">V (V)</th>
                        <th className="px-3 py-2 text-left">A1 (A)</th>
                        <th className="px-3 py-2 text-left">A2 (A)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {(run.observations ?? []).length === 0 ? (
                        <tr><td colSpan={3} className="px-3 py-3 text-slate-400 font-sans">No readings recorded yet.</td></tr>
                      ) : run.observations.map((o: any) => (
                        <tr key={o.id}>
                          <td className="px-3 py-1.5">{o.control_value.toFixed(1)}</td>
                          <td className="px-3 py-1.5">{o.result_value.toFixed(2)}</td>
                          <td className="px-3 py-1.5">{o.meter_a2_value.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {run.fit && (
                  <p className="mt-2 rounded bg-teal-soft px-3 py-2 text-xs text-teal-accent font-mono">
                    Best fit through zero: R = Σ(V×I)/Σ(I²) = {run.fit.sumVI} ÷ {run.fit.sumII} = <strong>{run.fit.resistanceOhm} Ω</strong> ({run.fit.deviationFromNominalPct}% from 10 Ω)
                  </p>
                )}
              </div>

              <form onSubmit={handleSubmitNotebook} className="space-y-3 border-t border-slate-200 pt-3">
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label htmlFor="res-val" className="block text-xs font-semibold text-slate-700">Step 3: Resistance from my graph</label>
                    <input
                      id="res-val"
                      type="number"
                      step="any"
                      required
                      disabled={run.review_status === 'submitted' || run.review_status === 'accepted'}
                      value={resValue}
                      onChange={(e) => setResValue(e.target.value)}
                      className="input-field mt-1 font-mono"
                    />
                  </div>
                  <div className="w-24">
                    <label htmlFor="res-unit" className="block text-xs font-semibold text-slate-700">Unit</label>
                    <select id="res-unit" value={resUnit} onChange={(e) => setResUnit(e.target.value)} className="input-field mt-1 font-mono">
                      <option value="Ω">Ω</option>
                      <option value="mΩ">mΩ</option>
                      <option value="kΩ">kΩ</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="conc-input" className="block text-xs font-semibold text-slate-700">Step 4: Explain what you observed (20–1000 chars)</label>
                  <textarea
                    id="conc-input"
                    rows={3}
                    required
                    minLength={20}
                    disabled={run.review_status === 'submitted' || run.review_status === 'accepted'}
                    value={conclusion}
                    onChange={(e) => setConclusion(e.target.value)}
                    placeholder="Compare your prediction to meters A1 and A2 and explain your resistance slope."
                    className="input-field mt-1"
                  />
                </div>

                {run.review_status === 'submitted' || run.review_status === 'accepted' ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                    <strong>Status: {run.review_status}</strong>
                    {run.teacher_comment && <p className="mt-1">Teacher feedback: {run.teacher_comment}</p>}
                  </div>
                ) : (
                  <button type="submit" disabled={saving} className="btn-primary w-full">{t(lang, 'submitNotebook')}</button>
                )}
                <Link to="/learn" className="block text-center text-xs text-teal-accent hover:underline">Return to {t(lang, 'myLearning')}</Link>
              </form>
            </section>
          </div>
        </div>
      )}

      {tab === 'titration' && (
        <div className="card p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Acid-Base Titration (P1 Reviewed Simulation)</h2>
              <p className="text-xs text-slate-600">25.0 mL HCl titrated with 0.100 M NaOH (1:1 reaction). Colours are always paired with words for accessibility.</p>
            </div>
            <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900">
              Do real titrations only in the supervised laboratory.
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-3">
              <label htmlFor="base-ml" className="block text-sm font-medium text-slate-700">
                Added NaOH volume: <strong className="font-mono">{addedBaseMl.toFixed(1)} mL</strong>
              </label>
              <input id="base-ml" type="range" min={0} max={35} step={0.1} value={addedBaseMl} onChange={(e) => setAddedBaseMl(Number(e.target.value))} className="w-full accent-teal-accent" />
              <div className="rounded-lg border border-slate-200 p-4 flex items-center gap-4">
                <div className={`h-16 w-16 rounded-full border-2 ${titrationLive.indicatorLabel.includes('colourless') ? 'bg-slate-50 border-slate-300' : titrationLive.indicatorLabel.includes('faint') ? 'bg-pink-100 border-pink-300' : 'bg-pink-400 border-pink-600'}`} />
                <div>
                  <div className="text-xs text-slate-500">Indicator word label</div>
                  <div className="font-bold text-slate-900">{titrationLive.indicatorLabel}</div>
                  <div className="font-mono text-xs text-slate-600">pH ≈ {titrationLive.ph}</div>
                </div>
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 text-xs space-y-2">
              <div className="font-semibold text-slate-900">Reference trials fixture (PRD Section 6.2 D)</div>
              <p className="font-mono">Base volumes: {titrationRef.trialsMl.join(', ')} mL → mean = {titrationRef.meanVolumeMl} mL</p>
              <p className="font-mono">Acid concentration = 0.100 × {titrationRef.meanVolumeMl} ÷ 25.0 = <strong>{titrationRef.acidMolarity} M</strong></p>
            </div>
          </div>
        </div>
      )}

      {tab === 'dilution' && (
        <div className="card p-6 space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Solution Dilution Visualizer (P1 — C₁V₁ = C₂V₂)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="c1" className="block text-xs font-medium text-slate-700">Initial C₁ (M)</label>
              <input id="c1" type="number" step="0.1" min="0.1" max="2" value={c1} onChange={(e) => setC1(Number(e.target.value))} className="input-field mt-1 font-mono" />
            </div>
            <div>
              <label htmlFor="v1" className="block text-xs font-medium text-slate-700">Initial V₁ (mL)</label>
              <input id="v1" type="number" min="1" max="200" value={v1} onChange={(e) => setV1(Number(e.target.value))} className="input-field mt-1 font-mono" />
            </div>
            <div>
              <label htmlFor="v2" className="block text-xs font-medium text-slate-700">Final V₂ (mL)</label>
              <input id="v2" type="number" min={v1} max="1000" value={v2} onChange={(e) => setV2(Number(e.target.value))} className="input-field mt-1 font-mono" />
            </div>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 flex items-center gap-4">
            <div className={`h-14 w-14 rounded-lg border ${dilutionLive.c2Molar >= 0.5 ? 'bg-blue-700 border-blue-900' : dilutionLive.c2Molar >= 0.15 ? 'bg-blue-400 border-blue-600' : 'bg-blue-100 border-blue-300'}`} />
            <div>
              <div className="font-mono text-base font-bold text-slate-900">C₂ = {dilutionLive.c2Molar} M</div>
              <div className="text-xs text-slate-600">Appearance: <strong>{dilutionLive.intensityWord}</strong></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
