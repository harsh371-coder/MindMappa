import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';

export function ReportPage({ lang }: { lang: Lang }) {
  const { id } = useParams();
  const classesQuery = useQuery({ queryKey: ['classes'], queryFn: () => apiFetch<{ classes: any[] }>('/api/v1/classes') });
  const classId = id ?? classesQuery.data?.classes?.[0]?.id;
  const [fromDate, setFromDate] = useState('2026-12-07');
  const [toDate, setToDate] = useState('2026-12-18');

  const reportQuery = useQuery({
    queryKey: ['class-report', classId, fromDate, toDate],
    enabled: Boolean(classId),
    queryFn: () => apiFetch<any>(`/api/v1/reports/class-progress?class_id=${classId}&from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`)
  });

  const handleExportCsv = async () => {
    if (!classId) return;
    const csv = await apiFetch<string>(`/api/v1/reports/class-progress/csv?class_id=${classId}&from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `class-electricity-report-${fromDate}-to-${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (reportQuery.isLoading) return <div className="py-12 text-center text-sm text-slate-600">Loading report…</div>;
  if (reportQuery.isError) return <div className="card p-6 text-sm text-red-700">Report not available right now.</div>;

  const rep = reportQuery.data;
  const maxVal = Math.max(10, ...(rep?.ideas_comparison ?? []).map((x: any) => Math.max(x.before_count, x.after_count)));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Electricity, {rep?.class?.name}: {fromDate} to {toDate}
          </h1>
          <p className="text-xs text-slate-600">
            {rep?.coordinator_aggregate_only ? 'Coordinator aggregate view (no learner names).' : 'Teacher before-and-after evidence view.'}
            {typeof rep?.no_evidence_learners === 'number' ? ` · ${rep.no_evidence_learners} learner(s) with no evidence yet` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono" />
          <span className="text-xs text-slate-500">to</span>
          <input type="date" aria-label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono" />
          <button type="button" onClick={handleExportCsv} className="btn-secondary text-xs">
            <Download className="h-4 w-4" /> {t(lang, 'exportCsv')}
          </button>
        </div>
      </div>

      {!rep?.has_two_assessments && (
        <div className="card border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Two assessments are needed to show change over time.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Before / After Chart + Equivalent Accessible Table */}
        <section className="lg:col-span-7 card p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Learners holding each idea, before and after</h2>
          <div className="space-y-3" role="img" aria-label="Horizontal bar chart comparing learner counts before and after re-test">
            {(rep?.ideas_comparison ?? []).map((item: any) => (
              <div key={item.code} className="space-y-1">
                <div className="text-xs font-medium text-slate-800">{item.title}</div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-20 text-slate-500 font-mono">{fromDate}</span>
                  <div className="flex-1 bg-slate-100 rounded h-4 overflow-hidden">
                    <div className="bg-red-700 h-full rounded" style={{ width: `${(item.before_count / maxVal) * 100}%` }} />
                  </div>
                  <span className="w-20 font-mono text-right">{item.before_count} learners</span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-20 text-slate-500 font-mono">{toDate}</span>
                  <div className="flex-1 bg-slate-100 rounded h-4 overflow-hidden">
                    <div className="bg-emerald-600 h-full rounded" style={{ width: `${(item.after_count / maxVal) * 100}%` }} />
                  </div>
                  <span className="w-20 font-mono text-right">{item.after_count} learners</span>
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-200 pt-3 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-1.5 text-left">Idea</th>
                  <th className="py-1.5 text-right">Initial</th>
                  <th className="py-1.5 text-right">Remaining</th>
                  <th className="py-1.5 text-right">Resolved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {(rep?.ideas_comparison ?? []).map((i: any) => (
                  <tr key={i.code}>
                    <td className="py-1.5 font-sans">{i.code}: {i.title}</td>
                    <td className="py-1.5 text-right">{i.before_count}</td>
                    <td className="py-1.5 text-right">{i.after_count}</td>
                    <td className="py-1.5 text-right text-emerald-700 font-semibold">{i.resolved_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {Array.isArray(rep?.mastery_after) && rep.mastery_after.length > 0 && (
            <div className="border-t border-slate-200 pt-3 overflow-x-auto">
              <h3 className="text-xs font-bold text-slate-800 mb-2">Historical mastery summary (as of {fromDate} → {toDate})</h3>
              <table className="w-full text-xs">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-1.5 text-left">Competency</th>
                    <th className="py-1.5 text-right">Can do (before)</th>
                    <th className="py-1.5 text-right">Can do (after)</th>
                    <th className="py-1.5 text-right">No evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {rep.mastery_after.map((m: any) => {
                    const before = (rep.mastery_before ?? []).find((b: any) => b.code === m.code);
                    return (
                      <tr key={m.code}>
                        <td className="py-1.5 font-sans">{m.code.replace('PHY10-', '')}: {m.title}</td>
                        <td className="py-1.5 text-right">{before?.mastered ?? 0}</td>
                        <td className="py-1.5 text-right text-emerald-700 font-semibold">{m.mastered}</td>
                        <td className="py-1.5 text-right text-slate-500">{m.not_started}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Plan a Conversation */}
        <section className="lg:col-span-5 space-y-4">
          {!rep?.coordinator_aggregate_only && (
            <div className="card p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Plan a conversation</h2>
              {(rep?.conversations ?? []).length === 0 ? (
                <p className="text-xs text-slate-500">Everyone has recent evidence with no open ideas.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {rep.conversations.map((c: any) => (
                    <li key={c.enrolment_id} className="py-2 flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">{c.name}</div>
                        <div className="text-slate-600">{c.reason}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="rounded-lg border-l-4 border-teal-accent bg-white p-4 text-xs text-slate-700 shadow-sm">
            {rep?.caveat ?? t(lang, 'reportCaveat')}
          </div>
        </section>
      </div>
    </div>
  );
}
