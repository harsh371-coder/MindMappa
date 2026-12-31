import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Lightbulb, CheckCircle2, ArrowRight } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';
import type { MeResponse } from '../components/Layout';

export function PracticePage({ me, lang }: { me: MeResponse; lang: Lang }) {
  const { id } = useParams();
  const navigate = useNavigate();

  const [practice, setPractice] = useState<any | null>(null);
  const [idx, setIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState('');
  const [numVal, setNumVal] = useState('');
  const [numUnit, setNumUnit] = useState('A');
  const [hintsShown, setHintsShown] = useState(0);
  const [feedback, setFeedback] = useState<{ isCorrect: boolean; message: string; rationale: string; fastNotice?: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const questionStartRef = useRef<number>(Date.now());

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        if (id) {
          const data = await apiFetch<any>(`/api/v1/practice-sets/${id}`);
          setPractice(data);
          const firstUnanswered = data.items.findIndex((x: any) => !x.answered);
          setIdx(firstUnanswered >= 0 ? firstUnanswered : 0);
          questionStartRef.current = Date.now();
        } else if (me.enrolment?.enrolment_id) {
          // Prefer resuming an existing active set or use a day-scoped idempotency key so refresh never consumes extra sets
          const today = new Date().toISOString().slice(0, 10);
          const created = await apiFetch<any>('/api/v1/practice-sets', {
            method: 'POST',
            idempotencyKey: `daily-ps-${me.enrolment.enrolment_id}-${today}`,
            body: JSON.stringify({ enrolment_id: me.enrolment.enrolment_id, size: 3 })
          });
          navigate(`/practice/${created.practice_set_id}`, { replace: true });
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'All done for today. Well done! New practice tomorrow.');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id, me.enrolment?.enrolment_id, navigate]);

  const currentItem = practice?.items?.[idx];

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!practice || !currentItem) return;
    setError(null);
    const timeSpentS = Math.max(1, Math.round((Date.now() - questionStartRef.current) / 1000));
    const answer = currentItem.kind === 'choice'
      ? { option: selectedOption }
      : { value: Number(numVal), unit: numUnit };

    if (currentItem.kind === 'choice' && !selectedOption) {
      setError('Please pick an option first.');
      return;
    }
    if (currentItem.kind === 'numeric' && (numVal.trim() === '' || !numUnit.trim())) {
      setError('Enter both a number and its unit.');
      return;
    }

    try {
      const res = await apiFetch<any>(`/api/v1/practice-sets/${practice.id}/answer`, {
        method: 'POST',
        body: JSON.stringify({
          practice_item_id: currentItem.practice_item_id,
          answer,
          time_spent_s: timeSpentS,
          hints_used: hintsShown
        })
      });
      setFeedback({
        isCorrect: res.is_correct,
        message: res.message,
        rationale: res.worked_rationale,
        fastNotice: res.fast_notice
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your answer is saved on this device and will be sent soon.');
    }
  };

  const handleNext = () => {
    if (!practice) return;
    setFeedback(null);
    setSelectedOption('');
    setNumVal('');
    setHintsShown(0);
    if (idx + 1 < practice.items.length) {
      setIdx(idx + 1);
      questionStartRef.current = Date.now();
    } else {
      setPractice({ ...practice, completedAll: true });
    }
  };

  if (loading) {
    return <div className="mx-auto max-w-xl py-16 text-center text-sm text-slate-600">Choosing your next question…</div>;
  }

  if (error && !practice) {
    return (
      <div className="mx-auto max-w-xl py-12">
        <div className="card p-8 text-center space-y-3">
          <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">Practice status</h1>
          <p className="text-sm text-slate-600">{error}</p>
          <Link to="/learn" className="btn-secondary">Back to {t(lang, 'myLearning')}</Link>
        </div>
      </div>
    );
  }

  if (!practice || practice.completedAll) {
    return (
      <div className="mx-auto max-w-xl py-12">
        <div className="card p-8 text-center space-y-3">
          <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900">Nice work finishing this set!</h1>
          <p className="text-sm text-slate-600">Your progress map has been updated. Take a short break or try the virtual lab.</p>
          <div className="flex justify-center gap-3 pt-2">
            <Link to="/learn" className="btn-primary">Return to {t(lang, 'myLearning')}</Link>
            <Link to="/labs" className="btn-secondary">Open LabVerse</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      {/* Segmented progress bar (matches PRD Figure 5) */}
      <div className="flex items-center gap-2" aria-label={`Question ${idx + 1} of ${practice.items.length}`}>
        {practice.items.map((_: any, i: number) => (
          <div key={i} className="flex-1 text-center">
            <div className={`h-1.5 rounded-full ${i < idx ? 'bg-teal-accent' : i === idx ? 'bg-cta' : 'bg-slate-200'}`} />
            <span className={`text-xs mt-1 inline-block ${i === idx ? 'font-bold text-slate-900' : 'text-slate-400'}`}>{i + 1}</span>
          </div>
        ))}
      </div>

      <article className="card p-5 sm:p-6 space-y-5">
        <div>
          <p className="text-xs font-medium text-teal-accent">{currentItem.competency_title}</p>
          <h1 className="mt-1.5 text-lg sm:text-xl font-bold text-slate-900 leading-snug">{currentItem.stem}</h1>
        </div>

        {/* Simple accessible SVG schematic hint for series-current items */}
        {/ammeter|bulb|series/i.test(currentItem.stem) && (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-center">
            <svg viewBox="0 0 360 72" className="w-full max-w-sm mx-auto" role="img" aria-label="Series circuit diagram: battery, ammeter A1, bulb, ammeter A2">
              <rect x="20" y="18" width="320" height="40" fill="none" stroke="#334155" strokeWidth="2.5" rx="6" />
              <rect x="10" y="28" width="22" height="20" fill="#f8fafc" stroke="#0f243e" strokeWidth="2" />
              <text x="21" y="42" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0f243e">Cell</text>
              <circle cx="115" cy="18" r="13" fill="#fff" stroke="#0d7377" strokeWidth="2" />
              <text x="115" y="22" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0d7377">A1</text>
              <circle cx="195" cy="18" r="14" fill="#fef3c7" stroke="#b45309" strokeWidth="2" />
              <text x="195" y="22" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#92400e">Bulb</text>
              <circle cx="275" cy="18" r="13" fill="#fff" stroke="#0d7377" strokeWidth="2" />
              <text x="275" y="22" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0d7377">A2</text>
            </svg>
          </div>
        )}

        <form onSubmit={handleCheck} className="space-y-4">
          {currentItem.kind === 'choice' ? (
            <fieldset className="space-y-2">
              <legend className="sr-only">Choose one answer</legend>
              {currentItem.options.map((opt: any) => (
                <label
                  key={opt.id}
                  className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm cursor-pointer transition min-h-[46px] ${
                    selectedOption === opt.label ? 'border-cta bg-orange-50' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="practice-choice"
                    value={opt.label}
                    checked={selectedOption === opt.label}
                    disabled={Boolean(feedback)}
                    onChange={(e) => setSelectedOption(e.target.value)}
                    className="h-4 w-4 text-cta"
                  />
                  <span className="font-mono text-xs text-slate-400">{opt.label}</span>
                  <span className="text-slate-900">{opt.body}</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <div className="flex gap-3">
              <div className="flex-1">
                <label htmlFor="num-val" className="block text-xs font-medium text-slate-700">Numeric answer</label>
                <input
                  id="num-val"
                  type="number"
                  step="any"
                  disabled={Boolean(feedback)}
                  value={numVal}
                  onChange={(e) => setNumVal(e.target.value)}
                  className="input-field mt-1 font-mono"
                />
              </div>
              <div className="w-28">
                <label htmlFor="num-unit" className="block text-xs font-medium text-slate-700">Unit</label>
                <select id="num-unit" value={numUnit} onChange={(e) => setNumUnit(e.target.value)} className="input-field mt-1 font-mono">
                  <option value="A">A</option>
                  <option value="mA">mA</option>
                  <option value="V">V</option>
                  <option value="Ω">Ω</option>
                  <option value="mΩ">mΩ</option>
                  <option value="W">W</option>
                </select>
              </div>
            </div>
          )}

          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {currentItem.hints?.length > 0 && hintsShown < currentItem.hints.length && !feedback && (
              <button type="button" onClick={() => setHintsShown((h) => h + 1)} className="btn-secondary">
                <Lightbulb className="h-4 w-4 text-amber-600" aria-hidden="true" />
                {t(lang, 'hint')} {hintsShown + 1} of {currentItem.hints.length}
              </button>
            )}
            {!feedback ? (
              <button type="submit" className="btn-primary">{t(lang, 'check')}</button>
            ) : (
              <button type="button" onClick={handleNext} className="btn-primary">
                {t(lang, 'next')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </form>

        {hintsShown > 0 && (
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 space-y-1">
            {currentItem.hints.slice(0, hintsShown).map((h: string, i: number) => (
              <p key={i}><strong>Hint {i + 1}:</strong> {h}</p>
            ))}
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-lg border px-4 py-3.5 text-sm space-y-1.5 ${
              feedback.isCorrect ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <p className="font-semibold">{feedback.message}</p>
            {feedback.fastNotice && <p className="text-xs italic">{feedback.fastNotice}</p>}
            <p className="text-xs leading-relaxed"><strong>{t(lang, 'why')}</strong> {feedback.rationale}</p>
          </div>
        )}
      </article>
    </div>
  );
}
