import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { StatusBadge } from '../components/StatusBadge';

export function NotebookReviewPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState(id ?? '');
  const [comment, setComment] = useState('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const listQuery = useQuery({
    queryKey: ['lab-runs-teacher'],
    queryFn: () => apiFetch<{ runs: any[] }>('/api/v1/lab-runs')
  });

  const activeId = selectedId || id || listQuery.data?.runs?.[0]?.id || '';
  const detailQuery = useQuery({
    queryKey: ['lab-run-detail', activeId],
    enabled: Boolean(activeId),
    queryFn: () => apiFetch<any>(`/api/v1/lab-runs/${activeId}`)
  });

  const handleReview = async (decision: 'accepted' | 'returned') => {
    if (!activeId) return;
    setBanner(null);
    try {
      await apiFetch(`/api/v1/lab-runs/${activeId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          comment: comment.trim() || (decision === 'accepted' ? 'Clear prediction comparison and valid slope calculation.' : 'Please re-check your measurements and explanation.')
        })
      });
      setBanner({ type: 'ok', text: `Notebook marked as ${decision}.` });
      setComment('');
      qc.invalidateQueries({ queryKey: ['lab-runs-teacher'] });
      qc.invalidateQueries({ queryKey: ['lab-run-detail', activeId] });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Review failed.' });
    }
  };

  const detail = detailQuery.data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Lab Notebook Review</h1>
        <p className="text-xs text-slate-600">Only accepted notebooks add reviewed lab evidence into LearnMap.</p>
      </div>

      {banner && (
        <div role={banner.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm flex items-center gap-2 ${banner.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
          {banner.type === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {banner.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <aside className="lg:col-span-4 card divide-y divide-slate-100">
          {(listQuery.data?.runs ?? []).length === 0 ? (
            <p className="p-4 text-xs text-slate-500">No lab notebooks submitted yet.</p>
          ) : (listQuery.data?.runs ?? []).map((r: any) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedId(r.id)}
              className={`w-full px-4 py-3 text-left text-xs hover:bg-slate-50 ${activeId === r.id ? 'bg-teal-soft/50' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{r.learner_name}</span>
                <StatusBadge status={r.review_status} />
              </div>
              <div className="text-slate-500 mt-0.5">{r.title} · {r.version_label}</div>
              {r.duplicate_flag && <span className="text-[10px] font-medium text-amber-800">⚠ Identical conclusion text flagged</span>}
            </button>
          ))}
        </aside>

        <section className="lg:col-span-8 card p-5 space-y-4">
          {!detail ? (
            <p className="text-sm text-slate-500">Select a notebook on the left to inspect observations and reasoning.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">{detail.learner_name} — {detail.title}</h2>
                  <p className="text-xs text-slate-500 font-mono">Version: {detail.version_label} · Seed: {detail.seed} {detail.is_reference ? '(reference fixture)' : ''}</p>
                </div>
                <StatusBadge status={detail.review_status} />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                  <div className="font-semibold text-slate-700">Prediction</div>
                  <p className="mt-1 text-slate-800">{detail.prediction}</p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                  <div className="font-semibold text-slate-700">Conclusion</div>
                  <p className="mt-1 text-slate-800">{detail.conclusion}</p>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left">Voltage (V)</th>
                      <th className="px-3 py-2 text-left">Meter A1 (A)</th>
                      <th className="px-3 py-2 text-left">Meter A2 (A)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {(detail.observations ?? []).map((o: any) => (
                      <tr key={o.id}>
                        <td className="px-3 py-1.5">{o.control_value.toFixed(1)}</td>
                        <td className="px-3 py-1.5">{o.result_value.toFixed(2)}</td>
                        <td className="px-3 py-1.5">{o.meter_a2_value.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {detail.fit && (
                <p className="rounded bg-teal-soft px-3 py-2 text-xs font-mono text-teal-accent">
                  Submitted: {detail.result_value} {detail.result_unit} · Server best fit: {detail.fit.resistanceOhm} Ω (deviation {detail.fit.deviationFromNominalPct}%)
                </p>
              )}

              <div className="space-y-2 border-t border-slate-200 pt-3">
                <label htmlFor="nb-comment" className="block text-xs font-semibold text-slate-700">Review comment</label>
                <textarea id="nb-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write feedback for the learner…" className="input-field" />
                <div className="flex gap-2">
                  <button type="button" onClick={() => handleReview('accepted')} className="btn-primary text-xs">Accept notebook</button>
                  <button type="button" onClick={() => handleReview('returned')} className="btn-secondary text-xs">Return with comment</button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
