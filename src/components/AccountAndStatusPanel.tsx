import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Flag,
  FolderKanban,
  HardDrive,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import {
  GLOSSARY_TERMS,
  type QuotaSnapshot,
  type SecurityChecklistItem,
} from '../shared/phase7Safety.ts';

interface AuthUserView {
  id: string;
  email: string;
  displayName: string;
  authMode: 'supabase' | 'local';
  role?: 'owner' | 'user';
}

interface DashboardProject {
  id: string;
  title: string;
  slug: string;
  byteSize: number;
  shareToken: string | null;
  publishedUrl: string | null;
  updatedAt: string;
  versions: Array<{ version: number; at: string; note: string }>;
}

interface GpuProviderStatusView {
  id: string;
  label: string;
  configured: boolean;
  available: boolean;
  endpointHost: string | null;
  kind: string;
  reason: string;
}

interface StatusPayload {
  role?: 'owner' | 'user';
  uptimeSeconds: number;
  storageMode: 'local' | 'supabase';
  authMode: 'supabase' | 'local';
  quotas: QuotaSnapshot;
  gpuProviderOrder?: string[];
  gpuProviders?: GpuProviderStatusView[];
  telemetry: {
    totalProjects: number;
    totalPublished: number;
    totalReports: number;
    totalFeedback: number;
    lastCleanupAt: string | null;
    totalReclaimedBytes: number;
    recentErrors: Array<{ id: string; route: string; code: string; message: string; at: string }>;
  };
  publishProviders: Record<string, boolean>;
  monitoringConfigured: boolean;
  securityChecklist: SecurityChecklistItem[];
}

interface AccountAndStatusPanelProps {
  section: 'dashboard' | 'status' | 'glossary';
}

