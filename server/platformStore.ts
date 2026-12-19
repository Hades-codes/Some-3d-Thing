import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ServerConfig } from './config.ts';
import type { PortfolioDocument } from '../src/shared/portfolioSchema.ts';
import {
  USER_STORAGE_QUOTA_BYTES,
  sweepExpiredUnsavedAssets,
  type StoredAssetRecord,
} from '../src/shared/phase7Safety.ts';

export type UserRole = 'owner' | 'user';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  authMode: 'supabase' | 'local';
  role: UserRole;
}

interface LocalAccountRecord {
  id: string;
  email: string;
  displayName: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

export interface SavedProjectRecord {
  id: string;
  userId: string;
  title: string;
  slug: string;
  saved: boolean;
  byteSize: number;
  shareToken: string | null;
  publishedSlug: string | null;
  publishedUrl: string | null;
  createdAt: string;
  updatedAt: string;
  versions: Array<{ version: number; at: string; note: string; doc: PortfolioDocument }>;
  doc: PortfolioDocument;
}

export interface ReportRecord {
  id: string;
  userId: string;
  targetType: 'model' | 'prompt' | 'portfolio' | 'code';
  targetId: string;
  reason: string;
  createdAt: string;
}

export interface FeedbackRecord {
  id: string;
  userId: string;
  category: 'bug' | 'idea' | 'ux' | 'praise';
  message: string;
  createdAt: string;
}

export interface ContactSubmission {
  id: string;
  portfolioSlug: string;
  senderName: string;
  senderEmail: string;
  message: string;
  createdAt: string;
}

export interface ErrorMonitorEvent {
  id: string;
  at: string;
  route: string;
  code: string;
  message: string;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() ||
  crypto.randomBytes(32).toString('hex');

export function hashPasswordScrypt(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash };
}

export function verifyPasswordScrypt(password: string, salt: string, expectedHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signSessionToken(user: AuthUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.displayName,
      mode: user.authMode,
      role: user.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      email?: string;
      name?: string;
      mode?: 'supabase' | 'local';
      role?: UserRole;
      exp?: number;
    };
    if (!parsed.sub || !parsed.email || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return {
      id: parsed.sub,
      email: parsed.email,
      displayName: parsed.name || parsed.email.split('@')[0],
      authMode: parsed.mode || 'local',
      role: parsed.role === 'owner' ? 'owner' : 'user',
    };
  } catch {
    return null;
  }
}

export class PlatformStore {
  private readonly accounts = new Map<string, LocalAccountRecord>();
  private readonly projects = new Map<string, SavedProjectRecord>();
  private readonly shareIndex = new Map<string, string>(); // shareToken -> projectId
  private readonly publishedIndex = new Map<string, { slug: string; html: string; updatedAt: string; provider: string; url: string; assetBytes: number }>();
  private readonly uploads = new Map<string, StoredAssetRecord>();
  private readonly reports: ReportRecord[] = [];
  private readonly feedback: FeedbackRecord[] = [];
  private readonly contacts: ContactSubmission[] = [];
  private readonly analyticsCounts = new Map<string, number>();
  private readonly errors: ErrorMonitorEvent[] = [];
  private readonly supabase: SupabaseClient | null = null;
  private readonly ownerEmails: Set<string>;
  public readonly hasSupabaseAuth: boolean;
  public lastCleanupAt: string | null = null;
  public totalReclaimedBytes = 0;

  constructor(config: ServerConfig) {
    this.ownerEmails = new Set((config.ownerEmails ?? []).map((e) => e.trim().toLowerCase()));
    if (config.supabaseUrl && config.supabaseServiceRoleKey) {
      this.supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      this.hasSupabaseAuth = true;
    } else {
      this.hasSupabaseAuth = false;
    }
  }

  public resolveRole(email: string): UserRole {
    return this.ownerEmails.has(email.trim().toLowerCase()) ? 'owner' : 'user';
  }

