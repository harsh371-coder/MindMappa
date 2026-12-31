import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Compass, HeartHandshake, Lock, CheckCircle2 } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';

// AC-S12: Learner Explore Careers (never calls coverage "suitability"!)
export function ExploreCareersPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['career-paths'], queryFn: () => apiFetch<any>('/api/v1/career-paths') });
  const [hidden, setHidden] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const toggleHide = async (skillKey: string) => {
    const next = hidden.includes(skillKey) ? hidden.filter((x) => x !== skillKey) : [...hidden, skillKey];
    setHidden(next);
    await apiFetch('/api/v1/guidance/plan', { method: 'PUT', body: JSON.stringify({ hidden_skills: next }) });
    qc.invalidateQueries({ queryKey: ['career-paths'] });
  };

  const handleRequestMeeting = async () => {
    await apiFetch('/api/v1/guidance/consents', {
      method: 'POST',
      body: JSON.stringify({ scope: ['skills', 'interests'], given_by: 'both', action: 'grant' })
    });
    await apiFetch('/api/v1/guidance/plan', { method: 'PUT', body: JSON.stringify({ request_meeting: true }) });
    setMsg('Meeting requested and sharing consent recorded (revocable anytime).');
  };

  const handleWithdraw = async () => {
    await apiFetch('/api/v1/guidance/consents', {
      method: 'POST',
      body: JSON.stringify({ scope: ['skills'], given_by: 'learner', action: 'withdraw' })
    });
    setMsg('Consent withdrawn immediately. The counsellor can no longer view your profile.');
  };

  if (q.isLoading) return <div className="py-12 text-center text-sm text-slate-600">Loading reviewed paths…</div>;
  const data = q.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2"><Compass className="h-5 w-5 text-teal-accent" /> Explore Career Paths</h1>
          <p className="text-xs text-slate-600">Skills-only comparison (never uses gender, income, caste, or classmates' marks). Missing evidence means "not shown yet".</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={handleRequestMeeting} className="btn-primary text-xs">Request counsellor meeting</button>
          <button type="button" onClick={handleWithdraw} className="btn-secondary text-xs">Withdraw consent</button>
        </div>
      </div>

      {msg && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900 flex items-center gap-2"><CheckCircle2 className="h-4 w-4" />{msg}</div>}

      <div className="card p-4 text-xs flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-700">Control shared skills:</span>
        {['basic_elec', 'wiring', 'diagrams'].map((k) => (
          <button key={k} type="button" onClick={() => toggleHide(k)} className={`rounded-full border px-3 py-1 ${hidden.includes(k) ? 'bg-slate-100 text-slate-400 line-through' : 'bg-teal-soft text-teal-accent border-teal-accent/30'}`}>
            {k.replace('_', ' ')} {hidden.includes(k) ? '(hidden)' : '(shared)'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {(data?.paths ?? []).map((p: any) => (
          <article key={p.code} className="card p-5 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">{p.field}</span>
                <span className="font-mono font-bold text-teal-accent">{p.coveragePct}% skills shown</span>
              </div>
              <h2 className="text-base font-bold text-slate-900">{p.title}</h2>
              <p className="text-xs text-slate-600">{p.summary}</p>
              <p className="text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded p-2">{p.displayCopy}</p>
            </div>
            {p.official_link && (
              <a href={p.official_link} target="_blank" rel="noreferrer" className="text-[11px] text-teal-accent hover:underline">
                Official reference (checked {p.link_checked_at})
              </a>
            )}
          </article>
        ))}
      </div>

      <div className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-xs text-sky-900 flex items-start gap-2">
        <HeartHandshake className="h-4 w-4 shrink-0 mt-0.5" />
        <span>{data?.support_notice}</span>
      </div>
    </div>
  );
}

// Counsellor Sessions + Encrypted Private Notes (T-19 protected!)
export function CounsellorSessionsPage() {
  const q = useQuery({ queryKey: ['guidance-sessions'], queryFn: () => apiFetch<{ sessions: any[] }>('/api/v1/guidance/sessions') });
  const [selectedEnrol, setSelectedEnrol] = useState('');
  const [noteText, setNoteText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const sessions = q.data?.sessions ?? [];
  const activeEnrol = selectedEnrol || sessions[0]?.enrolment_id || '';
  const notesQ = useQuery({
    queryKey: ['counsellor-notes', activeEnrol],
    enabled: Boolean(activeEnrol),
    queryFn: () => apiFetch<{ notes: any[] }>(`/api/v1/guidance/notes/${activeEnrol}`)
  });

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEnrol || !noteText.trim()) return;
    try {
      await apiFetch(`/api/v1/guidance/notes/${activeEnrol}`, { method: 'POST', body: JSON.stringify({ body: noteText }) });
      setNoteText('');
      setMsg('Private encrypted note saved.');
      notesQ.refetch();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Consent required.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Counsellor Guidance Sessions</h1>
        <p className="text-xs text-slate-600">Only learners with active, unexpired consent appear here. Notes are AES-256-GCM encrypted and private to you.</p>
      </div>
      {msg && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-900">{msg}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <aside className="lg:col-span-4 card divide-y divide-slate-100">
          {sessions.length === 0 ? <p className="p-4 text-xs text-slate-500">No active consented sessions.</p> : sessions.map((s) => (
            <button key={s.enrolment_id} type="button" onClick={() => setSelectedEnrol(s.enrolment_id)} className={`w-full p-4 text-left text-xs hover:bg-slate-50 ${activeEnrol === s.enrolment_id ? 'bg-teal-soft/50' : ''}`}>
              <div className="font-bold text-slate-900">{s.learner_name} ({s.class_name})</div>
              <div className="text-slate-500 mt-0.5">Consent until {String(s.valid_until).slice(0, 10)} · Scope: {s.scope.join(', ')}</div>
            </button>
          ))}
        </aside>
        <section className="lg:col-span-8 card p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><Lock className="h-4 w-4 text-teal-accent" /> Private Counsellor Notes</h2>
          <form onSubmit={handleAddNote} className="flex gap-2">
            <input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Add private session note (encrypted at rest)…" className="input-field" />
            <button type="submit" className="btn-primary text-xs shrink-0">Save note</button>
          </form>
          <ul className="space-y-2 text-xs">
            {(notesQ.data?.notes ?? []).map((n: any) => (
              <li key={n.id} className="rounded border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-800">{n.body}</p>
                <p className="text-[10px] text-slate-400 mt-1">{new Date(n.created_at).toLocaleString()}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
