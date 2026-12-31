import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { validateBlueprint, type BlueprintCellSpec } from '@ai/domain';
import { CheckCircle2, AlertTriangle, FileText } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';

function defaultStartLocal(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AssessmentBuilderPage() {
  const qc = useQueryClient();
  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: () => apiFetch<{ classes: any[] }>('/api/v1/classes') });
  const bpQuery = useQuery({ queryKey: ['blueprints'], queryFn: () => apiFetch<{ blueprints: any[] }>('/api/v1/blueprints') });
  const itemsQuery = useQuery({ queryKey: ['bank-items'], queryFn: () => apiFetch<{ items: any[] }>('/api/v1/items?status=approved&page_size=100') });
  const asmtQuery = useQuery({ queryKey: ['assessments'], queryFn: () => apiFetch<{ assessments: any[] }>('/api/v1/assessments') });

  const [title, setTitle] = useState('Unit test: Electricity');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [kind, setKind] = useState<'diagnostic' | 'unit_test' | 'retest'>('unit_test');
  const [opensLocal, setOpensLocal] = useState(defaultStartLocal);
  const [durationMin, setDurationMin] = useState(40);
  const [overrideReason, setOverrideReason] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filterDiff, setFilterDiff] = useState('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [publishedInfo, setPublishedInfo] = useState<any | null>(null);

  const classes = classesQuery.data?.classes ?? [];
  const effectiveClassId = selectedClassId || classes[0]?.id || '';
  const effectiveClassName = classes.find((c) => c.id === effectiveClassId)?.name ?? 'selected class';

  const activeBp = bpQuery.data?.blueprints?.[0];
  const cells: BlueprintCellSpec[] = activeBp?.cells ?? [];
  const allItems = itemsQuery.data?.items ?? [];
  const chosenItems = allItems.filter((it) => selectedIds.includes(it.id));

  const validation = validateBlueprint(
    cells,
    chosenItems.map((it) => ({
      competencyCode: it.competency_code,
      difficulty: it.difficulty,
      marks: Number(it.max_marks)
    }))
  );

  const handleAutoFill = () => {
    const picked = new Set<string>();
    for (const c of cells) {
      for (const diff of ['easy', 'medium', 'hard'] as const) {
        let needed = c[diff];
        for (const it of allItems) {
          if (needed <= 0) break;
          if (it.competency_code === c.competencyCode && it.difficulty === diff && !picked.has(it.id) && Number(it.max_marks) <= needed) {
            picked.add(it.id);
            needed -= Number(it.max_marks);
          }
        }
      }
    }
    setSelectedIds(Array.from(picked));
  };

  const handleCreateAndPublish = async () => {
    setMsg(null);
    if (!effectiveClassId || selectedIds.length === 0) {
      setMsg({ type: 'err', text: 'Select a class and at least one item first.' });
      return;
    }
    const opensDate = new Date(opensLocal);
    if (Number.isNaN(opensDate.getTime())) {
      setMsg({ type: 'err', text: 'Choose a valid start date and time.' });
      return;
    }
    const safeDuration = Math.min(180, Math.max(5, Number(durationMin) || 40));
    const opensAt = opensDate.toISOString();
    try {
      const draft = await apiFetch<any>('/api/v1/assessments', {
        method: 'POST',
        body: JSON.stringify({
          class_id: effectiveClassId,
          blueprint_id: kind === 'unit_test' ? activeBp?.id : undefined,
          title,
          kind,
          opens_at: opensAt,
          duration_min: safeDuration,
          item_ids: selectedIds
        })
      });
      const pub = await apiFetch<any>(`/api/v1/assessments/${draft.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          class_id: effectiveClassId,
          opens_at: opensAt,
          duration_min: safeDuration,
          ...(overrideReason.trim().length >= 10 ? { override_reason: overrideReason.trim() } : {})
        })
      });
      setPublishedInfo({ ...pub, class_name: effectiveClassName });
      setMsg({ type: 'ok', text: `Published to ${effectiveClassName} (${pub.learners} learners, ${pub.total_marks} marks).` });
      qc.invalidateQueries({ queryKey: ['assessments'] });
    } catch (err) {
      if (err instanceof ApiError) {
        const detail = err.fields?.map((f) => f.problem).join(' · ');
        setMsg({ type: 'err', text: detail ? `${err.message} — ${detail}` : err.message });
      } else {
        setMsg({ type: 'err', text: 'Could not publish assessment.' });
      }
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Assessment Builder (ExamIQ)</h1>
          <p className="text-xs text-slate-600">Blueprint coverage is validated before publishing.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={handleAutoFill} className="btn-secondary text-xs">Fill empty cells</button>
          <button type="button" onClick={handleCreateAndPublish} className="btn-primary text-xs">Publish paper</button>
        </div>
      </div>

      {msg && (
        <div role={msg.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm flex items-start gap-2 ${msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
          {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> : <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {publishedInfo && (
        <div className="card p-4 bg-emerald-50 border-emerald-200 text-xs text-emerald-900">
          Published assessment <strong>{publishedInfo.assessment_id}</strong> — live start count: 0 of {publishedInfo.learners} learners.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Blueprint Left */}
        <section className="lg:col-span-5 card p-5 space-y-4">
          <div>
            <label htmlFor="asmt-title" className="block text-xs font-medium text-slate-700">Paper title</label>
            <input id="asmt-title" value={title} onChange={(e) => setTitle(e.target.value)} className="input-field mt-1" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="asmt-class" className="block text-xs font-medium text-slate-700">Class</label>
              <select id="asmt-class" value={effectiveClassId} onChange={(e) => setSelectedClassId(e.target.value)} className="input-field mt-1 text-xs">
                {classes.map((c: any) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="asmt-kind" className="block text-xs font-medium text-slate-700">Paper kind</label>
              <select id="asmt-kind" value={kind} onChange={(e) => setKind(e.target.value as 'diagnostic' | 'unit_test' | 'retest')} className="input-field mt-1 text-xs">
                <option value="unit_test">Unit test (blueprint)</option>
                <option value="diagnostic">Diagnostic</option>
                <option value="retest">Re-test</option>
              </select>
            </div>
            <div>
              <label htmlFor="asmt-opens" className="block text-xs font-medium text-slate-700">Opens at</label>
              <input id="asmt-opens" type="datetime-local" value={opensLocal} onChange={(e) => setOpensLocal(e.target.value)} className="input-field mt-1 text-xs" />
            </div>
            <div>
              <label htmlFor="asmt-duration" className="block text-xs font-medium text-slate-700">Duration (min)</label>
              <input id="asmt-duration" type="number" min={5} max={180} value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} className="input-field mt-1 text-xs font-mono" />
            </div>
          </div>
          {kind === 'unit_test' && !validation.valid && (
            <div>
              <label htmlFor="asmt-override" className="block text-xs font-medium text-amber-800">Optional blueprint override reason (min 10 chars)</label>
              <input id="asmt-override" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Explain why deviating from the blueprint" className="input-field mt-1 text-xs" />
            </div>
          )}
          <div>
            <h2 className="text-sm font-bold text-slate-900 mb-2">Coverage: {validation.totalChosen} of {validation.totalNeeded} marks</h2>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 text-left">Competency</th>
                    <th className="px-2 py-2 text-center">Easy</th>
                    <th className="px-2 py-2 text-center">Medium</th>
                    <th className="px-2 py-2 text-center">Hard</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {cells.map((c) => (
                    <tr key={c.competencyCode}>
                      <td className="px-3 py-2 font-sans font-medium text-slate-800">{c.competencyCode.replace('PHY10-', '')}</td>
                      {(['easy', 'medium', 'hard'] as const).map((diff) => {
                        const cell = validation.cells.find((x) => x.competencyCode === c.competencyCode && x.difficulty === diff);
                        const ok = cell && cell.chosen === cell.needed;
                        return (
                          <td key={diff} className={`px-2 py-2 text-center ${ok ? 'text-emerald-700 bg-emerald-50/50' : 'text-red-700 bg-red-50/50 font-bold'}`}>
                            {cell?.chosen ?? 0}/{cell?.needed ?? 0}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {validation.deficits.length > 0 && (
              <p className="mt-2 text-xs text-red-700">{validation.deficits[0]!.problem}</p>
            )}
          </div>
        </section>

        {/* Item Picker Right */}
        <section className="lg:col-span-7 card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Reviewed Question Bank ({allItems.length})</h2>
            <select aria-label="Filter difficulty" value={filterDiff} onChange={(e) => setFilterDiff(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-xs">
              <option value="">All difficulties</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {allItems.filter((it) => !filterDiff || it.difficulty === filterDiff).map((it: any) => {
              const checked = selectedIds.includes(it.id);
              return (
                <label key={it.id} className={`flex items-start gap-3 px-3 py-2.5 text-xs cursor-pointer hover:bg-slate-50 ${checked ? 'bg-teal-soft/40' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => setSelectedIds((prev) => checked ? prev.filter((x) => x !== it.id) : [...prev, it.id])}
                    className="mt-0.5"
                  />
                  <div className="flex-1">
                    <div className="font-medium text-slate-900">{it.display_id}: {it.stem}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                      {it.competency_code.replace('PHY10-', '')} · {it.difficulty} · {it.max_marks} mark(s) · {it.kind}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </section>
      </div>

      {/* Existing Assessments List */}
      <section className="card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Existing Class Assessments</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-3">Assessment</th>
                <th className="py-2 pr-3">Class</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Started</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(asmtQuery.data?.assessments ?? []).map((a: any) => (
                <tr key={a.id}>
                  <td className="py-2.5 pr-3 font-medium text-slate-900"><FileText className="h-3.5 w-3.5 inline mr-1.5 text-slate-400" />{a.title}</td>
                  <td className="py-2.5 pr-3">{a.class_name}</td>
                  <td className="py-2.5 pr-3">{a.status}</td>
                  <td className="py-2.5 pr-3 font-mono">{a.started_count ?? 0}</td>
                  <td className="py-2.5 text-right space-x-2">
                    <Link to={`/assessments/${a.id}/mark`} className="text-teal-accent font-medium hover:underline">Mark queue</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
