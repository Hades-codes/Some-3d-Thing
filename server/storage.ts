import fs from 'fs/promises';
import path from 'path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ServerConfig } from './config.ts';

export const ALLOWED_STORAGE_FILENAMES = new Set([
  'original.png',
  'bg_removed.png',
  'model.glb',
]);

export const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;

export interface StoredFile {
  url: string;
  downloadUrl: string;
  byteSize: number;
  mode: 'local' | 'supabase';
}

export interface StorageAdapter {
  readonly mode: 'local' | 'supabase';
  saveFile(
    jobId: string,
    filename: 'original.png' | 'bg_removed.png' | 'model.glb',
    data: Buffer,
    contentType: string,
  ): Promise<StoredFile>;
  readLocalFile(
    jobId: string,
    filename: string,
  ): Promise<{ buffer: Buffer; contentType: string } | null>;
  deleteJobFiles(jobId: string): Promise<void>;
}

function getContentType(filename: string): string {
  if (filename.endsWith('.glb')) return 'model/gltf-binary';
  if (filename.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

export function createStorageAdapter(config: ServerConfig): StorageAdapter {
  const baseDir = path.resolve(config.localStorageDir);
  let supabase: SupabaseClient | null = null;
  let mode: 'local' | 'supabase' = 'local';

  if (config.supabaseUrl && config.supabaseServiceRoleKey) {
    supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    mode = 'supabase';
  }

  function resolveSafeJobPath(jobId: string, filename?: string): string {
    if (!SAFE_ID_PATTERN.test(jobId)) {
      throw new Error('Invalid job identifier.');
    }
    const jobDir = path.resolve(baseDir, jobId);
    if (!jobDir.startsWith(baseDir + path.sep)) {
      throw new Error('Invalid storage directory path.');
    }
    if (!filename) return jobDir;
    if (!ALLOWED_STORAGE_FILENAMES.has(filename)) {
      throw new Error('Invalid storage filename.');
    }
    const fullPath = path.resolve(jobDir, filename);
    if (!fullPath.startsWith(jobDir + path.sep)) {
      throw new Error('Invalid storage file path.');
    }
    return fullPath;
  }

  return {
    mode,

    async saveFile(jobId, filename, data, contentType) {
      if (!SAFE_ID_PATTERN.test(jobId) || !ALLOWED_STORAGE_FILENAMES.has(filename)) {
        throw new Error('Invalid storage target.');
      }

      if (supabase && mode === 'supabase') {
        const objectPath = `jobs/${jobId}/${filename}`;
        const { error } = await supabase.storage
          .from(config.supabaseStorageBucket)
          .upload(objectPath, data, {
            contentType,
            upsert: true,
          });
        if (!error) {
          const { data: pub } = supabase.storage
            .from(config.supabaseStorageBucket)
            .getPublicUrl(objectPath);
          const publicUrl = pub.publicUrl;
          return {
            url: publicUrl,
            downloadUrl: `${publicUrl}?download=`,
            byteSize: data.byteLength,
            mode: 'supabase',
          };
        }
        // If remote bucket upload fails, fall back safely to local disk for resilience.
      }

      const filePath = resolveSafeJobPath(jobId, filename);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, data);

      const url = `/api/storage/${encodeURIComponent(jobId)}/${encodeURIComponent(filename)}`;
      return {
        url,
        downloadUrl: `${url}?download=1`,
        byteSize: data.byteLength,
        mode: 'local',
      };
    },

    async readLocalFile(jobId, filename) {
      if (!SAFE_ID_PATTERN.test(jobId) || !ALLOWED_STORAGE_FILENAMES.has(filename)) {
        return null;
      }
      try {
        const filePath = resolveSafeJobPath(jobId, filename);
        const buffer = await fs.readFile(filePath);
        return { buffer, contentType: getContentType(filename) };
      } catch {
        return null;
      }
    },

    async deleteJobFiles(jobId) {
      if (!SAFE_ID_PATTERN.test(jobId)) return;
      if (supabase && mode === 'supabase') {
        const paths = [...ALLOWED_STORAGE_FILENAMES].map((f) => `jobs/${jobId}/${f}`);
        await supabase.storage.from(config.supabaseStorageBucket).remove(paths);
      }
      try {
        const jobDir = resolveSafeJobPath(jobId);
        await fs.rm(jobDir, { recursive: true, force: true });
      } catch {
        // Ignore missing directory cleanup errors.
      }
    },
  };
}
