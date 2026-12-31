import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle, Shield, UserPlus, KeyRound } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { StatusBadge } from '../components/StatusBadge';

// AC-S8 Part A: Content Reviewer Queue (ZERO learner names or marks!)
export function ReviewQueuePage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['review-queue'], queryFn: () => apiFetch<any>('/api/v1/content/review-queue') });
  const [comment, setComment] = useState('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const decide = async (id: string, objectType: string, decision: 'approved' | 'returned' | 'retired') => {
    setMsg(null);
    try {
      await apiFetch(`/api/v1/content/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ object_type: objectType, decision, comment: comment.trim() || undefined })
      });
      setMsg({ type: 'ok', text: `Content marked as ${decision}.` });
      setComment('');
      qc.invalidateQueries({ queryKey: ['review-queue'] });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'Decision failed.' });
    }
  };

  const rows = [
    ...(q.data?.items ?? []).filter((x: any) => x.status === 'in_review' || x.status === 'returned'),
    ...(q.data?.sources ?? []),
    ...(q.data?.experiments ?? [])
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Content Review Queue</h1>
        <p className="text-xs text-slate-600">You see authors and content checks only — never learner names or marks.</p>
      </div>
      {msg && (
        <div role={msg.type === 'err' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2.5 text-sm flex items-center gap-2 ${msg.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
          {msg.type === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {msg.text}
        </div>
      )}
      <div className="card p-4">
        <label htmlFor="rev-comment" className="block text-xs font-medium text-slate-700">Comment (required when returning to author)</label>
        <input id="rev-comment" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Check distractor wording on option B" className="input-field mt-1" />
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Code / Item</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Author</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r: any) => (
              <tr key={`${r.object_type}-${r.id}`}>
                <td className="px-4 py-3 font-medium text-slate-900">{r.code}: <span className="font-normal text-slate-700">{r.title}</span></td>
                <td className="px-3 py-3 text-slate-500">{r.object_type}</td>
                <td className="px-3 py-3 text-slate-600">{r.author_name ?? 'Staff'}</td>
                <td className="px-3 py-3"><StatusBadge status={r.status} /></td>
                <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                  <button type="button" onClick={() => decide(r.id, r.object_type, 'returned')} className="btn-secondary text-[11px] py-1 px-2.5 min-h-[30px]">Return</button>
                  <button type="button" onClick={() => decide(r.id, r.object_type, 'approved')} className="btn-primary text-[11px] py-1 px-2.5 min-h-[30px]">Approve</button>
                  <button type="button" onClick={() => decide(r.id, r.object_type, 'retired')} className="text-[11px] text-slate-500 underline ml-1">Retire</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// AC-S8 Part B: Administration Console (CSV import, users, consent status, AI budget — NO answers or notes!)
export function AdminPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin-overview'], queryFn: () => apiFetch<any>('/api/v1/admin/overview') });
  const [csv, setCsv] = useState('name,roll_number,class\nNeha Joshi,39,10-B\nOm Deshpande,40,10-B');
  const [preview, setPreview] = useState<any | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<'learner' | 'teacher' | 'reviewer' | 'coordinator' | 'trainer' | 'counsellor' | 'admin'>('learner');
  const [newClassId, setNewClassId] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [createdCred, setCreatedCred] = useState<{ label: string; email: string; password: string } | null>(null);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErrMsg(null);
    setCreatedCred(null);
    try {
      const res = await apiFetch<any>('/api/v1/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: newName,
          email: newEmail,
          role: newRole,
          ...(newClassId && (newRole === 'learner' || newRole === 'teacher') ? { class_id: newClassId } : {}),
          ...(newPassword.trim() ? { password: newPassword.trim() } : {})
        })
      });
      setCreatedCred({
        label: `Created ${res.user.full_name} (${newRole}${res.assigned_class ? `, class ${res.assigned_class}` : ''})`,
        email: res.user.email,
        password: res.temporary_password
      });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      qc.invalidateQueries({ queryKey: ['admin-overview'] });
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Could not create account.');
    }
  };

  const handleResetPassword = async (u: any) => {
    setMsg(null);
    setErrMsg(null);
    setCreatedCred(null);
    try {
      const res = await apiFetch<any>(`/api/v1/admin/users/${u.id}/reset-password`, {
        method: 'POST',
        body: '{}'
      });
      setCreatedCred({
        label: `Password reset for ${res.user.full_name} (share privately — shown once)`,
        email: res.user.email,
        password: res.temporary_password
      });
      qc.invalidateQueries({ queryKey: ['admin-overview'] });
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Could not reset password.');
    }
  };

  const handleImport = async (confirm: boolean) => {
    setMsg(null);
    const res = await apiFetch<any>('/api/v1/admin/class-imports', {
      method: 'POST',
      body: JSON.stringify({ csv, confirm })
    });
    if (!confirm) setPreview(res);
    else {
      setMsg(`Imported ${res.inserted_count} row(s). Skipped: ${res.skipped.length}.`);
      setPreview(null);
      qc.invalidateQueries({ queryKey: ['admin-overview'] });
    }
  };

  const d = q.data;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2"><Shield className="h-5 w-5 text-navy" /> Administration Console</h1>
        <p className="text-xs text-slate-600">Manage accounts, CSV rosters, consent status, and AI budgets — cannot open learner answers or counsellor notes.</p>
      </div>
      {msg && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">{msg}</div>}
      {errMsg && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">{errMsg}</div>}
      {createdCred && (
        <div role="status" className="rounded-lg border border-teal-accent/40 bg-teal-soft px-4 py-3 text-xs text-slate-900 space-y-1">
          <div className="font-semibold">{createdCred.label}</div>
          <div>Email: <code className="font-mono font-semibold">{createdCred.email}</code> · Temporary password (shown once): <code className="font-mono font-semibold bg-white px-1.5 py-0.5 rounded border border-slate-200">{createdCred.password}</code></div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card p-4">
          <div className="text-xs text-slate-500">Users in tenant</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono">{d?.users?.length ?? '—'}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-slate-500">Daily AI spend</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono">₹{d?.budget?.spent_inr ?? 0} / ₹{d?.budget?.limit_inr ?? 50}</div>
          <div className="text-[11px] text-slate-500">{d?.budget?.pct_used ?? 0}% used (warns at 80%, pauses AI at 100%)</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-slate-500">Classes</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono">{d?.classes?.length ?? '—'}</div>
        </div>
      </div>

      <section className="card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2"><UserPlus className="h-4 w-4 text-teal-accent" /> Add Teacher, Student, or Staff Account</h2>
        <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label htmlFor="adm-name" className="block text-xs font-medium text-slate-700">Full name</label>
            <input id="adm-name" required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Meena Deshmukh" className="input-field mt-1 text-xs" />
          </div>
          <div>
            <label htmlFor="adm-email" className="block text-xs font-medium text-slate-700">Email</label>
            <input id="adm-email" type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="meena@svn-nashik.example" className="input-field mt-1 text-xs" />
          </div>
          <div>
            <label htmlFor="adm-role" className="block text-xs font-medium text-slate-700">Role</label>
            <select id="adm-role" value={newRole} onChange={(e) => setNewRole(e.target.value as any)} className="input-field mt-1 text-xs">
              <option value="learner">Student (learner)</option>
              <option value="teacher">Teacher</option>
              <option value="reviewer">Reviewer</option>
              <option value="coordinator">Coordinator</option>
              <option value="trainer">Trainer</option>
              <option value="counsellor">Counsellor</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div>
            <label htmlFor="adm-class" className="block text-xs font-medium text-slate-700">Class (optional)</label>
            <select id="adm-class" value={newClassId} onChange={(e) => setNewClassId(e.target.value)} className="input-field mt-1 text-xs">
              <option value="">None</option>
              {(d?.classes ?? []).map((c: any) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="adm-pw" className="block text-xs font-medium text-slate-700">Password (optional)</label>
            <input id="adm-pw" type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Auto-generate if blank" className="input-field mt-1 text-xs" />
          </div>
          <div className="sm:col-span-2 lg:col-span-5">
            <button type="submit" className="btn-primary text-xs">Create account</button>
          </div>
        </form>
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Import Class Roster (CSV Preview & Confirm)</h2>
        <textarea rows={4} value={csv} onChange={(e) => setCsv(e.target.value)} className="input-field font-mono text-xs" aria-label="CSV roster input" />
        <div className="flex gap-2">
          <button type="button" onClick={() => handleImport(false)} className="btn-secondary text-xs">Preview rows</button>
          {preview && preview.validCount > 0 && (
            <button type="button" onClick={() => handleImport(true)} className="btn-primary text-xs">Confirm import ({preview.validCount} valid)</button>
          )}
        </div>
        {preview && (
          <div className="text-xs border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-1">
            <div>Valid: <strong>{preview.validCount}</strong> · Errors: <strong>{preview.errorCount}</strong></div>
            {preview.rows.filter((r: any) => r.error).map((r: any) => <div key={r.rowNumber} className="text-red-700">{r.error}</div>)}
          </div>
        )}
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Accounts in School ({d?.users?.length ?? 0})</h2>
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-1.5 pr-3">Name</th>
                <th className="py-1.5 pr-3">Email</th>
                <th className="py-1.5 pr-3">Role</th>
                <th className="py-1.5 pr-3">Status</th>
                <th className="py-1.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(d?.users ?? []).map((u: any) => (
                <tr key={u.id}>
                  <td className="py-1.5 pr-3 font-medium text-slate-900">{u.full_name}</td>
                  <td className="py-1.5 pr-3 font-mono text-slate-600">{u.email}</td>
                  <td className="py-1.5 pr-3">{Array.isArray(u.roles) ? u.roles.join(', ') : u.roles}</td>
                  <td className="py-1.5 pr-3">{u.locked_until ? 'locked' : u.status}</td>
                  <td className="py-1.5 text-right">
                    <button type="button" onClick={() => handleResetPassword(u)} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium hover:bg-slate-50">
                      <KeyRound className="h-3 w-3" /> Reset password
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Recent AI Gateway Calls (No Learner PII)</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left font-mono">
            <thead className="border-b border-slate-200 font-sans text-slate-500">
              <tr>
                <th className="py-1.5 pr-3">Task</th>
                <th className="py-1.5 pr-3">Mode</th>
                <th className="py-1.5 pr-3">Validation</th>
                <th className="py-1.5 pr-3">Cost (INR)</th>
                <th className="py-1.5">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(d?.ai_calls ?? []).map((a: any) => (
                <tr key={a.id}>
                  <td className="py-1.5 pr-3">{a.task}</td>
                  <td className="py-1.5 pr-3">{a.mode}</td>
                  <td className="py-1.5 pr-3">{a.validation_status}</td>
                  <td className="py-1.5 pr-3">₹{a.cost_inr}</td>
                  <td className="py-1.5">{a.latency_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
