import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, Flag, EyeOff, Eye, WifiOff, CheckCircle2, AlertTriangle } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { enqueueOfflineResponse, listOfflineResponses, removeOfflineResponse } from '../lib/outbox';
import type { MeResponse } from '../components/Layout';

function deviceTokenKey(userId: string, assessmentId: string): string {
  return `ai_device_token::${userId}::${assessmentId}`;
}

export function TestAttemptPage({ me }: { me: MeResponse }) {
  const { id } = useParams();
  const [attempt, setAttempt] = useState<any | null>(null);
  const [pos, setPos] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [showClock, setShowClock] = useState(true);
  const [saveMsg, setSaveMsg] = useState('All changes saved');
  const [error, setError] = useState<string | null>(null);
  const [readOnlyReason, setReadOnlyReason] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<any | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(900);
  const [offlineCount, setOfflineCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const startedItemRef = useRef<number>(Date.now());
  const clockOffsetMsRef = useRef<number>(0); // server_time - client_time
  const endsAtMsRef = useRef<number>(0);
  const flushingRef = useRef<boolean>(false);
  const autoSubmittedRef = useRef<boolean>(false);

  const syncServerClock = (serverIso?: string, endsIso?: string) => {
    if (serverIso) {
      clockOffsetMsRef.current = new Date(serverIso).getTime() - Date.now();
    }
    if (endsIso) {
      endsAtMsRef.current = new Date(endsIso).getTime();
    }
    if (endsAtMsRef.current > 0) {
      const serverNow = Date.now() + clockOffsetMsRef.current;
      setRemainingSec(Math.max(0, Math.floor((endsAtMsRef.current - serverNow) / 1000)));
    }
  };

  const flushOutbox = useCallback(async (attemptId: string): Promise<boolean> => {
    if (flushingRef.current) return false;
    flushingRef.current = true;
    try {
      const pending = await listOfflineResponses(me.user.id, attemptId);
      // Sort strictly by client edit timestamp so latest edit always wins
      pending.sort((a, b) => new Date(a.answeredAt).getTime() - new Date(b.answeredAt).getTime());
      setOfflineCount(pending.length);
      let remaining = pending.length;
      for (const p of pending) {
        try {
          const res = await apiFetch<any>(`/api/v1/attempts/${p.attemptId}/responses/${p.itemId}`, {
            method: 'PUT',
            body: JSON.stringify({
              answer: p.answer,
              answered_at: p.answeredAt,
              time_spent_s: p.timeSpentS,
              flagged: p.flagged,
              device_token: p.deviceToken
            })
          });
          syncServerClock(res.server_time, res.ends_at);
          await removeOfflineResponse(p.key);
          remaining -= 1;
          setOfflineCount(remaining);
        } catch (err) {
          if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
            // Stop retrying non-recoverable 4xx errors and drop dead item from queue
            await removeOfflineResponse(p.key);
            remaining -= 1;
            setOfflineCount(remaining);
            if (err.code === 'OPENED_ON_OTHER_DEVICE') {
              setReadOnlyReason(err.message);
            } else {
              setError(err.message);
            }
            return false;
          }
          setSaveMsg('Offline changes waiting to sync…');
          return false;
        }
      }
      if (pending.length > 0) {
        setSaveMsg('All offline answers synced');
      }
      return true;
    } finally {
      flushingRef.current = false;
    }
  }, [me.user.id]);

  useEffect(() => {
    const start = async () => {
      if (!id) return;
      try {
        let savedToken: string | undefined;
        try {
          savedToken = window.sessionStorage.getItem(deviceTokenKey(me.user.id, id)) ?? undefined;
        } catch {
          savedToken = undefined;
        }
        const res = await apiFetch<any>(`/api/v1/assessments/${id}/attempts`, {
          method: 'POST',
          body: JSON.stringify(savedToken ? { device_token: savedToken } : {})
        });
        if (res.device_token) {
          try {
            window.sessionStorage.setItem(deviceTokenKey(me.user.id, id), res.device_token);
          } catch {
            // ignore storage errors
          }
        }
        setAttempt(res);
        const initAns: Record<string, any> = {};
        const initFlag: Record<string, boolean> = {};
        for (const r of res.responses ?? []) {
          initAns[r.item_id] = r.answer;
          initFlag[r.item_id] = Boolean(r.flagged);
        }
        setAnswers(initAns);
        setFlagged(initFlag);
        syncServerClock(res.server_time, res.ends_at);
        if (res.status !== 'in_progress') {
          setReadOnlyReason(`This attempt is already ${res.status}.`);
        }
        await flushOutbox(res.attempt_id);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Paper is not open yet.');
      }
    };
    start();
  }, [id, me.user.id, flushOutbox]);

  // Automatically flush queued offline responses whenever connectivity returns
  useEffect(() => {
    if (!attempt) return;
    const onOnline = () => {
      flushOutbox(attempt.attempt_id);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [attempt, flushOutbox]);

  const handleSubmit = useCallback(async (byTimeout = false) => {
    if (!attempt || submitted || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      // Always drain queued offline responses before final submit
      const drained = await flushOutbox(attempt.attempt_id);
      if (!drained && !byTimeout) {
        setError('Some offline answers have not synced yet. Reconnect and try submitting again.');
        setSubmitting(false);
        return;
      }
      const res = await apiFetch<any>(`/api/v1/attempts/${attempt.attempt_id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          device_token: attempt.device_token,
          timeout: byTimeout
        })
      });
      setSubmitted(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'OPENED_ON_OTHER_DEVICE') {
        setReadOnlyReason(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not submit test.');
      }
    } finally {
      setSubmitting(false);
    }
  }, [attempt, submitted, submitting, flushOutbox]);

  // Authoritative server-synced countdown with automatic freeze + submit at deadline
  useEffect(() => {
    if (!attempt || submitted || readOnlyReason) return;
    const t = setInterval(() => {
      if (endsAtMsRef.current <= 0) return;
      const serverNow = Date.now() + clockOffsetMsRef.current;
      const left = Math.max(0, Math.floor((endsAtMsRef.current - serverNow) / 1000));
      setRemainingSec(left);
      if (left === 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        setReadOnlyReason('Time is up — submitting your saved answers…');
        handleSubmit(true);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [attempt, submitted, readOnlyReason, handleSubmit]);

  const saveAnswer = async (itemId: string, ans: Record<string, unknown>, isFlagged = flagged[itemId] ?? false) => {
    if (!attempt || readOnlyReason || submitted) return;
    setAnswers((prev) => ({ ...prev, [itemId]: ans }));
    setSaveMsg('Saving…');
    // Genuine UTC ISO instant adjusted to server clock (never shift by replacing Z with +05:30!)
    const nowIso = new Date(Date.now() + clockOffsetMsRef.current).toISOString();
    const timeSpentS = Math.max(1, Math.min(3600, Math.round((Date.now() - startedItemRef.current) / 1000)));

    try {
      const res = await apiFetch<any>(`/api/v1/attempts/${attempt.attempt_id}/responses/${itemId}`, {
        method: 'PUT',
        body: JSON.stringify({
          answer: ans,
          answered_at: nowIso,
          time_spent_s: timeSpentS,
          flagged: isFlagged,
          device_token: attempt.device_token
        })
      });
      syncServerClock(res.server_time, res.ends_at);
      setSaveMsg('Saved just now');
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        if (err.code === 'OPENED_ON_OTHER_DEVICE') {
          setReadOnlyReason(err.message);
        } else {
          setError(err.message);
        }
        setSaveMsg('Could not save answer');
        return;
      }
      const key = `${me.user.id}::${attempt.attempt_id}::${itemId}`;
      await enqueueOfflineResponse({
        key, userId: me.user.id, attemptId: attempt.attempt_id, itemId,
        answer: ans, answeredAt: nowIso, timeSpentS, flagged: isFlagged, deviceToken: attempt.device_token
      });
      const pending = await listOfflineResponses(me.user.id, attempt.attempt_id);
      setOfflineCount(pending.length);
      setSaveMsg('Saved offline on this device — will sync automatically');
    }
  };

  if (error && !attempt) {
    return (
      <div className="mx-auto max-w-md py-12 card p-6 text-center space-y-3">
        <h1 className="text-lg font-bold text-slate-900">Assessment unavailable</h1>
        <p className="text-sm text-slate-600">{error}</p>
        <Link to="/learn" className="btn-secondary">Back to My learning</Link>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="mx-auto max-w-lg py-12 card p-8 text-center space-y-3">
        <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">Submitted!</h1>
        <p className="text-sm text-slate-600">{submitted.message}</p>
        <Link to="/learn" className="btn-primary">Return to My learning</Link>
      </div>
    );
  }

  if (!attempt) return <div className="py-12 text-center text-sm text-slate-600">Opening assessment…</div>;

  const items = attempt.items ?? [];
  const item = items[pos];
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  const locked = Boolean(readOnlyReason);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {readOnlyReason && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{readOnlyReason}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error}
        </div>
      )}
      <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-bold text-slate-900 text-sm sm:text-base">{attempt.title}</h1>
          <p className="text-xs text-slate-500" aria-live="polite">
            {offlineCount > 0 && <WifiOff className="inline h-3.5 w-3.5 mr-1 text-amber-600" />}
            {saveMsg}
            {offlineCount > 0 ? ` (${offlineCount} pending)` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {showClock && (
            <span className={`font-mono text-sm font-bold inline-flex items-center gap-1 ${remainingSec <= 60 ? 'text-red-700' : 'text-navy'}`}>
              <Clock className="h-4 w-4" /> {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </span>
          )}
          <button type="button" onClick={() => setShowClock((v) => !v)} className="btn-secondary text-xs py-1 min-h-[32px]" aria-label={showClock ? 'Hide timer' : 'Show timer'}>
            {showClock ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
          <button type="button" disabled={locked || submitting} onClick={() => handleSubmit(false)} className="btn-primary text-xs py-1.5 min-h-[34px]">
            {submitting ? 'Submitting…' : 'Submit test'}
          </button>
        </div>
      </div>

      {/* Question Navigator */}
      <div className="flex flex-wrap gap-1.5">
        {items.map((it: any, i: number) => (
          <button
            key={it.item_id}
            type="button"
            onClick={() => { setPos(i); startedItemRef.current = Date.now(); }}
            className={`h-9 w-9 rounded-lg border text-xs font-mono font-semibold ${
              i === pos ? 'bg-navy text-white border-navy' :
              flagged[it.item_id] ? 'bg-amber-100 border-amber-400 text-amber-900' :
              answers[it.item_id] ? 'bg-teal-soft border-teal-accent/40 text-teal-accent' : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            {i + 1}
          </button>
        ))}
      </div>

      {item && (
        <article className="card p-6 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Q{pos + 1}. {item.stem}</h2>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                const nextFlag = !flagged[item.item_id];
                setFlagged((p) => ({ ...p, [item.item_id]: nextFlag }));
                if (answers[item.item_id]) saveAnswer(item.item_id, answers[item.item_id], nextFlag);
              }}
              className={`shrink-0 rounded border px-2 py-1 text-xs inline-flex items-center gap-1 ${flagged[item.item_id] ? 'bg-amber-100 border-amber-400 text-amber-900' : 'border-slate-300 text-slate-600'}`}
            >
              <Flag className="h-3 w-3" /> {flagged[item.item_id] ? 'Flagged' : 'Flag'}
            </button>
          </div>

          {item.kind === 'choice' ? (
            <div className="space-y-2">
              {item.options.map((o: any) => (
                <label key={o.id} className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm ${locked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'} ${answers[item.item_id]?.option === o.label ? 'border-cta bg-orange-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                  <input
                    type="radio"
                    name={`q-${item.item_id}`}
                    disabled={locked}
                    checked={answers[item.item_id]?.option === o.label}
                    onChange={() => saveAnswer(item.item_id, { option: o.label })}
                  />
                  <span className="font-mono text-xs text-slate-400">{o.label}</span>
                  <span>{o.body}</span>
                </label>
              ))}
            </div>
          ) : item.kind === 'numeric' ? (
            <div className="flex gap-3">
              <input
                type="number"
                step="any"
                disabled={locked}
                placeholder="Enter number"
                value={answers[item.item_id]?.value ?? ''}
                onChange={(e) => saveAnswer(item.item_id, { value: Number(e.target.value), unit: answers[item.item_id]?.unit ?? item.unit ?? 'A' })}
                className="input-field font-mono"
              />
              <input
                type="text"
                disabled={locked}
                value={answers[item.item_id]?.unit ?? item.unit ?? 'A'}
                onChange={(e) => saveAnswer(item.item_id, { value: Number(answers[item.item_id]?.value ?? 0), unit: e.target.value })}
                className="input-field w-24 font-mono"
              />
            </div>
          ) : (
            <textarea
              rows={4}
              disabled={locked}
              value={answers[item.item_id]?.text ?? ''}
              onChange={(e) => saveAnswer(item.item_id, { text: e.target.value })}
              placeholder="Write your explanation in your own words…"
              className="input-field"
            />
          )}

          <div className="flex justify-between pt-2">
            <button type="button" disabled={pos === 0} onClick={() => setPos((p) => p - 1)} className="btn-secondary text-xs">Previous</button>
            <button type="button" disabled={pos === items.length - 1} onClick={() => setPos((p) => p + 1)} className="btn-secondary text-xs">Next</button>
          </div>
        </article>
      )}
    </div>
  );
}

export function AssessmentResultsPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['asmt-results', id], queryFn: () => apiFetch<any>(`/api/v1/assessments/${id}/results`) });
  if (q.isLoading) return <div className="py-12 text-center text-sm">Loading feedback…</div>;
  const d = q.data;
  if (!d || d.status !== 'released') {
    return (
      <div className="mx-auto max-w-md py-12 card p-6 text-center space-y-2">
        <h1 className="text-lg font-bold text-slate-900">Being marked</h1>
        <p className="text-sm text-slate-600">{d?.message ?? 'Your teacher has not released marks yet.'}</p>
        <Link to="/learn" className="btn-secondary">Back to My learning</Link>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="card p-5 flex items-center justify-between">
        <h1 className="text-lg font-bold text-slate-900">{d.title}</h1>
        <span className="font-mono text-lg font-bold text-teal-accent">{d.score} / {d.max_score}</span>
      </div>
      {(d.items ?? []).map((it: any) => (
        <div key={it.display_id} className="card p-4 space-y-1.5 text-sm">
          <div className="flex justify-between gap-2">
            <span className="font-semibold text-slate-900">{it.display_id}: {it.stem}</span>
            <span className="font-mono text-xs shrink-0">{it.mark_display} / {it.max_marks}</span>
          </div>
          <p className="text-xs text-slate-600">{it.worked_rationale}</p>
        </div>
      ))}
    </div>
  );
}
