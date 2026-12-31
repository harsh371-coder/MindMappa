import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, FileBarChart, Sparkles, Users, X, BookOpen, RefreshCw } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';
import { StatusBadge } from '../components/StatusBadge';
import type { MeResponse } from '../components/Layout';

export function ClassWorkspacePage({ me, lang }: { me: MeResponse; lang: Lang }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const classesQuery = useQuery({
    queryKey: ['classes'],
    queryFn: () => apiFetch<{ classes: any[] }>('/api/v1/classes')
  });

  const activeClassId = id ?? classesQuery.data?.classes?.[0]?.id;
  const isTeacher = me.user.roles.includes('teacher');

  const [selectedIdea, setSelectedIdea] = useState<any | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ enrolmentId: string; competencyId: string; name: string; code: string } | null>(null);
  const [groupFilter, setGroupFilter] = useState<'all' | 'needs_help' | 'can_do'>('all');
  const [dueDate, setDueDate] = useState('2026-12-09');
  const [overrideStatus, setOverrideStatus] = useState('nearly_there');
  const [overrideReason, setOverrideReason] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [simulateGridError, setSimulateGridError] = useState(false);

  const ideasQuery = useQuery({
    queryKey: ['class-ideas', activeClassId],
    enabled: Boolean(activeClassId),
    queryFn: () => apiFetch<any>(`/api/v1/classes/${activeClassId}/ideas?unit=electricity`)
  });

  const gridQuery = useQuery({
    queryKey: ['class-grid', activeClassId, simulateGridError],
    enabled: Boolean(activeClassId) && isTeacher,
    retry: 0,
    queryFn: () => apiFetch<any>(`/api/v1/classes/${activeClassId}/mastery-grid?unit=electricity${simulateGridError ? '&simulate_error=1' : ''}`)
  });

  const evidenceQuery = useQuery({
    queryKey: ['cell-evidence', selectedCell?.enrolmentId, selectedCell?.competencyId],
    enabled: Boolean(selectedCell),
    queryFn: () => apiFetch<any>(`/api/v1/mastery/${selectedCell!.enrolmentId}/${selectedCell!.competencyId}/evidence`)
  });

  const assignmentsQuery = useQuery({
    queryKey: ['assignments', activeClassId],
    enabled: Boolean(activeClassId) && isTeacher,
    queryFn: () => apiFetch<{ assignments: any[] }>('/api/v1/assignments')
  });

  const handleIdeaDecision = async (idea: any, decision: 'confirm' | 'reject' | 'defer') => {
    setBanner(null);
    try {
      const enrolIds = idea.learners.map((l: any) => l.enrolment_id);
      const res = await apiFetch(`/api/v1/ideas/${idea.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, enrolment_ids: enrolIds })
      });
      setBanner({ type: 'success', text: `Marked "${idea.title}" as ${res.status} for ${res.updated_count} learner(s).` });
      qc.invalidateQueries({ queryKey: ['class-ideas', activeClassId] });
      setSelectedIdea(null);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof ApiError ? err.message : 'Failed to update decision.' });
    }
  };

  const handleAssignActivity = async (idea: any) => {
    setBanner(null);
    const enrolIds = idea.learners.map((l: any) => l.enrolment_id);
    if (!enrolIds.length) {
      setBanner({ type: 'error', text: 'No learners currently flagged for this idea.' });
      return;
    }
    try {
      const res = await apiFetch('/api/v1/assignments', {
        method: 'POST',
        idempotencyKey: `assign-${idea.id}-${dueDate}-${enrolIds.length}`,
        body: JSON.stringify({
          class_id: activeClassId,
          title: idea.activity,
          activity_type: idea.activity_kind === 'lab' ? 'lab' : 'practice',
          ref_id: idea.activity_ref,
          misconception_id: idea.id,
          target_enrolment_ids: enrolIds,
          due_at: `${dueDate}T17:00:00+05:30`,
          instructions: `Complete ${idea.activity} before the next check-in.`
        })
      });
      setBanner({ type: 'success', text: `${res.title} assigned to ${res.learner_count} learners, due ${dueDate}.` });
      qc.invalidateQueries({ queryKey: ['assignments', activeClassId] });
      setSelectedIdea(null);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof ApiError ? err.message : 'Could not assign activity.' });
    }
  };

  const handleOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCell) return;
    setBanner(null);
    try {
      const res = await apiFetch(`/api/v1/mastery/${selectedCell.enrolmentId}/${selectedCell.competencyId}/override`, {
        method: 'POST',
        body: JSON.stringify({ status: overrideStatus, reason: overrideReason })
      });
      setBanner({ type: 'success', text: `Override saved for ${selectedCell.name} (${res.competency}): ${res.override.status}.` });
      setOverrideReason('');
      qc.invalidateQueries({ queryKey: ['class-grid', activeClassId] });
      qc.invalidateQueries({ queryKey: ['cell-evidence', selectedCell.enrolmentId, selectedCell.competencyId] });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof ApiError ? err.message : 'Override failed.' });
    }
  };

  if (classesQuery.isLoading) {
    return <div className="py-12 text-center text-sm text-slate-600">Loading classes…</div>;
  }

  const classes = classesQuery.data?.classes ?? [];
  if (!activeClassId) {
    return <div className="card p-8 text-center text-sm text-slate-600">No classes assigned to your account.</div>;
  }

  const ideasData = ideasQuery.data;
  const gridRows = (gridQuery.data?.rows ?? []).filter((r: any) => {
    if (groupFilter === 'all') return true;
    if (groupFilter === 'can_do') return r.cells.some((c: any) => c.effective_status === 'mastered');
    return r.cells.some((c: any) => c.effective_status === 'developing' || c.effective_status === 'not_started');
  });

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="sr-only" htmlFor="class-picker">Select class</label>
          <select
            id="class-picker"
            value={activeClassId}
            onChange={(e) => navigate(`/classes/${e.target.value}`)}
            className="input-field w-auto font-semibold"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>{c.name}, {c.learner_count} learners</option>
            ))}
          </select>
          <span className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
            Unit: <strong>Electricity</strong>
          </span>
          {ideasData?.coordinator_aggregate_only && (
            <span className="rounded-full bg-teal-soft px-3 py-1 text-xs font-medium text-teal-accent">
              Coordinator view: counts only (names hidden)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isTeacher && (
            <>
              <Link to="/planner" className="btn-secondary">
                <Sparkles className="h-4 w-4 text-teal-accent" aria-hidden="true" />
                {t(lang, 'planLesson')}
              </Link>
              <Link to={`/classes/${activeClassId}/report`} className="btn-secondary">
                <FileBarChart className="h-4 w-4 text-teal-accent" aria-hidden="true" />
                Report
              </Link>
            </>
          )}
          {!isTeacher && (
            <Link to={`/classes/${activeClassId}/report`} className="btn-secondary">
              <FileBarChart className="h-4 w-4" aria-hidden="true" />
              Aggregate Report
            </Link>
          )}
        </div>
      </div>

      {banner && (
        <div
          role={banner.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm ${
            banner.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span className="flex items-center gap-2">
            {banner.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
            {banner.text}
          </span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss notice">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Split: Ideas Left + Competencies Grid Right (matches PRD Figure 4) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Ideas to Address */}
        <section className="lg:col-span-5 space-y-3" aria-labelledby="ideas-heading">
          <div className="flex items-center justify-between">
            <h1 id="ideas-heading" className="text-lg font-bold text-slate-900">{t(lang, 'ideasTitle')}</h1>
            <span className="text-xs text-slate-500">Ranked by evidence, not student scores</span>
          </div>

          {ideasQuery.isLoading ? (
            <div className="card p-6 text-sm text-slate-500">Loading ideas first…</div>
          ) : ideasQuery.isError ? (
            <div className="card p-6 text-sm text-red-700">
              Could not load class ideas.{' '}
              <button type="button" onClick={() => ideasQuery.refetch()} className="underline font-medium">Retry</button>
            </div>
          ) : !ideasData?.has_evidence ? (
            <div className="card p-6 text-center space-y-3">
              <p className="text-sm font-medium text-slate-800">{t(lang, 'noEvidenceYet')}</p>
              <Link to="/assessments/new" className="btn-primary">Start diagnostic</Link>
            </div>
          ) : (
            <div className="space-y-3">
              {ideasData.ideas.map((idea: any) => (
                <article key={idea.id} className="card p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-900 leading-snug">{idea.title}</h2>
                    <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                      {idea.active_count} learner{idea.active_count === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Evidence items: <strong>{idea.evidence_items.length ? idea.evidence_items.join(', ') : 'Awaiting checks'}</strong>
                    {idea.resolved > 0 && (
                      <span className="ml-2 text-emerald-700 font-medium">· {idea.resolved} resolved</span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500">
                    Suggested activity: <span className="font-medium text-slate-700">{idea.activity}</span>
                  </p>
                  {isTeacher && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button type="button" onClick={() => setSelectedIdea(idea)} className="btn-secondary text-xs py-1.5 min-h-[34px]">
                        {t(lang, 'seeEvidence')}
                      </button>
                      <button type="button" onClick={() => handleAssignActivity(idea)} className="btn-primary text-xs py-1.5 min-h-[34px]">
                        {t(lang, 'assignActivity')}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          {/* To Do card */}
          {isTeacher && ideasData?.tasks && (
            <div className="card p-4 space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">{t(lang, 'todoTitle')}</h2>
              <ul className="text-xs text-slate-700 space-y-1.5">
                <li>
                  <Link to="/notebooks" className="text-teal-accent hover:underline font-medium inline-flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    {ideasData.tasks.notebooks_to_review} notebook(s) to review
                  </Link>
                </li>
                <li>
                  <Link to="/planner" className="text-teal-accent hover:underline font-medium inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {ideasData.tasks.draft_lesson_plans} draft lesson plan(s)
                  </Link>
                </li>
                <li>
                  <Link to="/assessments/new" className="text-teal-accent hover:underline font-medium inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    Build unit test or review marking queue
                  </Link>
                </li>
              </ul>
              {(assignmentsQuery.data?.assignments ?? []).filter((a: any) => a.class_id === activeClassId).length > 0 && (
                <div className="pt-2 mt-2 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Assigned activities</div>
                  {(assignmentsQuery.data?.assignments ?? [])
                    .filter((a: any) => a.class_id === activeClassId)
                    .map((a: any) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-800 truncate">{a.title}</span>
                        <span className="font-mono text-[11px] text-slate-600 shrink-0">
                          {a.completed_count ?? 0}/{a.target_count ?? 0} done
                          {(a.in_progress_count ?? 0) > 0 ? ` · ${a.in_progress_count} active` : ''}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Learner × Competency Grid */}
        {isTeacher && (
          <section className="lg:col-span-7 space-y-3" aria-labelledby="grid-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="grid-heading" className="text-lg font-bold text-slate-900">{t(lang, 'competenciesTitle')}</h2>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter learners"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value as any)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All learners ({gridQuery.data?.rows?.length ?? 0})</option>
                  <option value="needs_help">Needs support</option>
                  <option value="can_do">At least one Can do</option>
                </select>
                <button
                  type="button"
                  onClick={() => setSimulateGridError((v) => !v)}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] text-slate-500 hover:bg-slate-50"
                  title="Test resilient error state where ideas stay usable"
                >
                  {simulateGridError ? 'Restore grid' : 'Simulate error'}
                </button>
              </div>
            </div>

            {gridQuery.isLoading ? (
              <div className="card p-6 text-sm text-slate-500">Loading learner grid…</div>
            ) : gridQuery.isError ? (
              <div role="alert" className="card border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 space-y-2">
                <p className="font-semibold">Mastery grid not available.</p>
                <p className="text-xs">The ideas list on the left still works normally so you can keep teaching.</p>
                <button
                  type="button"
                  onClick={() => { setSimulateGridError(false); gridQuery.refetch(); }}
                  className="btn-secondary text-xs min-h-[34px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Retry grid
                </button>
              </div>
            ) : (
              <div className="card overflow-hidden">
                <div className="overflow-x-auto max-h-[540px]">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="sticky left-0 z-20 bg-slate-50 px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">Learner</th>
                        {(gridQuery.data?.competencies ?? []).map((c: any) => (
                          <th key={c.id} className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                            <div>{c.code.replace('PHY10-', '')}</div>
                            <div className="font-normal text-[10px] text-slate-500">{c.title}</div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {gridRows.map((row: any) => (
                        <tr key={row.enrolment_id} className="hover:bg-slate-50/70">
                          <td className="sticky left-0 bg-white px-3 py-2 font-medium text-slate-900 whitespace-nowrap border-r border-slate-100">
                            <span className="text-slate-400 mr-1.5 font-mono text-[10px]">{String(row.roll_number).padStart(2, '0')}</span>
                            {row.name}
                          </td>
                          {row.cells.map((cell: any) => (
                            <td key={cell.competency_id} className="px-2 py-2">
                              <button
                                type="button"
                                onClick={() => setSelectedCell({
                                  enrolmentId: row.enrolment_id,
                                  competencyId: cell.competency_id,
                                  name: row.name,
                                  code: cell.competency_code
                                })}
                                className="text-left rounded focus:outline-none focus:ring-2 focus:ring-teal-accent"
                                title={`Strength of evidence: ${cell.p_display} (${cell.evidence_count} items, ${cell.evidence_kinds} kinds)`}
                              >
                                <StatusBadge status={cell.effective_status} label={cell.label} />
                                {cell.override_status && (
                                  <span className="block text-[10px] text-teal-accent font-medium mt-0.5">Override</span>
                                )}
                              </button>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Evidence Drawer for Idea */}
      {selectedIdea && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" aria-labelledby="idea-drawer-title">
          <div className="w-full max-w-md bg-white h-full overflow-y-auto p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-amber-800">{selectedIdea.code}</p>
                <h2 id="idea-drawer-title" className="text-lg font-bold text-slate-900">{selectedIdea.title}</h2>
              </div>
              <button type="button" onClick={() => setSelectedIdea(null)} aria-label="Close drawer" className="rounded p-1 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label htmlFor="due-date" className="block text-xs font-medium text-slate-700">Due date for activity assignment</label>
              <input id="due-date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="input-field" />
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => handleIdeaDecision(selectedIdea, 'confirm')} className="btn-secondary text-xs">Confirm</button>
              <button type="button" onClick={() => handleIdeaDecision(selectedIdea, 'reject')} className="btn-secondary text-xs">Not this</button>
              <button type="button" onClick={() => handleIdeaDecision(selectedIdea, 'defer')} className="btn-secondary text-xs">Leave</button>
              <button type="button" onClick={() => handleAssignActivity(selectedIdea)} className="btn-primary text-xs">
                Assign {selectedIdea.activity}
              </button>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Learners showing evidence ({selectedIdea.learners.length})
              </h3>
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {selectedIdea.learners.map((l: any) => (
                  <li key={l.enrolment_id} className="px-3 py-2.5 text-xs flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">{l.name}</div>
                      <div className="text-slate-500">
                        {l.shown} of {l.chances} chances · {l.evidence_items.join(', ')}
                      </div>
                    </div>
                    <StatusBadge status={l.status} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Evidence & Override Drawer for Grid Cell */}
      {selectedCell && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" aria-labelledby="cell-drawer-title">
          <div className="w-full max-w-md bg-white h-full overflow-y-auto p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-teal-accent">{selectedCell.code}</p>
                <h2 id="cell-drawer-title" className="text-lg font-bold text-slate-900">{selectedCell.name}</h2>
              </div>
              <button type="button" onClick={() => setSelectedCell(null)} aria-label="Close drawer" className="rounded p-1 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            {evidenceQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading evidence trail…</p>
            ) : evidenceQuery.data ? (
              <>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 text-xs space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Strength of evidence (BKT P):</span>
                    <span className="font-mono font-bold text-slate-900">
                      {Number(evidenceQuery.data.state?.p_known ?? 0.3).toFixed(3)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Calculated status:</span>
                    <StatusBadge status={evidenceQuery.data.state?.status ?? 'not_started'} />
                  </div>
                  {evidenceQuery.data.state?.override_status && (
                    <div className="border-t border-slate-200 pt-2 mt-2">
                      <div className="font-semibold text-teal-accent">Teacher override: {evidenceQuery.data.state.override_status}</div>
                      <p className="text-slate-600 mt-0.5">{evidenceQuery.data.state.override_reason}</p>
                    </div>
                  )}
                  <div className="border-t border-slate-200 pt-2 mt-2 text-[11px] text-slate-500">
                    P2 comparison on same events — BKT: <strong>{evidenceQuery.data.p2_comparison.bkt_strength_of_evidence}</strong> vs Weighted Avg: <strong>{evidenceQuery.data.p2_comparison.weighted_average_decay_0_7}</strong>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Event History</h3>
                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                    {evidenceQuery.data.events.length === 0 ? (
                      <li className="px-3 py-3 text-slate-500">No events recorded yet.</li>
                    ) : evidenceQuery.data.events.map((ev: any) => (
                      <li key={ev.source_event_id} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <div className="font-medium text-slate-800">{ev.source_kind} · {ev.is_binary ? (ev.is_correct ? 'Correct' : 'Incorrect') : 'Reviewed'}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{new Date(ev.occurred_at).toLocaleDateString()}</div>
                        </div>
                        <span className="font-mono text-slate-700">{ev.p_before_display} → <strong>{ev.p_after_display}</strong></span>
                      </li>
                    ))}
                  </ul>
                </div>

                <form onSubmit={handleOverride} className="border-t border-slate-200 pt-4 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">Override mastery (keeps calculated value visible)</h3>
                  <div>
                    <label htmlFor="ovr-status" className="block text-xs font-medium text-slate-700">Teacher status</label>
                    <select id="ovr-status" value={overrideStatus} onChange={(e) => setOverrideStatus(e.target.value)} className="input-field mt-1">
                      <option value="not_started">Little evidence</option>
                      <option value="developing">Developing</option>
                      <option value="nearly_there">Almost</option>
                      <option value="mastered">Can do</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ovr-reason" className="block text-xs font-medium text-slate-700">Reason (at least 10 characters)</label>
                    <textarea
                      id="ovr-reason"
                      required
                      minLength={10}
                      rows={3}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="e.g. Absent during test due to illness. Correctly explained series current in oral check."
                      className="input-field mt-1"
                    />
                  </div>
                  <button type="submit" className="btn-primary w-full">Save override</button>
                </form>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