  public async signup(email: string, password: string, displayName?: string): Promise<{ ok: boolean; user?: AuthUser; token?: string; message?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    const name = (displayName?.trim() || cleanEmail.split('@')[0]).slice(0, 60);
    const role = this.resolveRole(cleanEmail);

    if (this.supabase) {
      const { data, error } = await this.supabase.auth.admin.createUser({
        email: cleanEmail,
        password,
        email_confirm: true,
        user_metadata: { display_name: name },
      });
      if (!error && data.user) {
        const user: AuthUser = {
          id: `sb_${data.user.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`,
          email: cleanEmail,
          displayName: name,
          authMode: 'supabase',
          role,
        };
        return { ok: true, user, token: signSessionToken(user) };
      }
      if (error && !/already registered/i.test(error.message)) {
        // Fallback to local salted account if Supabase Auth API refuses admin call
      } else if (error) {
        return { ok: false, message: 'An account with this email already exists. Please sign in.' };
      }
    }

    if (this.accounts.has(cleanEmail)) {
      return { ok: false, message: 'An account with this email already exists. Please sign in.' };
    }
    const { salt, hash } = hashPasswordScrypt(password);
    const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
    this.accounts.set(cleanEmail, {
      id,
      email: cleanEmail,
      displayName: name,
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    });
    const user: AuthUser = { id, email: cleanEmail, displayName: name, authMode: 'local', role };
    return { ok: true, user, token: signSessionToken(user) };
  }

  public async signin(email: string, password: string): Promise<{ ok: boolean; user?: AuthUser; token?: string; message?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    const role = this.resolveRole(cleanEmail);

    if (this.supabase) {
      const { data, error } = await this.supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (!error && data.user) {
        const name = String(data.user.user_metadata?.display_name || cleanEmail.split('@')[0]).slice(0, 60);
        const user: AuthUser = {
          id: `sb_${data.user.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`,
          email: cleanEmail,
          displayName: name,
          authMode: 'supabase',
          role,
        };
        return { ok: true, user, token: signSessionToken(user) };
      }
    }

    const acct = this.accounts.get(cleanEmail);
    if (!acct || !verifyPasswordScrypt(password, acct.salt, acct.passwordHash)) {
      return { ok: false, message: 'Invalid email or password.' };
    }
    const user: AuthUser = {
      id: acct.id,
      email: acct.email,
      displayName: acct.displayName,
      authMode: 'local',
      role,
    };
    return { ok: true, user, token: signSessionToken(user) };
  }

  public getUserStorageBytes(userId: string): number {
    let total = 0;
    for (const p of this.projects.values()) {
      if (p.userId === userId) total += p.byteSize;
    }
    for (const u of this.uploads.values()) {
      if (u.userId === userId) total += u.byteSize;
    }
    return total;
  }

  public trackUpload(record: StoredAssetRecord): void {
    this.uploads.set(record.id, record);
  }

  public saveProject(userId: string, doc: PortfolioDocument, saved = true, note = 'Saved snapshot'): { ok: boolean; project?: SavedProjectRecord; message?: string } {
    const bytes = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    const existing = this.projects.get(doc.id);
    if (existing && existing.userId !== userId) {
      return { ok: false, message: 'Not authorized to modify this project.' };
    }

    const deltaBytes = bytes - (existing?.byteSize ?? 0);
    if (this.getUserStorageBytes(userId) + Math.max(0, deltaBytes) > USER_STORAGE_QUOTA_BYTES) {
      return { ok: false, message: 'Storage quota exceeded (100 MB per user). Delete old projects or wait for cleanup.' };
    }

    const now = new Date().toISOString();
    const versionNum = (existing?.versions.length ?? 0) + 1;
    const versions = [
      ...(existing?.versions ?? []).slice(-14),
      { version: versionNum, at: now, note: note.slice(0, 80), doc: structuredClone(doc) },
    ];

    const record: SavedProjectRecord = {
      id: doc.id,
      userId,
      title: doc.brandName,
      slug: doc.slug,
      saved,
      byteSize: bytes,
      shareToken: existing?.shareToken ?? null,
      publishedSlug: existing?.publishedSlug ?? null,
      publishedUrl: existing?.publishedUrl ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      versions,
      doc: structuredClone(doc),
    };
    this.projects.set(record.id, record);
    return { ok: true, project: record };
  }

