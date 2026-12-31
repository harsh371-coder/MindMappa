import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle, Upload, Link2 } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { StatusBadge } from '../components/StatusBadge';

// AC-S6: Trainer Skill Evidence Review
export function SkillReviewPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['skill-submissions'], queryFn: () => apiFetch<{ submissions: any[] }>('/api/v1/skill-submissions') });
  const [selectedId, setSelectedId] = useState('');
  const [levels, setLevels] = useState<Record<string, number>>({ safety: 4, diagram: 3, function: 4, neatness: 2 });
  const [feedback, setFeedback] = useState('');
  const [conflictOk, setConflictOk] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const list = q.data?.submissions ?? [];
  const active = list.find((s) => s.id === selectedId) ?? list[0];
  const criteria: any[] = active?.criteria ?? [];
  const totalPreview = criteria.reduce((s, c) => s + ((levels[c.criterionId] ?? 0) / 4) * c.weight, 0);
  const safetyFail = criteria.some((c) => c.minLevel && (levels[c.criterionId] ?? 0) < c.minLevel);

  const handleScore = async (action: 'score' | 'request_evidence') => {
    if (!active) return;
    setMsg(null);
    try {
      const res = await apiFetch<any>(`/api/v1/skill-submissions/${active.id}/score`, {
        method: 'POST',
        body: JSON.stringify({
          scores: criteria.map((c) => ({ criterion_id: c.criterionId, level: levels[c.criterionId] ?? 0 })),
          feedback: feedback.trim() || undefined,
          conflict_declared: conflictOk,
          action
        })
      });
      setMsg({
        type: 'ok',
        text: action === 'request_evidence'
          ? 'Requested clearer photo evidence.'
          : `Scored ${res.totalScore} — status: ${res.status}. ${res.failedMinimums?.join(' ') ?? ''}`
      });
      qc.invalidateQueries({ queryKey: ['skill-submissions'] });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Scoring failed.' });
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Skill Evidence Review (SkillProof)</h1>
        <p className="text-xs text-slate-600">Safety minimums cannot be balanced by other points. Institution-only record (not a national certificate).</p>
      </div>

      {msg && (
        <div role={msg.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm flex items-center gap-2 ${msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
          {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {msg.text}
        </div>
      )}

      {!active ? (
        <div className="card p-10 text-center text-sm text-slate-500">No evidence waiting for review.</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900">{active.skill_title}</h2>
              <StatusBadge status={active.status} />
            </div>
            <p className="text-xs text-slate-600"><strong>{active.learner_name}</strong> · Class {active.class_name} · {String(active.performed_on).slice(0, 10)}</p>
            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">{active.context_note}</p>
            <div className="space-y-2">
              {(active.files ?? []).map((f: any) => (
                <div key={f.id} className="rounded border border-slate-200 p-2.5 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 truncate">{f.original_name} ({Math.max(1, Math.round(f.size_bytes / 1024))} KB)</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={f.scan_status === 'clean' ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>{f.scan_status}</span>
                      {f.scan_status === 'clean' && (
                        <a href={`/api/v1/evidence-files/${f.id}`} target="_blank" rel="noopener noreferrer" className="text-teal-accent font-medium hover:underline">
                          Open
                        </a>
                      )}
                    </div>
                  </div>
                  {f.scan_status === 'clean' && String(f.mime_type ?? '').startsWith('image/') && (
                    <img
                      src={`/api/v1/evidence-files/${f.id}`}
                      alt={`Skill evidence: ${f.original_name}`}
                      className="max-h-48 w-auto rounded border border-slate-200 bg-slate-50 object-contain"
                    />
                  )}
                </div>
              ))}
            </div>
            {list.length > 1 && (
              <div className="pt-2 border-t border-slate-100 space-y-1">
                {list.map((s) => (
                  <button key={s.id} type="button" onClick={() => setSelectedId(s.id)} className={`w-full text-left text-xs px-2 py-1.5 rounded ${active.id === s.id ? 'bg-teal-soft text-teal-accent font-medium' : 'hover:bg-slate-50'}`}>
                    {s.learner_name} — {s.status}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 card p-5 space-y-4">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 text-left">Criterion</th>
                  <th className="py-2 text-center">Weight</th>
                  <th className="py-2 text-center">Level (0–4)</th>
                  <th className="py-2 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {criteria.map((c) => {
                  const lvl = levels[c.criterionId] ?? 0;
                  const pts = ((lvl / 4) * c.weight).toFixed(1);
                  return (
                    <tr key={c.criterionId}>
                      <td className="py-2.5 font-medium text-slate-900">
                        {c.label}
                        {c.minLevel && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">must be ≥ {c.minLevel}</span>}
                      </td>
                      <td className="py-2.5 text-center font-mono">{c.weight}%</td>
                      <td className="py-2.5 text-center">
                        <select
                          aria-label={`Level for ${c.label}`}
                          value={lvl}
                          onChange={(e) => setLevels({ ...levels, [c.criterionId]: Number(e.target.value) })}
                          className="rounded border border-slate-300 px-2 py-1 font-mono"
                        >
                          {[0, 1, 2, 3, 4].map((v) => <option key={v} value={v}>{v}</option>)}
                        </select>
                      </td>
                      <td className="py-2.5 text-right font-mono">{pts}</td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={3} className="py-2.5 px-2">Total (pass ≥ 70 and safety ≥ 3)</td>
                  <td className="py-2.5 text-right font-mono">
                    {totalPreview.toFixed(1)}{' '}
                    <span className={totalPreview >= 70 && !safetyFail ? 'text-emerald-700' : 'text-red-700'}>
                      ({totalPreview >= 70 && !safetyFail ? 'Pass' : 'Not yet'})
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>

            <div>
              <label htmlFor="sk-fb" className="block text-xs font-medium text-slate-700">Feedback (required if any level &lt; 3, 10–500 chars)</label>
              <textarea id="sk-fb" rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="e.g. Label both ends of each wire next time." className="input-field mt-1" />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={conflictOk} onChange={(e) => setConflictOk(e.target.checked)} />
              I confirm this is not my own evidence or that of a family member.
            </label>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => handleScore('request_evidence')} className="btn-secondary text-xs">Ask for a new photo</button>
              <button type="button" onClick={() => handleScore('score')} className="btn-primary text-xs">Submit score</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Learner skill upload + share link
export function SkillSubmitPage() {
  const skillsQuery = useQuery({ queryKey: ['skills'], queryFn: () => apiFetch<{ skills: any[] }>('/api/v1/skills') });
  const [contextNote, setContextNote] = useState('Workshop training board, supply isolated until trainer check');
  const [performedOn, setPerformedOn] = useState('2026-12-12');
  const [file, setFile] = useState<File | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const skill = skillsQuery.data?.skills?.[0];

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skill || !file) {
      setMsg({ type: 'err', text: 'Select a JPG, PNG, or PDF file (≤10 MB).' });
      return;
    }
    const fd = new FormData();
    fd.append('skill_id', skill.id);
    fd.append('context_note', contextNote);
    fd.append('performed_on', performedOn);
    fd.append('file', file);
    try {
      await apiFetch('/api/v1/skill-submissions', { method: 'POST', body: fd });
      setMsg({ type: 'ok', text: 'Evidence uploaded and scanned. Your trainer will review it.' });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Upload rejected.' });
    }
  };

  const handleShare = async () => {
    try {
      const res = await apiFetch<any>('/api/v1/share-links', { method: 'POST', body: JSON.stringify({ skill_ids: skill ? [skill.id] : [], days_valid: 30 }) });
      setShareUrl(`${window.location.origin}${res.share_url}`);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not create link.' });
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-xl font-bold text-slate-900">My Practical Skills (SkillProof)</h1>
      {msg && (
        <div role={msg.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm ${msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>{msg.text}</div>
      )}
      {skill && (
        <form onSubmit={handleUpload} className="card p-5 space-y-4">
          <h2 className="font-bold text-slate-900">{skill.title}</h2>
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5">
            Privacy reminder: avoid photos showing classmates' faces. Genuine JPG, PNG, or PDF files only (≤10 MB).
          </p>
          <div>
            <label htmlFor="sk-ctx" className="block text-xs font-medium text-slate-700">Where and when</label>
            <input id="sk-ctx" value={contextNote} onChange={(e) => setContextNote(e.target.value)} className="input-field mt-1" />
          </div>
          <div>
            <label htmlFor="sk-date" className="block text-xs font-medium text-slate-700">Performed date (not in the future)</label>
            <input id="sk-date" type="date" value={performedOn} onChange={(e) => setPerformedOn(e.target.value)} className="input-field mt-1" />
          </div>
          <div>
            <label htmlFor="sk-file" className="block text-xs font-medium text-slate-700">Evidence file</label>
            <input id="sk-file" type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 text-xs" />
          </div>
          <button type="submit" className="btn-primary"><Upload className="h-4 w-4" /> Submit evidence</button>
        </form>
      )}
      <div className="card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Share verified skill record</h2>
        <button type="button" onClick={handleShare} className="btn-secondary text-xs"><Link2 className="h-4 w-4" /> Create 30-day revocable link</button>
        {shareUrl && <p className="text-xs font-mono bg-slate-50 p-2 rounded border border-slate-200 break-all">{shareUrl}</p>}
      </div>
    </div>
  );
}

// Public share link viewer (/share/:token)
export function PublicSharePage() {
  const { token } = useParams();
  const q = useQuery({
    queryKey: ['public-share', token],
    enabled: Boolean(token),
    retry: 0,
    queryFn: () => fetch(`/api/v1/public/share/${token}`).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() }))
  });

  if (q.isLoading) return <div className="py-16 text-center text-sm">Verifying link…</div>;
  if (!q.data?.ok) {
    return (
      <div className="mx-auto max-w-md py-20 px-4">
        <div className="card p-6 text-center space-y-2">
          <h1 className="text-lg font-bold text-slate-900">Link expired or revoked</h1>
          <p className="text-sm text-slate-600">No personal data is returned after expiry.</p>
        </div>
      </div>
    );
  }
  const d = q.data.body;
  return (
    <div className="mx-auto max-w-lg py-16 px-4">
      <div className="card p-6 space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Verified Skill Record</h1>
        <p className="text-xs text-slate-500">{d.notice}</p>
        <p className="text-sm"><strong>{d.learner}</strong> · {d.institution}</p>
        <ul className="divide-y divide-slate-100 text-xs">
          {(d.verified_skills ?? []).length === 0 ? <li>No verified skills listed.</li> : d.verified_skills.map((s: any) => (
            <li key={s.code} className="py-2 flex justify-between">
              <span>{s.title} ({s.version_label})</span>
              <span className="font-mono font-bold text-emerald-700">{s.total_score}/100</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