export function AccountAndStatusPanel({ section }: AccountAndStatusPanelProps) {
  const [user, setUser] = useState<AuthUserView | null>(null);
  const [authMode, setAuthMode] = useState<'supabase' | 'local'>('local');
  const [isSignup, setIsSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authMsg, setAuthMsg] = useState<string | null>(null);

  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [storageInfo, setStorageInfo] = useState<{ usedBytes: number; quotaBytes: number; retentionDays: number }>({
    usedBytes: 0,
    quotaBytes: 100 * 1024 * 1024,
    retentionDays: 7,
  });
  const [statusData, setStatusData] = useState<StatusPayload | null>(null);
  const [queueJobs, setQueueJobs] = useState<Array<{ id: string; fileName: string; status: string; progress: number; priority: string; etaSeconds: number; retries: number }>>([]);
  const [cleanupMsg, setCleanupMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Moderation self-tester
  const [modText, setModText] = useState('');
  const [modResult, setModResult] = useState<{ allowed: boolean; severity: string; reasons: string[] } | null>(null);

  // Report form
  const [reportReason, setReportReason] = useState('');
  const [reportMsg, setReportMsg] = useState<string | null>(null);
  const [reportIsError, setReportIsError] = useState(false);
  const [cleanupIsError, setCleanupIsError] = useState(false);
  const [modError, setModError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [sessRes, dashRes, statRes, qRes] = await Promise.all([
        fetch('/api/auth/session'),
        fetch('/api/dashboard/projects'),
        fetch('/api/status'),
        fetch('/api/jobs/enhanced'),
      ]);
      if (sessRes.ok) {
        const s = (await sessRes.json()) as { user: AuthUserView | null; authMode: 'supabase' | 'local' };
        setUser(s.user);
        setAuthMode(s.authMode);
      }
      if (dashRes.ok) {
        const d = (await dashRes.json()) as {
          projects: DashboardProject[];
          storage: { usedBytes: number; quotaBytes: number; retentionDays: number };
        };
        setProjects(d.projects);
        setStorageInfo(d.storage);
      }
      if (statRes.ok) {
        setStatusData((await statRes.json()) as StatusPayload);
      }
      if (qRes.ok) {
        const q = (await qRes.json()) as { jobs: typeof queueJobs };
        setQueueJobs(q.jobs);
      }
    } catch {
      // Non-blocking refresh
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    const endpoint = isSignup ? '/api/auth/signup' : '/api/auth/signin';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, displayName: isSignup ? displayName : undefined }),
      });
      const body = (await res.json().catch(() => ({}))) as { user?: AuthUserView; message?: string };
      if (!res.ok || !body.user) {
        setAuthMsg(body.message || `Authentication failed (HTTP ${res.status}).`);
        return;
      }
      setUser(body.user);
      setPassword('');
      setAuthMsg(isSignup ? 'Account created and signed in.' : 'Signed in successfully.');
      void refreshAll();
    } catch {
      setAuthMsg('Network error while contacting authentication service.');
    }
  };

  const handleSignout = async () => {
    try {
      const res = await fetch('/api/auth/signout', { method: 'POST' });
      if (!res.ok) {
        setAuthMsg(`Could not sign out cleanly (HTTP ${res.status}).`);
        return;
      }
      setUser(null);
      setAuthMsg('Signed out.');
      void refreshAll();
    } catch {
      setAuthMsg('Network error while signing out.');
    }
  };

  const handleShareProject = async (projectId: string) => {
    setShareError(null);
    try {
      const res = await fetch(`/api/dashboard/projects/${encodeURIComponent(projectId)}/share`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as { shareUrl?: string; message?: string };
      if (res.ok && data.shareUrl) {
        const fullUrl = `${window.location.origin}${data.shareUrl}`;
        await navigator.clipboard?.writeText(fullUrl).catch(() => {});
        setCopiedId(projectId);
        setTimeout(() => setCopiedId(null), 2000);
        void refreshAll();
      } else {
        setShareError(data.message || `Could not create share link (HTTP ${res.status}).`);
      }
    } catch {
      setShareError('Network error while creating share link.');
    }
  };

  const handleCleanup = async () => {
    setCleanupMsg(null);
    setCleanupIsError(false);
    try {
      const res = await fetch('/api/safety/storage-cleanup', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { deletedUploads?: number; reclaimedBytes?: number; message?: string };
      if (!res.ok) {
        setCleanupIsError(true);
        setCleanupMsg(data.message || `Cleanup failed (HTTP ${res.status}).`);
        return;
      }
      setCleanupMsg(`Cleanup complete: ${data.deletedUploads ?? 0} expired upload(s) removed, ${data.reclaimedBytes ?? 0} B reclaimed.`);
      void refreshAll();
    } catch {
      setCleanupIsError(true);
      setCleanupMsg('Network error while running storage cleanup.');
    }
  };

  const handleTestModeration = async () => {
    setModError(null);
    try {
      const res = await fetch('/api/safety/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: modText, kind: 'prompt' }),
      });
      const data = (await res.json().catch(() => ({}))) as { allowed?: boolean; severity?: string; reasons?: string[]; message?: string };
      if (!res.ok || typeof data.allowed !== 'boolean') {
        setModResult(null);
        setModError(data.message || `Moderation check failed (HTTP ${res.status}).`);
        return;
      }
      setModResult({ allowed: data.allowed, severity: data.severity ?? 'ok', reasons: data.reasons ?? [] });
    } catch {
      setModResult(null);
      setModError('Network error while checking moderation.');
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setReportMsg(null);
    setReportIsError(false);
    try {
      const res = await fetch('/api/safety/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType: 'prompt', targetId: 'studio', reason: reportReason }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      setReportIsError(!res.ok);
      setReportMsg(data.message || (res.ok ? 'Submitted.' : `Report failed (HTTP ${res.status}).`));
      if (res.ok) setReportReason('');
      void refreshAll();
    } catch {
      setReportIsError(true);
      setReportMsg('Network error while submitting report.');
    }
  };

  if (section === 'glossary') {
    return (
      <div className="rounded-xl border border-[#DCE1E8] bg-white p-6">
        <div className="mb-4 flex items-center gap-2">
          <BookOpen className="h-5 w-5 text-[#2563EB]" />
          <h2 className="font-display text-lg font-semibold text-[#111318]">
            Beginner Glossary & Quick Reference
          </h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {GLOSSARY_TERMS.map((item) => (
            <div key={item.term} className="rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-4">
              <h3 className="text-sm font-semibold text-[#111318]">{item.term}</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#475467]">{item.definition}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (section === 'status') {
    return (
      <div className="space-y-5">
        {statusData?.quotas.highDemandMode && (
          <div className="rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
            <strong>High demand mode:</strong> {statusData.quotas.highDemandReason || 'Free-tier quotas are near capacity. Local mode and automatic queueing are active.'}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-4">
          <div className="rounded-xl border border-[#DCE1E8] bg-white p-4">
            <p className="text-xs text-[#667085]">Service Status</p>
            <p className="mt-1 font-display text-lg font-semibold text-[#15803D]">Operational</p>
            <p className="mt-0.5 text-[11px] tabular-nums text-[#667085]">
              Uptime {statusData?.uptimeSeconds ?? 0}s
            </p>
          </div>
          <div className="rounded-xl border border-[#DCE1E8] bg-white p-4">
            <p className="text-xs text-[#667085]">Auth & Storage</p>
            <p className="mt-1 font-display text-lg font-semibold capitalize text-[#111318]">
              {statusData?.authMode ?? 'local'} / {statusData?.storageMode ?? 'local'}
            </p>
            <p className="mt-0.5 text-[11px] text-[#667085]">7-day unsaved auto-cleanup</p>
          </div>
          <div className="rounded-xl border border-[#DCE1E8] bg-white p-4">
            <p className="text-xs text-[#667085]">Published Sites</p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-[#111318]">
              {statusData?.telemetry.totalPublished ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-[#667085]">Mobile static CSP host</p>
          </div>
          <div className="rounded-xl border border-[#DCE1E8] bg-white p-4">
            <p className="text-xs text-[#667085]">Error Monitor</p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-[#111318]">
              {statusData?.telemetry.recentErrors.length ?? 0} recent
            </p>
            <p className="mt-0.5 text-[11px] text-[#667085]">
              {statusData?.monitoringConfigured ? 'Sentry DSN active' : 'Local ring buffer'}
            </p>
          </div>
        </div>

        {/* GPU Provider Failover Chain */}
        {statusData?.gpuProviders && (
          <div className="rounded-xl border border-[#DCE1E8] bg-white p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#111318]">
                GPU Provider Failover Chain ({(statusData.gpuProviderOrder ?? []).join(' → ')})
              </h3>
              <span className="text-xs text-[#667085]">
                Active role: <strong className="font-semibold text-[#111318]">{statusData.role ?? 'user'}</strong>
                {statusData.role === 'owner' ? ' (limits bypassed)' : ' (public limits active)'}
              </span>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {statusData.gpuProviders.map((gp, idx) => (
                <div key={gp.id} className="rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#111318]">
                      {idx + 1}. {gp.label}
                    </span>
                    <span className={gp.available ? 'font-medium text-[#15803D]' : 'text-[#667085]'}>
                      {gp.available ? 'Ready' : gp.configured ? 'Offline' : 'Not set'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#475467]">{gp.reason}</p>
                  {gp.endpointHost && (
                    <p className="mt-1 font-mono text-[10px] text-[#667085]">{gp.endpointHost}</p>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-2.5 text-[11px] text-[#667085]">
              Configure failover order and credentials in <code className="font-mono">.env</code> (<code className="font-mono">GPU_PROVIDER_ORDER</code>, <code className="font-mono">LOCAL_GPU_URL</code>, <code className="font-mono">REMOTE_WORKER_URL</code>). Local VRAM &amp; disk guide: <code className="font-mono">docs/LOCAL_GPU_SETUP.md</code>.
            </p>
          </div>
        )}

        {/* Provider Daily Quotas */}
        <div className="rounded-xl border border-[#DCE1E8] bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-[#111318]">
              <Activity className="h-4 w-4 text-[#2563EB]" />
              Global Free-Tier Provider Quotas ({statusData?.quotas.dayKey})
            </h3>
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(statusData?.quotas.providers ?? []).map((p) => (
              <div key={p.id} className="rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold uppercase text-[#111318]">{p.id}</span>
                  <span className="tabular-nums text-[#475467]">
                    {p.used} / {p.limit}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded bg-[#E4E7EC]">
                  <div
                    className={`h-full ${p.pct >= 90 ? 'bg-[#DC2626]' : p.pct >= 65 ? 'bg-[#D97706]' : 'bg-[#2563EB]'}`}
                    style={{ width: `${Math.max(2, p.pct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Security Review Checklist */}
        <div className="rounded-xl border border-[#DCE1E8] bg-white p-5">
          <h3 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-[#111318]">
            <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
            Security Review Checklist
          </h3>
          <ul className="space-y-2 text-xs">
            {(statusData?.securityChecklist ?? []).map((item) => (
              <li key={item.id} className="flex items-start gap-2 rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-3">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                <div>
                  <p className="font-semibold text-[#111318]">{item.label}</p>
                  <p className="mt-0.5 text-[#475467]">{item.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Moderation Tester & Report Content */}
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-[#DCE1E8] bg-white p-5">
            <h3 className="text-sm font-semibold text-[#111318]">Safety & Moderation Check</h3>
            <div className="flex gap-2">
              <input
                value={modText}
                onChange={(e) => setModText(e.target.value)}
                placeholder="Test a prompt or pasted code snippet..."
                className="min-w-0 flex-1 rounded-md border border-[#DCE1E8] px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleTestModeration()}
                className="rounded-md bg-[#111318] px-3 py-1.5 text-xs font-medium text-white"
              >
                Check
              </button>
            </div>
            {modError && (
              <p role="alert" className="text-xs text-[#B91C1C]">{modError}</p>
            )}
            {modResult && (
              <div
                className={`rounded-md border px-3 py-2 text-xs ${
                  !modResult.allowed
                    ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                    : modResult.severity === 'warn'
                      ? 'border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]'
                      : 'border-[#86EFAC] bg-[#F0FDF4] text-[#166534]'
                }`}
              >
                {modResult.allowed ? (modResult.severity === 'warn' ? 'Warning' : 'Allowed — safe content') : 'Blocked'}
                {modResult.reasons.length > 0 && `: ${modResult.reasons.join(' ')}`}
              </div>
            )}
          </div>

          <form onSubmit={(e) => void handleSubmitReport(e)} className="space-y-3 rounded-xl border border-[#DCE1E8] bg-white p-5">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#111318]">
              <Flag className="h-4 w-4 text-[#DC2626]" />
              Report Content
            </h3>
            <input
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Describe copyright, safety, or abuse concern..."
              className="w-full rounded-md border border-[#DCE1E8] px-3 py-1.5 text-xs"
              required
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="submit"
                className="rounded-md bg-[#DC2626] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#B91C1C]"
              >
                Submit report
              </button>
              {reportMsg && (
                <span className={`text-xs ${reportIsError ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                  {reportMsg}
                </span>
              )}
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Dashboard & Auth view
  const usedMb = (storageInfo.usedBytes / (1024 * 1024)).toFixed(2);
  const quotaMb = Math.round(storageInfo.quotaBytes / (1024 * 1024));
  const usedPct = Math.min(100, Math.round((storageInfo.usedBytes / storageInfo.quotaBytes) * 100));

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      {/* Account Card */}
      <div className="space-y-4">
        <div className="rounded-xl border border-[#DCE1E8] bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <UserCircle2 className="h-5 w-5 text-[#2563EB]" />
            <h3 className="text-sm font-semibold text-[#111318]">
              Account ({authMode === 'supabase' ? 'Supabase Auth' : 'Local Session'})
            </h3>
          </div>

          {user ? (
            <div className="space-y-3 text-xs">
              <div className="rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-3">
                <p className="font-semibold text-[#111318]">{user.displayName}</p>
                <p className="text-[#475467]">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleSignout()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#DCE1E8] px-3 py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-2.5">
              {isSignup && (
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Display name"
                  className="w-full rounded-md border border-[#DCE1E8] px-3 py-1.5 text-xs"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-md border border-[#DCE1E8] px-3 py-1.5 text-xs"
              />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (8+ chars)"
                className="w-full rounded-md border border-[#DCE1E8] px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="w-full rounded-md bg-[#111318] px-3 py-2 text-xs font-semibold text-white hover:bg-[#232732]"
              >
                {isSignup ? 'Create account' : 'Sign in'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsSignup((s) => !s);
                  setAuthMsg(null);
                }}
                className="w-full text-center text-[11px] font-medium text-[#2563EB] hover:underline"
              >
                {isSignup ? 'Already have an account? Sign in' : 'New here? Create a free account'}
              </button>
            </form>
          )}
          {authMsg && <p className="mt-2 text-xs text-[#475467]">{authMsg}</p>}
        </div>

        {/* Storage Policy */}
        <div className="space-y-3 rounded-xl border border-[#DCE1E8] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#111318]">
              <HardDrive className="h-4 w-4 text-[#2563EB]" />
              Storage Quota
            </span>
            <span className="text-xs tabular-nums text-[#475467]">
              {usedMb} / {quotaMb} MB
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded bg-[#E4E7EC]">
            <div className="h-full bg-[#2563EB]" style={{ width: `${Math.max(2, usedPct)}%` }} />
          </div>
          <p className="text-[11px] text-[#667085]">
            Unsaved uploads are automatically deleted after {storageInfo.retentionDays} days. Saved projects remain in your dashboard.
          </p>
          <button
            type="button"
            onClick={() => void handleCleanup()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Run cleanup now
          </button>
          {cleanupMsg && (
            <p className={`text-[11px] ${cleanupIsError ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
              {cleanupMsg}
            </p>
          )}
        </div>
      </div>

      {/* Saved Projects + Enhanced Queue */}
      <div className="space-y-5">
        <div className="rounded-xl border border-[#DCE1E8] bg-white p-5">
          <h3 className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-[#111318]">
            <FolderKanban className="h-4 w-4 text-[#2563EB]" />
            Saved Portfolios & Shareable Links ({projects.length})
          </h3>
          {shareError && (
            <p role="alert" className="mb-2 text-xs text-[#B91C1C]">{shareError}</p>
          )}
          {projects.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[#DCE1E8] bg-[#F8F9FB] p-6 text-center text-xs text-[#667085]">
              No saved portfolios yet. Open Studio → Portfolio Builder and click <strong>Publish</strong> or save a draft to see version history and shareable links here.
            </p>
          ) : (
            <div className="space-y-2.5">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EAECF0] bg-[#F8F9FB] p-3.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#111318]">{p.title}</p>
                    <p className="text-[11px] tabular-nums text-[#667085]">
                      v{p.versions.length} · {(p.byteSize / 1024).toFixed(1)} KB · Updated {new Date(p.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleShareProject(p.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] bg-white px-2.5 py-1 text-xs font-medium text-[#344054] hover:border-[#2563EB]"
                    >
                      {copiedId === p.id ? <Check className="h-3 w-3 text-[#16A34A]" /> : <Copy className="h-3 w-3" />}
                      {copiedId === p.id ? 'Copied link' : 'Share link'}
                    </button>
                    {p.publishedUrl && (
                      <a
                        href={p.publishedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                      >
                        Live site <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#DCE1E8] bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-[#111318]">
            Active & Recent Job Queue (Priority & ETA)
          </h3>
          {queueJobs.length === 0 ? (
            <p className="text-xs text-[#667085]">Queue is idle. New 3D jobs appear here with live ETA and retry counts.</p>
          ) : (
            <div className="divide-y divide-[#EAECF0] text-xs">
              {queueJobs.slice(0, 6).map((j) => (
                <div key={j.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#111318]">{j.fileName}</p>
                    <p className="text-[11px] text-[#667085]">
                      {j.status} · Priority: {j.priority} · Retries: {j.retries}
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="font-semibold text-[#111318]">{j.progress}%</p>
                    <p className="text-[11px] text-[#667085]">ETA {j.etaSeconds}s</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
