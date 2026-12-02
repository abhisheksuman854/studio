import { URL } from 'node:url';

export const MIN_SUPPORTED_COMFYUI_VERSION = '0.3.0';

export type ComfyUIAdapterErrorCode =
  | 'COMFYUI_INVALID_URL'
  | 'COMFYUI_UNAVAILABLE'
  | 'COMFYUI_TIMEOUT'
  | 'COMFYUI_WORKFLOW_REJECTED'
  | 'COMFYUI_EXECUTION_FAILED'
  | 'COMFYUI_CANCELLED'
  | 'COMFYUI_INVALID_RESPONSE'
  | 'COMFYUI_UNSAFE_PATH';

export class ComfyUIAdapterError extends Error {
  public readonly code: ComfyUIAdapterErrorCode;
  public readonly retryable: boolean;
  public readonly statusCode?: number;

  constructor(
    code: ComfyUIAdapterErrorCode,
    message: string,
    options?: { retryable?: boolean; statusCode?: number; cause?: unknown }
  ) {
    super(message);
    this.name = 'ComfyUIAdapterError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.statusCode = options?.statusCode;
    if (options?.cause !== undefined) {
      (this as any).cause = options.cause;
    }
  }
}

export interface ComfyUITransportRequest {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ComfyUITransportResponse {
  status: number;
  ok: boolean;
  json: () => Promise<any>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  text: () => Promise<string>;
}

export interface ComfyUITransport {
  request(req: ComfyUITransportRequest): Promise<ComfyUITransportResponse>;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Validates that a ComfyUI worker URL uses http/https and targets loopback only.
 * Rejects any non-loopback host to prevent exposing or proxying external services.
 */
export function validateLoopbackComfyUIUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (err) {
    throw new ComfyUIAdapterError(
      'COMFYUI_INVALID_URL',
      `Invalid ComfyUI worker URL: ${rawUrl}`,
      { retryable: false, cause: err }
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ComfyUIAdapterError(
      'COMFYUI_INVALID_URL',
      `Unsupported ComfyUI protocol "${parsed.protocol}"; only http/https loopback URLs are allowed.`,
      { retryable: false }
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_INVALID_URL',
      `ComfyUI worker URL must target loopback (127.0.0.1, localhost, or ::1); rejected "${parsed.hostname}".`,
      { retryable: false }
    );
  }

  // Strip trailing slash for consistent path joining
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Validates relative ComfyUI asset parameters (filename, subfolder, type)
 * to prevent path traversal or arbitrary filesystem access.
 */
export function assertSafeAssetSegment(value: string, fieldName: string, allowEmpty = false): string {
  if (typeof value !== 'string') {
    throw new ComfyUIAdapterError('COMFYUI_UNSAFE_PATH', `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (allowEmpty) return '';
    throw new ComfyUIAdapterError('COMFYUI_UNSAFE_PATH', `${fieldName} must not be empty.`);
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.startsWith('.')
  ) {
    throw new ComfyUIAdapterError(
      'COMFYUI_UNSAFE_PATH',
      `Unsafe ${fieldName} rejected: "${trimmed}".`
    );
  }
  return trimmed;
}

export class FetchComfyUITransport implements ComfyUITransport {
  async request(req: ComfyUITransportRequest): Promise<ComfyUITransportResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Request timed out')), req.timeoutMs);

    const onExternalAbort = () => controller.abort(req.signal?.reason);
    if (req.signal) {
      if (req.signal.aborted) {
        clearTimeout(timer);
        throw new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Request was cancelled.', { retryable: false });
      }
      req.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const resp = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: controller.signal,
      });
      return {
        status: resp.status,
        ok: resp.ok,
        json: () => resp.json(),
        arrayBuffer: () => resp.arrayBuffer(),
        text: () => resp.text(),
      };
    } catch (err: any) {
      if (req.signal?.aborted) {
        throw new ComfyUIAdapterError('COMFYUI_CANCELLED', 'ComfyUI request cancelled.', {
          retryable: false,
          cause: err,
        });
      }
      if (err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('timed out')) {
        throw new ComfyUIAdapterError(
          'COMFYUI_TIMEOUT',
          `ComfyUI request timed out after ${req.timeoutMs}ms`,
          { retryable: true, cause: err }
        );
      }
      throw new ComfyUIAdapterError(
        'COMFYUI_UNAVAILABLE',
        `ComfyUI worker unavailable: ${err?.message || 'connection failed'}`,
        { retryable: true, cause: err }
      );
    } finally {
      clearTimeout(timer);
      if (req.signal) {
        req.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}

export interface ComfyUIHealthResult {
  healthy: boolean;
  baseUrl: string;
  latencyMs: number;
  comfyuiVersion?: string;
  pythonVersion?: string;
  devices?: Array<{ name?: string; type?: string; vramTotal?: number; vramFree?: number }>;
  errorCode?: ComfyUIAdapterErrorCode;
  error?: string;
}

export interface ComfyUISubmissionResult {
  promptId: string;
  number?: number;
  nodeErrors?: Record<string, unknown>;
}

export interface ComfyUIQueueSnapshot {
  runningPromptIds: string[];
  pendingPromptIds: string[];
}

export interface ComfyUIOutputImageRef {
  nodeId: string;
  filename: string;
  subfolder: string;
  type: 'output' | 'temp' | 'input';
}

export interface ComfyUIHistoryResult {
  promptId: string;
  found: boolean;
  completed: boolean;
  statusStr?: string;
  executionError?: string;
  images: ComfyUIOutputImageRef[];
}

export interface ComfyUIAdapterOptions {
  baseUrl?: string;
  transport?: ComfyUITransport;
  defaultTimeoutMs?: number;
}

export class ComfyUIAdapter {
  public readonly baseUrl: string;
  private readonly transport: ComfyUITransport;
  private readonly defaultTimeoutMs: number;

  constructor(options: ComfyUIAdapterOptions = {}) {
    const rawUrl = options.baseUrl || process.env.AURAVO_COMFYUI_URL || 'http://127.0.0.1:8188';
    this.baseUrl = validateLoopbackComfyUIUrl(rawUrl);
    this.transport = options.transport ?? new FetchComfyUITransport();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 10_000;
  }

  private async requestJson(
    endpoint: string,
    method: 'GET' | 'POST',
    body?: unknown,
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<any> {
    const resp = await this.transport.request({
      url: `${this.baseUrl}${endpoint}`,
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs: timeoutMs ?? this.defaultTimeoutMs,
      signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      if (resp.status === 400 || resp.status === 422) {
        throw new ComfyUIAdapterError(
          'COMFYUI_WORKFLOW_REJECTED',
          `ComfyUI rejected request (${resp.status}): ${errText.slice(0, 300)}`,
          { retryable: false, statusCode: resp.status }
        );
      }
      throw new ComfyUIAdapterError(
        'COMFYUI_UNAVAILABLE',
        `ComfyUI returned HTTP ${resp.status}: ${errText.slice(0, 200)}`,
        { retryable: resp.status >= 500, statusCode: resp.status }
      );
    }

    try {
      return await resp.json();
    } catch (err) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        'ComfyUI returned invalid JSON payload.',
        { retryable: false, cause: err }
      );
    }
  }

  async checkHealth(timeoutMs = 3_000, signal?: AbortSignal): Promise<ComfyUIHealthResult> {
    const started = Date.now();
    try {
      const stats = await this.requestJson('/system_stats', 'GET', undefined, timeoutMs, signal);
      const devices = Array.isArray(stats?.devices)
        ? stats.devices.map((d: any) => ({
            name: typeof d?.name === 'string' ? d.name : undefined,
            type: typeof d?.type === 'string' ? d.type : undefined,
            vramTotal: typeof d?.vram_total === 'number' ? d.vram_total : undefined,
            vramFree: typeof d?.vram_free === 'number' ? d.vram_free : undefined,
          }))
        : undefined;

      return {
        healthy: true,
        baseUrl: this.baseUrl,
        latencyMs: Date.now() - started,
        comfyuiVersion: stats?.system?.comfyui_version,
        pythonVersion: stats?.system?.python_version,
        devices,
      };
    } catch (err: any) {
      const adapterErr =
        err instanceof ComfyUIAdapterError
          ? err
          : new ComfyUIAdapterError('COMFYUI_UNAVAILABLE', err?.message || 'Health check failed', {
              retryable: true,
              cause: err,
            });
      return {
        healthy: false,
        baseUrl: this.baseUrl,
        latencyMs: Date.now() - started,
        errorCode: adapterErr.code,
        error: adapterErr.message,
      };
    }
  }

  async submitWorkflow(
    workflowPrompt: Record<string, any>,
    clientId: string,
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<ComfyUISubmissionResult> {
    const data = await this.requestJson(
      '/prompt',
      'POST',
      { prompt: workflowPrompt, client_id: clientId },
      timeoutMs,
      signal
    );

    if (!data || typeof data.prompt_id !== 'string' || !data.prompt_id.trim()) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        'ComfyUI /prompt response missing prompt_id.',
        { retryable: false }
      );
    }

    if (data.node_errors && typeof data.node_errors === 'object' && Object.keys(data.node_errors).length > 0) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `ComfyUI reported node validation errors: ${JSON.stringify(data.node_errors).slice(0, 300)}`,
        { retryable: false }
      );
    }

    return {
      promptId: data.prompt_id,
      number: typeof data.number === 'number' ? data.number : undefined,
      nodeErrors: data.node_errors,
    };
  }

  async getQueueStatus(timeoutMs?: number, signal?: AbortSignal): Promise<ComfyUIQueueSnapshot> {
    const data = await this.requestJson('/queue', 'GET', undefined, timeoutMs, signal);
    const extractIds = (entries: unknown): string[] => {
      if (!Array.isArray(entries)) return [];
      const ids: string[] = [];
      for (const item of entries) {
        if (Array.isArray(item) && typeof item[1] === 'string') {
          ids.push(item[1]);
        }
      }
      return ids;
    };

    return {
      runningPromptIds: extractIds(data?.queue_running),
      pendingPromptIds: extractIds(data?.queue_pending),
    };
  }

  async getHistory(promptId: string, timeoutMs?: number, signal?: AbortSignal): Promise<ComfyUIHistoryResult> {
    const safeId = assertSafeAssetSegment(promptId, 'promptId');
    const data = await this.requestJson(`/history/${encodeURIComponent(safeId)}`, 'GET', undefined, timeoutMs, signal);
    const entry = data?.[safeId];
    if (!entry || typeof entry !== 'object') {
      return {
        promptId: safeId,
        found: false,
        completed: false,
        images: [],
      };
    }

    const statusObj = entry.status || {};
    const statusStr = typeof statusObj.status_str === 'string' ? statusObj.status_str : undefined;
    const completed = Boolean(statusObj.completed);

    let executionError: string | undefined;
    if (statusStr === 'error' || Array.isArray(statusObj.messages)) {
      const messages = Array.isArray(statusObj.messages) ? statusObj.messages : [];
      const errMsg = messages.find((m: any) => Array.isArray(m) && m[0] === 'execution_error');
      if (errMsg && errMsg[1]) {
        executionError = String(errMsg[1].exception_message || errMsg[1].node_type || 'ComfyUI execution error');
      } else if (statusStr === 'error') {
        executionError = 'ComfyUI execution failed';
      }
    }

    const images: ComfyUIOutputImageRef[] = [];
    const outputs = entry.outputs && typeof entry.outputs === 'object' ? entry.outputs : {};
    for (const [nodeId, nodeOut] of Object.entries<any>(outputs)) {
      if (nodeOut && Array.isArray(nodeOut.images)) {
        for (const img of nodeOut.images) {
          if (img && typeof img.filename === 'string') {
            const safeFilename = assertSafeAssetSegment(img.filename, 'output.filename');
            const safeSubfolder = assertSafeAssetSegment(String(img.subfolder || ''), 'output.subfolder', true);
            const rawType = String(img.type || 'output');
            const safeType: 'output' | 'temp' | 'input' =
              rawType === 'temp' || rawType === 'input' ? rawType : 'output';
            images.push({
              nodeId,
              filename: safeFilename,
              subfolder: safeSubfolder,
              type: safeType,
            });
          }
        }
      }
    }

    return {
      promptId: safeId,
      found: true,
      completed,
      statusStr,
      executionError,
      images,
    };
  }

  async fetchResultAsset(
    ref: { filename: string; subfolder?: string; type?: 'output' | 'temp' | 'input' },
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<Buffer> {
    const filename = assertSafeAssetSegment(ref.filename, 'filename');
    const subfolder = assertSafeAssetSegment(ref.subfolder || '', 'subfolder', true);
    const type = ref.type === 'temp' || ref.type === 'input' ? ref.type : 'output';

    const query = new URLSearchParams({ filename, subfolder, type }).toString();
    const resp = await this.transport.request({
      url: `${this.baseUrl}/view?${query}`,
      method: 'GET',
      timeoutMs: timeoutMs ?? this.defaultTimeoutMs,
      signal,
    });

    if (!resp.ok) {
      throw new ComfyUIAdapterError(
        'COMFYUI_UNAVAILABLE',
        `Failed to fetch ComfyUI output asset (${resp.status})`,
        { retryable: resp.status >= 500, statusCode: resp.status }
      );
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength === 0) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        'Fetched ComfyUI output asset is empty.',
        { retryable: false }
      );
    }
    return buf;
  }

  async cancelPrompt(promptId: string, isRunning: boolean, timeoutMs?: number): Promise<void> {
    const safeId = assertSafeAssetSegment(promptId, 'promptId');
    if (isRunning) {
      await this.requestJson('/interrupt', 'POST', { prompt_id: safeId }, timeoutMs);
    } else {
      await this.requestJson('/queue', 'POST', { delete: [safeId] }, timeoutMs);
    }
  }
}
