import { CheckCircle2, Clock, CircleDashed, AlertTriangle, HelpCircle } from 'lucide-react';

export function StatusBadge({
  status,
  label
}: {
  status: string;
  label?: string;
}) {
  const s = status.toLowerCase();
  let cls = 'bg-slate-100 text-slate-700 border-slate-200';
  let Icon = CircleDashed;
  let defaultLabel = status.replace(/_/g, ' ');

  if (['mastered', 'verified', 'approved', 'accepted', 'released', 'can do'].includes(s)) {
    cls = 'bg-emerald-50 text-emerald-800 border-emerald-200';
    Icon = CheckCircle2;
  } else if (['nearly_there', 'almost', 'submitted', 'published', 'active'].includes(s)) {
    cls = 'bg-sky-50 text-sky-800 border-sky-200';
    Icon = Clock;
  } else if (['developing', 'suspected', 'confirmed', 'in_review', 'watching', 'returned', 'warning', 'evidence_requested'].includes(s)) {
    cls = 'bg-amber-50 text-amber-900 border-amber-200';
    Icon = AlertTriangle;
  } else if (['not_yet', 'not_started', 'retired', 'rejected', 'withdrawn'].includes(s)) {
    cls = 'bg-slate-100 text-slate-600 border-slate-200';
    Icon = HelpCircle;
  }

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label ?? defaultLabel}</span>
    </span>
  );
}
