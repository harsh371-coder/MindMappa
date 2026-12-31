import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock } from 'lucide-react';
import { ApiError, apiFetch, setCsrfToken } from '../lib/api';

const DEMO_ACCOUNTS = [
  { role: 'Teacher (10-B)', email: 'kavya@svn-nashik.example' },
  { role: 'Learner (Aarav)', email: 'aarav@svn-nashik.example' },
  { role: 'Learner (Diya)', email: 'diya@svn-nashik.example' },
  { role: 'Reviewer', email: 'sameer@svn-nashik.example' },
  { role: 'Coordinator', email: 'nilima@svn-nashik.example' },
  { role: 'Trainer', email: 'prakash@svn-nashik.example' },
  { role: 'Counsellor', email: 'anita@svn-nashik.example' },
  { role: 'Admin', email: 'admin@svn-nashik.example' }
];

export function LoginPage({ onLoggedIn }: { onLoggedIn: () => Promise<void> }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState('kavya@svn-nashik.example');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      if (res.csrf_token) setCsrfToken(res.csrf_token);
      await onLoggedIn();
      const roles: string[] = res.user?.roles ?? [];
      if (roles.includes('teacher') || roles.includes('coordinator')) navigate('/classes');
      else if (roles.includes('reviewer')) navigate('/review');
      else if (roles.includes('trainer')) navigate('/skills/review');
      else if (roles.includes('counsellor')) navigate('/sessions');
      else if (roles.includes('admin')) navigate('/admin');
      else navigate('/learn');
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError('Could not sign in. Please check that the API server is running.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f8fa] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="inline-flex items-center gap-2 rounded-lg bg-navy px-3 py-1.5 text-sm font-semibold text-white">
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-xs font-bold">AI Mill</span>
            Academic Intelligence
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">
            See what learners believe, teach to it, and prove it worked.
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Sign in with your school account to continue.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="card p-6 space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-700">Email</label>
            <input
              id="email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input-field mt-1"
              placeholder="name@school.example"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-700">Password</label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input-field mt-1"
              placeholder="Enter password"
            />
          </div>

          <button type="submit" disabled={loading} className="btn-primary w-full">
            <Lock className="h-4 w-4" aria-hidden="true" />
            {loading ? 'Signing in…' : 'Sign in'}
          </button>

          <p className="flex items-start gap-2 text-xs text-slate-500 pt-1">
            <ShieldCheck className="h-4 w-4 text-teal-accent shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Five failed attempts lock sign-in for 15 minutes. Demo passwords are generated locally into{' '}
              <code className="font-mono text-[11px]">.demo-credentials.local.txt</code> (never committed to git).
            </span>
          </p>
        </form>

        <div className="card p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
            Demo Accounts (Quick-fill Email)
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                key={a.email}
                type="button"
                onClick={() => setEmail(a.email)}
                className="rounded-md border border-slate-200 px-2.5 py-1.5 text-left text-xs hover:bg-slate-50 transition"
              >
                <div className="font-medium text-slate-800">{a.role}</div>
                <div className="truncate text-[11px] text-slate-500">{a.email}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
