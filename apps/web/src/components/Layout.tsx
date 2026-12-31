import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, LogOut, ShieldAlert, KeyRound } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';
import { clearAllOfflineData } from '../lib/outbox';

export interface MeResponse {
  user: {
    id: string;
    name: string;
    email: string;
    roles: string[];
    preferred_language: Lang;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  enrolment: {
    enrolment_id: string;
    class_id: string;
    class_name: string;
    roll_number: number;
  } | null;
  demo_mode: boolean;
  ai_mode: string;
}

export function Layout({
  me,
  lang,
  onLangChange,
  onLogout,
  children
}: {
  me: MeResponse;
  lang: Lang;
  onLangChange: (l: Lang) => void;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwSaving(true);
    try {
      await apiFetch('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: curPw, new_password: newPw })
      });
      setPwMsg({ type: 'ok', text: 'Password updated! Other devices were signed out.' });
      setCurPw('');
      setNewPw('');
    } catch (err) {
      setPwMsg({ type: 'err', text: err instanceof Error ? err.message : 'Could not update password.' });
    } finally {
      setPwSaving(false);
    }
  };

  const roles = me.user.roles;
  const isTeacher = roles.includes('teacher');
  const isLearner = roles.includes('learner');
  const isReviewer = roles.includes('reviewer');
  const isTrainer = roles.includes('trainer');
  const isCounsellor = roles.includes('counsellor');
  const isCoordinator = roles.includes('coordinator');
  const isAdmin = roles.includes('admin');