  public listProjects(userId: string): SavedProjectRecord[] {
    return [...this.projects.values()]
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public createShareLink(userId: string, projectId: string): { ok: boolean; shareToken?: string; shareUrl?: string; message?: string } {
    const project = this.projects.get(projectId);
    if (!project || project.userId !== userId) {
      return { ok: false, message: 'Project not found.' };
    }
    const token = project.shareToken ?? `sh_${crypto.randomBytes(10).toString('hex')}`;
    project.shareToken = token;
    this.shareIndex.set(token, project.id);
    return { ok: true, shareToken: token, shareUrl: `/api/share/${token}` };
  }

  public getSharedProject(token: string): SavedProjectRecord | null {
    const id = this.shareIndex.get(token);
    if (!id) return null;
    return this.projects.get(id) ?? null;
  }

  public setPublishedSite(params: {
    slug: string;
    html: string;
    provider: string;
    url: string;
    assetBytes: number;
    projectId?: string;
    userId?: string;
  }): void {
    this.publishedIndex.set(params.slug, {
      slug: params.slug,
      html: params.html,
      updatedAt: new Date().toISOString(),
      provider: params.provider,
      url: params.url,
      assetBytes: params.assetBytes,
    });
    if (params.projectId && params.userId) {
      const p = this.projects.get(params.projectId);
      if (p && p.userId === params.userId) {
        p.publishedSlug = params.slug;
        p.publishedUrl = params.url;
      }
    }
  }

  public getPublishedSite(slug: string) {
    return this.publishedIndex.get(slug) ?? null;
  }

  public runRetentionCleanup(nowMs = Date.now()): { deletedUploads: number; reclaimedBytes: number } {
    const swept = sweepExpiredUnsavedAssets([...this.uploads.values()], nowMs);
    this.uploads.clear();
    for (const item of swept.kept) {
      this.uploads.set(item.id, item);
    }
    this.lastCleanupAt = new Date(nowMs).toISOString();
    this.totalReclaimedBytes += swept.reclaimedBytes;
    return { deletedUploads: swept.deletedCount, reclaimedBytes: swept.reclaimedBytes };
  }

  public addReport(rec: ReportRecord): void {
    this.reports.unshift(rec);
    if (this.reports.length > 200) this.reports.pop();
  }

  public addFeedback(rec: FeedbackRecord): void {
    this.feedback.unshift(rec);
    if (this.feedback.length > 200) this.feedback.pop();
  }

  public addContact(rec: ContactSubmission): void {
    this.contacts.unshift(rec);
    if (this.contacts.length > 200) this.contacts.pop();
  }

  public recordAnalytics(event: string): void {
    const safeKey = event.replace(/[^a-z0-9_:-]/gi, '').slice(0, 48);
    if (!safeKey) return;
    this.analyticsCounts.set(safeKey, (this.analyticsCounts.get(safeKey) ?? 0) + 1);
  }

  public recordError(route: string, code: string, message: string): void {
    this.errors.unshift({
      id: `err_${crypto.randomBytes(4).toString('hex')}`,
      at: new Date().toISOString(),
      route: route.slice(0, 80),
      code: code.slice(0, 40),
      message: message.slice(0, 180),
    });
    if (this.errors.length > 40) this.errors.pop();
  }

  public getTelemetrySummary() {
    return {
      totalProjects: this.projects.size,
      totalPublished: this.publishedIndex.size,
      totalReports: this.reports.length,
      totalFeedback: this.feedback.length,
      totalContacts: this.contacts.length,
      analytics: Object.fromEntries(this.analyticsCounts.entries()),
      recentErrors: this.errors.slice(0, 8),
      lastCleanupAt: this.lastCleanupAt,
      totalReclaimedBytes: this.totalReclaimedBytes,
      pendingUploadsCount: this.uploads.size,
    };
  }
}
