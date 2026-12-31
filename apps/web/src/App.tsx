import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, Link } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout, type MeResponse } from './components/Layout';
import { apiFetch, setCsrfToken } from './lib/api';
import type { Lang } from './lib/i18n';
import { LoginPage } from './pages/LoginPage';
import { ClassWorkspacePage } from './pages/ClassWorkspacePage';
import { PracticePage } from './pages/PracticePage';
import { LabVersePage } from './pages/LabVersePage';
import { PlannerPage } from './pages/PlannerPage';
import { AssessmentBuilderPage } from './pages/AssessmentBuilderPage';
import { MarkingReviewPage } from './pages/MarkingReviewPage';
import { NotebookReviewPage } from './pages/NotebookReviewPage';
import { ReportPage } from './pages/ReportPage';
import { LearnMapPage } from './pages/LearnMapPage';
import { PublicSharePage, SkillReviewPage, SkillSubmitPage } from './pages/SkillPages';
import { CounsellorSessionsPage, ExploreCareersPage } from './pages/CareerPages';
import { AdminPage, ReviewQueuePage } from './pages/ReviewAndAdminPages';
import { AssessmentResultsPage, TestAttemptPage } from './pages/TestAttemptPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: false
    }
  }
});

function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-md py-16">
      <div className="card p-6 text-center space-y-2">
        <h1 className="text-lg font-bold text-slate-900">403 — Access not permitted</h1>
        <p className="text-sm text-slate-600">Your current role does not have permission to view this screen.</p>
        <Link to="/" className="btn-secondary text-xs">Go home</Link>
      </div>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="mx-auto max-w-md py-16">
      <div className="card p-6 text-center space-y-2">
        <h1 className="text-lg font-bold text-slate-900">404 — Page not found</h1>
        <p className="text-sm text-slate-600">This route does not exist or may belong to another school.</p>
        <Link to="/" className="btn-secondary text-xs">Go home</Link>
      </div>
    </div>
  );
}

function RoleHome({ me }: { me: MeResponse }) {
  const roles = me.user.roles;
  if (roles.includes('teacher') || roles.includes('coordinator')) return <Navigate to="/classes" replace />;
  if (roles.includes('reviewer')) return <Navigate to="/review" replace />;
  if (roles.includes('trainer')) return <Navigate to="/skills/review" replace />;
  if (roles.includes('counsellor')) return <Navigate to="/sessions" replace />;
  if (roles.includes('admin')) return <Navigate to="/admin" replace />;
  return <Navigate to="/learn" replace />;
}

function RequireRole({ me, allowed, children }: { me: MeResponse; allowed: string[]; children: React.ReactNode }) {
  if (!me.user.roles.some((r) => allowed.includes(r))) return <ForbiddenPage />;
  return <>{children}</>;
}

export function App() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [checked, setChecked] = useState(false);
  const [lang, setLang] = useState<Lang>('en');

  const refreshMe = async () => {
    try {
      const data = await apiFetch<MeResponse & { csrf_token?: string }>('/api/v1/me');
      if (data.csrf_token) setCsrfToken(data.csrf_token);
      setMe(data);
      setLang(data.user.preferred_language ?? 'en');
    } catch {
      setMe(null);
    } finally {
      setChecked(true);
    }
  };

  useEffect(() => {
    refreshMe();
  }, []);

  if (!checked) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-600">Starting Academic Intelligence…</div>;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <BrowserRouter>
          <Routes>
            <Route path="/share/:token" element={<PublicSharePage />} />
            <Route path="/login" element={me ? <RoleHome me={me} /> : <LoginPage onLoggedIn={refreshMe} />} />
            <Route
              path="/*"
              element={
                !me ? (
                  <Navigate to="/login" replace />
                ) : (
                  <Layout me={me} lang={lang} onLangChange={setLang} onLogout={() => { setMe(null); queryClient.clear(); }}>
                    <Routes>
                      <Route path="/" element={<RoleHome me={me} />} />
                      <Route path="/classes" element={<RequireRole me={me} allowed={['teacher', 'coordinator']}><ClassWorkspacePage me={me} lang={lang} /></RequireRole>} />
                      <Route path="/classes/:id" element={<RequireRole me={me} allowed={['teacher', 'coordinator']}><ClassWorkspacePage me={me} lang={lang} /></RequireRole>} />
                      <Route path="/classes/:id/report" element={<RequireRole me={me} allowed={['teacher', 'coordinator']}><ReportPage lang={lang} /></RequireRole>} />
                      <Route path="/planner" element={<RequireRole me={me} allowed={['teacher']}><PlannerPage me={me} /></RequireRole>} />
                      <Route path="/assessments/new" element={<RequireRole me={me} allowed={['teacher']}><AssessmentBuilderPage /></RequireRole>} />
                      <Route path="/assessments/:id/mark" element={<RequireRole me={me} allowed={['teacher']}><MarkingReviewPage me={me} lang={lang} /></RequireRole>} />
                      <Route path="/assessments/:id/attempt" element={<RequireRole me={me} allowed={['learner']}><TestAttemptPage me={me} /></RequireRole>} />
                      <Route path="/assessments/:id/results" element={<RequireRole me={me} allowed={['learner']}><AssessmentResultsPage /></RequireRole>} />
                      <Route path="/notebooks" element={<RequireRole me={me} allowed={['teacher']}><NotebookReviewPage /></RequireRole>} />
                      <Route path="/notebooks/:id" element={<RequireRole me={me} allowed={['teacher']}><NotebookReviewPage /></RequireRole>} />
                      <Route path="/learn" element={<RequireRole me={me} allowed={['learner']}><LearnMapPage /></RequireRole>} />
                      <Route path="/practice" element={<RequireRole me={me} allowed={['learner', 'teacher']}><PracticePage me={me} lang={lang} /></RequireRole>} />
                      <Route path="/practice/:id" element={<RequireRole me={me} allowed={['learner', 'teacher']}><PracticePage me={me} lang={lang} /></RequireRole>} />
                      <Route path="/labs" element={<LabVersePage lang={lang} />} />
                      <Route path="/labs/:runId" element={<LabVersePage lang={lang} />} />
                      <Route path="/skills/review" element={<RequireRole me={me} allowed={['trainer']}><SkillReviewPage /></RequireRole>} />
                      <Route path="/skills/submit" element={<RequireRole me={me} allowed={['learner']}><SkillSubmitPage /></RequireRole>} />
                      <Route path="/explore" element={<RequireRole me={me} allowed={['learner']}><ExploreCareersPage /></RequireRole>} />
                      <Route path="/sessions" element={<RequireRole me={me} allowed={['counsellor']}><CounsellorSessionsPage /></RequireRole>} />
                      <Route path="/review" element={<RequireRole me={me} allowed={['reviewer']}><ReviewQueuePage /></RequireRole>} />
                      <Route path="/admin" element={<RequireRole me={me} allowed={['admin']}><AdminPage /></RequireRole>} />
                      <Route path="/403" element={<ForbiddenPage />} />
                      <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                  </Layout>
                )
              }
            />
          </Routes>
        </BrowserRouter>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
export default App;
