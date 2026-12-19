import type {
  CodeTo3DGenerateResponse,
  CodeTo3DProviderId,
  ProviderStatus,
} from '../shared/codeTo3D.ts';
import { getClientUserId } from './api.ts';

let cachedRuntimeJs: string | null = null;

export async function fetchLocalThreeRuntime(): Promise<string> {
  if (cachedRuntimeJs) return cachedRuntimeJs;
  const res = await fetch('/api/code-to-3d/three-runtime.js');
  if (!res.ok) {
    throw new Error('Could not load local Three.js sandbox runtime.');
  }
  const text = await res.text();
  cachedRuntimeJs = text;
  return text;
}

export async function fetchCodeProviders(): Promise<{
  providers: ProviderStatus[];
  maxRetries: number;
  rateLimitPerMinute: number;
}> {
  const res = await fetch('/api/code-to-3d/providers');
  if (!res.ok) {
    return { providers: [], maxRetries: 3, rateLimitPerMinute: 12 };
  }
  return (await res.json()) as {
    providers: ProviderStatus[];
    maxRetries: number;
    rateLimitPerMinute: number;
  };
}

export async function generateCodeTo3D(params: {
  input: string;
  mode: 'scene' | 'animate';
  provider: Exclude<CodeTo3DProviderId, 'webllm'>;
  previousCode?: string;
  runtimeError?: string;
  attempt?: number;
}): Promise<CodeTo3DGenerateResponse> {
  const res = await fetch('/api/code-to-3d/generate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': getClientUserId(),
    },
    body: JSON.stringify(params),
  });

  const body = (await res.json().catch(() => ({}))) as Partial<CodeTo3DGenerateResponse> & {
    message?: string;
    errorCode?: string;
  };

  if (!res.ok || !body.code) {
    throw new Error(body.message || 'Code-to-3D generation failed.');
  }

  return body as CodeTo3DGenerateResponse;
}
