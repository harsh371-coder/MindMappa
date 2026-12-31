import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, ArrowDown, Trash2, Sparkles, BookOpen, CheckCircle2, AlertTriangle, Printer } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import type { MeResponse } from '../components/Layout';

export function PlannerPage({ me }: { me: MeResponse }) {
  const qc = useQueryClient();
  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: () => apiFetch<{ classes: any[] }>('/api/v1/classes') });
  const compsQuery = useQuery({ queryKey: ['competencies'], queryFn: () => apiFetch<{ competencies: any[] }>('/api/v1/competencies') });
  const sourcesQuery = useQuery({ queryKey: ['sources'], queryFn: () => apiFetch<{ sources: any[] }>('/api/v1/content/sources') });
  const plansQuery = useQuery({ queryKey: ['lesson-plans'], queryFn: () => apiFetch<{ plans: any[] }>('/api/v1/lesson-plans') });

  const [classId, setClassId] = useState('');
  const [selectedComps, setSelectedComps] = useState<string[]>([]);
  const [durationMin, setDurationMin] = useState(40);
  const [language, setLanguage] = useState<'en' | 'hi' | 'mr'>('en');
  const [resources, setResources] = useState<string[]>(['projector', 'board', 'labverse', 'worksheets']);
  const [note, setNote] = useState('');
  const [modeOverride, setModeOverride] = useState<string>('');
  const [activePlan, setActivePlan] = useState<any | null>(null);
  const [openSource, setOpenSource] = useState<any | null>(null);
  const [reflection, setReflection] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [generating, setGenerating] = useState(false);

  const effectiveClassId = classId || classesQuery.data?.classes?.[0]?.id || '';
  const comps = compsQuery.data?.competencies ?? [];
  const effectiveComps = selectedComps.length > 0 ? selectedComps : (comps.slice(0, 2).map((c: any) => c.id));

  const toggleComp = (id: string) => {
    setSelectedComps((prev) => {
      const base = prev.length > 0 ? prev : effectiveComps;
      if (base.includes(id)) return base.filter((x) => x !== id);
      if (base.length >= 3) return prev;
      return [...base, id];
    });
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setGenerating(true);
    try {
      const res = await apiFetch<any>('/api/v1/lesson-plans/drafts', {
        method: 'POST',
        idempotencyKey: `lp-${effectiveClassId}-${durationMin}-${Date.now()}`,
        body: JSON.stringify({
          class_id: effectiveClassId,
          competency_ids: effectiveComps,
          duration_min: durationMin,
          resources,
          language,
          note: note.trim() || undefined,
          ...(me.demo_mode && modeOverride ? { mode_override: modeOverride } : {})
        })
      });
      setActivePlan({
        id: res.plan_id,
        status: res.status,
        duration_min: durationMin,
        uses_class_evidence: res.uses_class_evidence,
        ai_mode: res.ai_mode,
        parts: res.parts,
        issues: res.issues ?? [],
        adjustment_note: res.adjustment_note
      });
      setBanner({
        type: res.valid ? 'ok' : 'err',
        text: res.valid
          ? `Draft ready (${res.total_min} min, AI mode: ${res.ai_mode}). Review sources and edit before approving.`
          : `Draft generated with ${res.issues.length} validation warning(s). Resolve issues before approving.`
      });
      qc.invalidateQueries({ queryKey: ['lesson-plans'] });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof ApiError
          ? `${err.message} (You can open a previous approved plan below or start from the manual template.)`
          : 'Could not draft plan.'
      });
    } finally {
      setGenerating(false);
    }
  };

  const openManualTemplate = async () => {
    setBanner(null);
    const defaultParts = [
      { min: 5, title: 'Predict', activity: 'Ask learners to predict current before and after a bulb.', sources: ['S-14'] },
      { min: 15, title: 'Guided activity', activity: 'Observe or demonstrate series current in class.', sources: ['S-14'] },
      { min: Math.max(5, durationMin - 20), title: 'Practice and exit check', activity: 'Short targeted check questions.', sources: ['S-22'] }
    ];
    try {
      const saved = await apiFetch<any>('/api/v1/lesson-plans/manual', {
        method: 'POST',
        body: JSON.stringify({
          class_id: effectiveClassId,
          competency_ids: effectiveComps,
          title: `Manual lesson plan (${durationMin} min)`,
          duration_min: durationMin,
          language,
          resources,
          parts: defaultParts
        })
      });
      setActivePlan({
        id: saved.plan_id,
        status: saved.status,
        duration_min: durationMin,
        uses_class_evidence: false,
        ai_mode: 'manual',
        is_manual: true,
        parts: saved.parts,
        issues: []
      });
      setBanner({ type: 'ok', text: 'Manual lesson template created and saved to your plans.' });
      qc.invalidateQueries({ queryKey: ['lesson-plans'] });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not create manual template.' });
    }
  };

  const movePart = (idx: number, dir: -1 | 1) => {
    if (!activePlan) return;
    const next = [...activePlan.parts];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    setActivePlan({ ...activePlan, parts: next });
  };

  const deletePart = (idx: number) => {
    if (!activePlan) return;
    setActivePlan({ ...activePlan, parts: activePlan.parts.filter((_: any, i: number) => i !== idx) });
  };

  const handleApprove = async () => {
    if (!activePlan?.id) {
      setBanner({ type: 'ok', text: 'Manual template ready for classroom printing.' });
      return;
    }
    try {
      await apiFetch(`/api/v1/lesson-plans/${activePlan.id}`, {
        method: 'PUT',
        body: JSON.stringify({ parts: activePlan.parts })
      });
      await apiFetch(`/api/v1/lesson-plans/${activePlan.id}/approve`, { method: 'POST' });
      setActivePlan({ ...activePlan, status: 'approved' });
      setBanner({ type: 'ok', text: 'Lesson plan approved and finalized.' });
      qc.invalidateQueries({ queryKey: ['lesson-plans'] });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Resolve issues before approving.' });
    }
  };

  const handleReflect = async () => {
    if (!activePlan?.id || !reflection.trim()) return;
    try {
      await apiFetch(`/api/v1/lesson-plans/${activePlan.id}/reflect`, {
        method: 'POST',
        body: JSON.stringify({ reflection })
      });
      setBanner({ type: 'ok', text: 'Reflection saved.' });
      setReflection('');
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not save reflection.' });
    }
  };

  const totalUsed = (activePlan?.parts ?? []).reduce((s: number, p: any) => s + Number(p.min || 0), 0);
  const sources = sourcesQuery.data?.sources ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">TeachPilot Lesson Planner</h1>
          <p className="text-xs text-slate-600">Grounded strictly in approved school notes. Sends anonymous class counts only — never learner names.</p>
        </div>
        <div className="flex gap-2 no-print">
          <button type="button" onClick={openManualTemplate} className="btn-secondary text-xs">Manual template</button>
          <button type="button" onClick={() => window.print()} className="btn-secondary text-xs"><Printer className="h-3.5 w-3.5" /> Print / PDF</button>
        </div>
      </div>

      {banner && (
        <div role={banner.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm flex items-start gap-2 ${banner.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {banner.type === 'ok' ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> : <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Request Form */}
        <form onSubmit={handleGenerate} className="no-print lg:col-span-4 card p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Draft a lesson plan</h2>
          <div>
            <label htmlFor="lp-class" className="block text-xs font-medium text-slate-700">Class</label>
            <select id="lp-class" value={effectiveClassId} onChange={(e) => setClassId(e.target.value)} className="input-field mt-1">
              {(classesQuery.data?.classes ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <span className="block text-xs font-medium text-slate-700 mb-1">Competencies (1 to 3)</span>
            <div className="space-y-1.5 max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2">
              {comps.map((c: any) => (
                <label key={c.id} className="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" checked={effectiveComps.includes(c.id)} onChange={() => toggleComp(c.id)} />
                  <span className="font-mono text-[10px] text-slate-500">{c.code.replace('PHY10-', '')}</span>
                  <span className="text-slate-800">{c.title}</span>
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Tip: select only ELE-06 to verify zero model calls on NO_APPROVED_SOURCE.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="lp-dur" className="block text-xs font-medium text-slate-700">Minutes (20–120)</label>
              <input id="lp-dur" type="number" min={20} max={120} value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} className="input-field mt-1 font-mono" />
            </div>
            <div>
              <label htmlFor="lp-lang" className="block text-xs font-medium text-slate-700">Language</label>
              <select id="lp-lang" value={language} onChange={(e) => setLanguage(e.target.value as any)} className="input-field mt-1">
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="mr">Marathi</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="lp-note" className="block text-xs font-medium text-slate-700">Optional note (≤300 chars)</label>
            <textarea id="lp-note" maxLength={300} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Include pair discussion" className="input-field mt-1" />
          </div>
          {me.demo_mode ? (
            <div>
              <label htmlFor="lp-mode" className="block text-xs font-medium text-slate-700">AI gateway simulator (demo mode)</label>
              <select id="lp-mode" value={modeOverride} onChange={(e) => setModeOverride(e.target.value)} className="input-field mt-1 font-mono text-xs">
                <option value="">Server default ({me.ai_mode})</option>
                <option value="fixed">fixed (mock JSON + S-14/S-22)</option>
                <option value="wrong_quote">wrong_quote (bad source + wrong math 3 A)</option>
                <option value="invalid_json">invalid_json (repair failure)</option>
                <option value="down">down (manual fallback)</option>
              </select>
            </div>
          ) : (
            <p className="text-[11px] font-mono text-slate-500">AI mode: {me.ai_mode === 'live' ? 'LIVE' : `MOCK (${me.ai_mode})`}</p>
          )}
          <button type="submit" disabled={generating} className="btn-primary w-full">
            <Sparkles className="h-4 w-4" />
            {generating ? 'Drafting…' : 'Generate draft'}
          </button>

          <div className="border-t border-slate-200 pt-3">
            <h3 className="text-xs font-semibold text-slate-600 mb-2">Previous plans</h3>
            <ul className="space-y-1.5 text-xs">
              {(plansQuery.data?.plans ?? []).map((p: any) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setActivePlan({
                      id: p.id,
                      status: p.status,
                      duration_min: p.duration_min,
                      uses_class_evidence: p.uses_class_evidence,
                      ai_mode: p.ai_mode,
                      has_retired_source: p.has_retired_source,
                      parts: p.latest_version?.parts ?? [],
                      issues: p.latest_version?.issues ?? [],
                      adjustment_note: p.latest_version?.adjustment_note
                    })}
                    className="w-full rounded border border-slate-200 px-2.5 py-2 text-left hover:bg-slate-50"
                  >
                    <div className="font-medium text-slate-800">{p.title}</div>
                    <div className="text-[11px] text-slate-500">{p.status} · {p.duration_min} min {p.has_retired_source ? '· ⚠ retired source' : ''}</div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </form>

        {/* Editable Lesson Cards + Source Drawer */}
        <section className="lg:col-span-8 space-y-4">
          {!activePlan ? (
            <div className="card p-10 text-center space-y-2 text-sm text-slate-500">
              <p>Select competencies and click <strong>Generate draft</strong>, or open a previous plan on the left.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">{totalUsed} of {activePlan.duration_min} minutes</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">{activePlan.status}</span>
                    {!activePlan.uses_class_evidence && (
                      <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800">General plan (no class evidence)</span>
                    )}
                  </div>
                  <div className="h-2 w-60 rounded-full bg-slate-200 overflow-hidden">
                    <div className={`h-full ${totalUsed === activePlan.duration_min ? 'bg-emerald-600' : 'bg-amber-500'}`} style={{ width: `${Math.min(100, (totalUsed / Math.max(1, activePlan.duration_min)) * 100)}%` }} />
                  </div>
                </div>
                <button type="button" onClick={handleApprove} className="btn-primary text-xs no-print">
                  Approve plan
                </button>
              </div>

              {activePlan.adjustment_note && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-900">{activePlan.adjustment_note}</div>
              )}

              {activePlan.parts.map((part: any, i: number) => (
                <article key={i} className="card p-4 flex gap-4 items-start">
                  <div className="w-16 shrink-0 text-center rounded-lg bg-slate-50 border border-slate-200 py-2">
                    <input
                      aria-label={`Minutes for ${part.title}`}
                      type="number"
                      min={1}
                      max={120}
                      value={part.min}
                      onChange={(e) => {
                        const next = [...activePlan.parts];
                        next[i] = { ...part, min: Math.max(1, Number(e.target.value)) };
                        setActivePlan({ ...activePlan, parts: next });
                      }}
                      className="w-12 text-center font-mono text-sm font-bold bg-transparent"
                    />
                    <div className="text-[10px] text-slate-500">min</div>
                  </div>
                  <div className="flex-1 space-y-1.5">
                    <h3 className="text-sm font-bold text-slate-900">{part.title}</h3>
                    <p className="text-xs text-slate-700 leading-relaxed">{part.activity}</p>
                    {part.mathFlag && (
                      <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-900">
                        <strong>Needs review:</strong> {part.mathFlag}
                      </div>
                    )}
                    {part.needsVerify && (
                      <span className="inline-block rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">Teacher to verify</span>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {(part.sources ?? []).map((code: string) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setOpenSource(sources.find((s: any) => s.code === code) ?? { code, title: 'Unknown source', passage: 'Not found in approved library.' })}
                          className="inline-flex items-center gap-1 rounded border border-teal-accent/30 bg-teal-soft px-2 py-0.5 text-[11px] font-mono text-teal-accent hover:bg-teal-100"
                        >
                          <BookOpen className="h-3 w-3" /> {code}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="no-print flex flex-col gap-1">
                    <button type="button" onClick={() => movePart(i, -1)} aria-label="Move up" className="rounded border border-slate-200 p-1 hover:bg-slate-50"><ArrowUp className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => movePart(i, 1)} aria-label="Move down" className="rounded border border-slate-200 p-1 hover:bg-slate-50"><ArrowDown className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => deletePart(i)} aria-label="Delete part" className="rounded border border-slate-200 p-1 text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </article>
              ))}

              {activePlan.status === 'approved' && activePlan.id && (
                <div className="no-print card p-4 flex gap-2">
                  <input value={reflection} onChange={(e) => setReflection(e.target.value)} placeholder="One-line reflection: what worked and what to change next time?" className="input-field" />
                  <button type="button" onClick={handleReflect} className="btn-secondary shrink-0">Save reflection</button>
                </div>
              )}

              {openSource && (
                <div className="card border-teal-accent/40 bg-teal-soft/40 p-4 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-slate-900">{openSource.code}: {openSource.title}</h4>
                    <button type="button" onClick={() => setOpenSource(null)} className="text-xs text-slate-500 underline">Close</button>
                  </div>
                  <p className="text-[11px] text-slate-500">{openSource.page_ref} · Status: {openSource.status}</p>
                  <p className="text-xs text-slate-800 leading-relaxed">{openSource.passage}</p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
