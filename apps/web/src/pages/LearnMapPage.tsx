import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, FlaskConical, FileCheck, Award, Compass } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { StatusBadge } from '../components/StatusBadge';

export function LearnMapPage() {
  const navigate = useNavigate();
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openErr, setOpenErr] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['learn-me'],
    queryFn: () => apiFetch<any>('/api/v1/learn/me')
  });

  const handleOpenAssignment = async (assignmentId: string) => {
    setOpeningId(assignmentId);
    setOpenErr(null);
    try {
      const res = await apiFetch<{ redirect_url: string }>(`/api/v1/assignments/${assignmentId}/open`, {
        method: 'POST',
        body: '{}'
      });
      navigate(res.redirect_url);
    } catch (err) {
      setOpenErr(err instanceof ApiError ? err.message : 'Could not open assigned activity.');
    } finally {
      setOpeningId(null);
    }
  };

  if (q.isLoading) return <div className="py-12 text-center text-sm text-slate-600">Loading your learning map…</div>;
  if (q.isError) return <div className="card p-6 text-sm text-red-700">Could not load your learning map.</div>;

  const data = q.data;
  const comps = data.competencies ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">My Learning Map</h1>
          <p className="text-xs text-slate-600">Class {data.enrolment?.class_name} · Roll {data.enrolment?.roll_number} · Electricity Unit</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/practice" className="btn-primary text-xs">Start practice <ArrowRight className="h-3.5 w-3.5" /></Link>
          <Link to="/labs" className="btn-secondary text-xs"><FlaskConical className="h-3.5 w-3.5 text-teal-accent" /> Open LabVerse</Link>
        </div>
      </div>

      {/* Prerequisite Competency Map */}
      <section className="card p-5 space-y-4" aria-labelledby="map-heading">
        <h2 id="map-heading" className="text-sm font-bold text-slate-900">Your prerequisite journey</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {comps.map((c: any, idx: number) => (
            <article key={c.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-500">Step {idx + 1} · {c.code.replace('PHY10-', '')}</span>
                <StatusBadge status={c.status} label={c.label} />
              </div>
              <h3 className="text-sm font-semibold text-slate-900">{c.title}</h3>
              <p className="text-xs text-slate-600 leading-relaxed">{c.description}</p>
              <div className="text-[11px] text-slate-500 pt-1">
                {c.evidence_count} check(s) across {c.evidence_kinds} activity type(s)
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Assignments & Tests */}
        <section className="card p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><FileCheck className="h-4 w-4 text-teal-accent" /> Tests & Assignments</h2>
          {openErr && <p role="alert" className="text-xs text-red-700">{openErr}</p>}
          <ul className="divide-y divide-slate-100 text-xs">
            {(data.assignments ?? []).map((a: any) => (
              <li key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{a.title}</div>
                  <div className="text-slate-500">Due {new Date(a.due_at).toLocaleDateString()} · {a.progress_status ?? 'assigned'}</div>
                </div>
                <button
                  type="button"
                  disabled={openingId === a.id}
                  onClick={() => handleOpenAssignment(a.id)}
                  className="text-teal-accent font-medium hover:underline disabled:opacity-60"
                >
                  {openingId === a.id ? 'Opening…' : a.progress_status === 'completed' ? 'Review' : a.progress_status === 'in_progress' ? 'Resume' : 'Open'}
                </button>
              </li>
            ))}
            {(data.assessments ?? []).map((a: any) => (
              <li key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{a.title}</div>
                  <div className="text-slate-500">{a.duration_min} min · {a.attempt_status ?? 'Ready'}</div>
                </div>
                {a.attempt_status === 'released' ? (
                  <Link to={`/assessments/${a.id}/results`} className="text-teal-accent font-medium hover:underline">View feedback</Link>
                ) : (
                  <Link to={`/assessments/${a.id}/attempt`} className="text-cta font-semibold hover:underline">
                    {a.attempt_status === 'in_progress' ? 'Resume' : 'Start'}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        {/* Labs & Skill Portfolio */}
        <section className="card p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><Award className="h-4 w-4 text-teal-accent" /> Labs & Skills Portfolio</h2>
          <ul className="divide-y divide-slate-100 text-xs">
            {(data.labs ?? []).map((l: any) => (
              <li key={l.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{l.title}</div>
                  <div className="text-slate-500">{l.teacher_comment ?? `Result: ${l.result_value ?? 'In progress'} ${l.result_unit ?? ''}`}</div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={l.review_status} />
                  <Link to={`/labs/${l.id}`} className="text-teal-accent font-medium hover:underline">Open</Link>
                </div>
              </li>
            ))}
            {(data.skills ?? []).map((s: any) => (
              <li key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{s.title}</div>
                  <div className="text-slate-500">{s.assessor_name_snapshot ? `Assessed by ${s.assessor_name_snapshot}` : 'Awaiting trainer review'}</div>
                </div>
                <StatusBadge status={s.status} />
              </li>
            ))}
          </ul>
          <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-3 text-xs">
            <Link to="/skills/submit" className="text-teal-accent font-medium hover:underline inline-flex items-center gap-1"><Award className="h-3.5 w-3.5" /> Upload skill evidence</Link>
            <Link to="/explore" className="text-teal-accent font-medium hover:underline inline-flex items-center gap-1"><Compass className="h-3.5 w-3.5" /> Explore career paths</Link>
          </div>
        </section>
      </div>
    </div>
  );
}