  const navItems: Array<{ to: string; label: string }> = [];
  if (isTeacher || isCoordinator) {
    navItems.push({ to: '/classes', label: t(lang, 'classes') });
  }
  if (isTeacher) {
    navItems.push({ to: '/planner', label: t(lang, 'planner') });
    navItems.push({ to: '/assessments/new', label: t(lang, 'assessments') });
    navItems.push({ to: '/notebooks', label: t(lang, 'labs') });
  }
  if (isTrainer) {
    navItems.push({ to: '/skills/review', label: t(lang, 'skills') });
  }
  if (isReviewer) {
    navItems.push({ to: '/review', label: t(lang, 'review') });
  }
  if (isCounsellor) {
    navItems.push({ to: '/sessions', label: t(lang, 'sessions') });
  }
  if (isAdmin) {
    navItems.push({ to: '/admin', label: t(lang, 'admin') });
  }
  if (isLearner) {
    navItems.push({ to: '/learn', label: t(lang, 'myLearning') });
    navItems.push({ to: '/practice', label: t(lang, 'practice') });
    navItems.push({ to: '/labs', label: t(lang, 'labs') });
    navItems.push({ to: '/skills/submit', label: t(lang, 'skills') });
    navItems.push({ to: '/explore', label: t(lang, 'explore') });
  }

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // proceed
    }
    await clearAllOfflineData();
    onLogout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f6f8fa]">
      <header className="no-print sticky top-0 z-30 bg-navy text-white shadow">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-4 min-w-0">
            <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight whitespace-nowrap text-sm sm:text-base">
              <span className="rounded bg-white/15 px-1.5 py-0.5 text-xs font-bold tracking-wider">AI Mill</span>
              <span className="truncate">{t(lang, 'brand')}</span>
            </Link>
            <nav className="hidden md:flex items-center gap-1" aria-label="Primary navigation">
              {navItems.map((item) => {
                const active = location.pathname === item.to || (item.to !== '/' && location.pathname.startsWith(item.to + '/'));
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition whitespace-nowrap ${
                      active ? 'bg-white text-navy' : 'text-slate-200 hover:bg-navy-light hover:text-white'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="hidden md:flex items-center gap-3 text-xs">
            <label className="sr-only" htmlFor="lang-select">Language</label>
            <select
              id="lang-select"
              value={lang}
              onChange={(e) => {
                const next = e.target.value as Lang;
                onLangChange(next);
                apiFetch('/api/v1/me/language', { method: 'PUT', body: JSON.stringify({ language: next }) }).catch(() => {});
              }}
              className="rounded border border-white/25 bg-navy-light px-2 py-1 text-xs text-white"
            >
              <option value="en">EN</option>
              <option value="hi">हिन्दी</option>
              <option value="mr">मराठी</option>
            </select>
            <span className="text-slate-200 whitespace-nowrap">
              {me.user.name} <span className="text-slate-400">({roles[0]})</span>
            </span>
            <button
              type="button"
              onClick={() => { setPwMsg(null); setPwModalOpen(true); }}
              className="inline-flex items-center gap-1 rounded-md border border-white/25 px-2.5 py-1 text-xs font-medium text-white hover:bg-navy-light"
              title="Change your password"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              Password
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1 rounded-md border border-white/25 px-2.5 py-1 text-xs font-medium text-white hover:bg-navy-light"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {t(lang, 'signOut')}
            </button>
          </div>

          <button
            type="button"
            className="md:hidden rounded-md p-2 text-white hover:bg-navy-light"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileOpen && (
          <nav className="md:hidden border-t border-white/15 bg-navy-light px-4 py-3 space-y-1" aria-label="Mobile navigation">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className="block rounded-md px-3 py-2 text-sm font-medium text-white hover:bg-white/10"
              >
                {item.label}
              </Link>
            ))}
            <div className="mt-2 flex items-center justify-between border-t border-white/15 pt-2">
              <span className="text-xs text-slate-200">{me.user.name}</span>
              <select
                value={lang}
                onChange={(e) => onLangChange(e.target.value as Lang)}
                className="rounded border border-white/25 bg-navy px-2 py-1 text-xs text-white"
              >
                <option value="en">EN</option>
                <option value="hi">हिन्दी</option>
                <option value="mr">मराठी</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => { setMobileOpen(false); setPwMsg(null); setPwModalOpen(true); }}
              className="mt-2 w-full rounded-md border border-white/25 px-3 py-2 text-sm font-medium text-white inline-flex items-center justify-center gap-1.5"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Change password
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-2 w-full rounded-md border border-white/25 px-3 py-2 text-sm font-medium text-white"
            >
              {t(lang, 'signOut')}
            </button>
          </nav>
        )}
      </header>

      {(me.demo_mode || me.ai_mode !== 'live') && (
        <div className="no-print bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-center text-xs text-amber-900">
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>Synthetic demo data</strong> — Saraswati Vidya Niketan, Nashik (illustrative). AI gateway mode:{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">{me.ai_mode}</code>
            </span>
          </span>
        </div>
      )}

      <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {children}
      </main>

      <footer className="no-print border-t border-slate-200 bg-white py-3 text-center text-xs text-slate-500">
        Academic Intelligence (AIC-2027-P02) · {me.organization.name} · Teachers retain final say on marks and mastery.
      </footer>

      {pwModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="pw-modal-title">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="pw-modal-title" className="text-base font-bold text-slate-900">Change password</h2>
              <button type="button" onClick={() => setPwModalOpen(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div>
                <label htmlFor="cur-pw" className="block text-xs font-medium text-slate-700">Current password</label>
                <input id="cur-pw" type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)} className="input-field mt-1 text-sm" />
              </div>
              <div>
                <label htmlFor="new-pw" className="block text-xs font-medium text-slate-700">New password (min 8 characters)</label>
                <input id="new-pw" type="password" minLength={8} required value={newPw} onChange={(e) => setNewPw(e.target.value)} className="input-field mt-1 text-sm" />
              </div>
              {pwMsg && (
                <p role={pwMsg.type === 'err' ? 'alert' : 'status'} className={`text-xs rounded border px-3 py-2 ${pwMsg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
                  {pwMsg.text}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setPwModalOpen(false)} className="btn-secondary text-xs">Close</button>
                <button type="submit" disabled={pwSaving} className="btn-primary text-xs">{pwSaving ? 'Saving…' : 'Update password'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
