import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, CheckCircle2, AlertTriangle } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';
import type { MeResponse } from '../components/Layout';

export function MarkingReviewPage({ me, lang }: { me: MeResponse; lang: Lang }) {
  const { id } = useParams();
  const qc = useQueryClient();
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [manualValue, setManualValue] = useState('1');
  const [comment, setComment] = useState('');
  const [aiMode, setAiMode] = useState<string>('');

  const q = useQuery({
    queryKey: ['mark-queue', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<any>(`/api/v1/assessments/${id}/mark-queue`)
  });

  const handleSuggest = async () => {
    setBanner(null);
    try {
      const res = await apiFetch<any>(`/api/v1/assessments/${id}/mark-suggestions`, {
        method: 'POST',
        body: JSON.stringify(me.demo_mode && aiMode ? { mode_override: aiMode } : {})
      });
      setBanner({ type: res.manual_fallback ? 'err' : 'ok', text: res.message });
      qc.invalidateQueries({ queryKey: ['mark-queue', id] });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Manual marking continues normally.' });
    }
  };

  const handleSaveMark = async (responseId: string, pointId: string, value: number) => {
    setBanner(null);
    try {
      await apiFetch(`/api/v1/responses/${responseId}/marks`, {
        method: 'POST',
        body: JSON.stringify({ rubric_point_id: pointId, value, comment, action: 'accept' })
      });
      setBanner({ type: 'ok', text: `Saved ${value} mark(s) for ${pointId}.` });
      qc.invalidateQueries({ queryKey: ['mark-queue', id] });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Failed to save mark.' });
    }
  };

  const handleRelease = async () => {
    try {
      await apiFetch(`/api/v1/assessments/${id}/release`, { method: 'POST' });
      setBanner({ type: 'ok', text: 'Results released to learners.' });
      qc.invalidateQueries({ queryKey: ['mark-queue', id] });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof ApiError ? err.message : 'Could not release.' });
    }
  };

  const queue = q.data?.queue ?? [];
  const question = q.data?.questions?.[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Anonymous Marking Review</h1>
          <p className="text-xs text-slate-600">{q.data?.assessment?.title ?? 'Loading…'} · Names hidden until released</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {me.demo_mode && (
            <select aria-label="AI mode" value={aiMode} onChange={(e) => setAiMode(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-2 text-xs font-mono">
              <option value="">AI: {me.ai_mode}</option>
              <option value="fixed">AI: fixed</option>
              <option value="wrong_quote">AI: wrong_quote</option>
              <option value="down">AI: down (manual)</option>
            </select>
          )}
          <button type="button" onClick={handleSuggest} className="btn-secondary text-xs"><Sparkles className="h-3.5 w-3.5 text-teal-accent" /> Suggest marks</button>
          <button type="button" onClick={handleRelease} className="btn-primary text-xs">Release results</button>
        </div>
      </div>

      <div className="rounded-lg border-l-4 border-teal-accent bg-white px-4 py-2.5 text-xs text-slate-700 shadow-sm">
        {t(lang, 'teacherFinalSay')}
      </div>

      {banner && (
        <div role={banner.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm flex items-center gap-2 ${banner.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {banner.type === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          {banner.text}
        </div>
      )}

      {question && (
        <div className="card p-4 text-sm font-semibold text-slate-900">
          {question.display_id}: {question.stem} <span className="text-xs font-normal text-slate-500">({question.max_marks} marks)</span>
        </div>
      )}

      {queue.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">
          All short-answer responses for this paper are marked (or this assessment uses objective auto-marked items only).
        </div>
      ) : (
        <div className="space-y-4">
          {queue.map((item: any) => (
            <article key={item.response_id} className="card p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-6 space-y-2">
                <div className="text-xs font-semibold text-slate-500">{item.anonymous_label}</div>
                <blockquote className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800 italic">
                  "{item.answer_text || '(Blank answer — Teacher to check)'}"
                </blockquote>
              </div>
              <div className="lg:col-span-6 space-y-3">
                <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left">Rubric Point</th>
                      <th className="px-2 py-2 text-left">Quote</th>
                      <th className="px-2 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(question?.rubric_points ?? []).map((rp: any) => {
                      const m = (item.marks ?? []).find((x: any) => x.rubric_point_id === rp.pointId);
                      return (
                        <tr key={rp.pointId}>
                          <td className="px-3 py-2 font-medium">{rp.label}</td>
                          <td className="px-2 py-2 text-slate-500 italic">{m?.quote ? `"${m.quote}"` : 'No quote'}</td>
                          <td className="px-2 py-2 text-right whitespace-nowrap space-x-1">
                            <button type="button" onClick={() => handleSaveMark(item.response_id, rp.pointId, Number(rp.maxMarks))} className="rounded bg-cta px-2 py-1 text-[11px] font-medium text-white">Accept {rp.maxMarks}</button>
                            <button type="button" onClick={() => handleSaveMark(item.response_id, rp.pointId, Number(manualValue))} className="rounded border border-slate-300 px-2 py-1 text-[11px]">Set {manualValue}</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="flex gap-2">
                  <input type="number" step="0.5" min="0" max="5" value={manualValue} onChange={(e) => setManualValue(e.target.value)} className="input-field w-24 font-mono text-xs" aria-label="Manual mark value" />
                  <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional comment for learner…" className="input-field text-xs" />
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
