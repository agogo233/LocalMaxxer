import * as crypto from 'node:crypto';
import * as http from 'node:http';
import { t } from './i18n';

export interface ApiConfig {
  enabled: boolean;
  lan: boolean;
  port: number;
  token: string;
}

export interface ApiView extends ApiConfig {
  error?: string | null;
}

export interface ApiDeps {
  engineRunning: () => boolean;
  send: (msg: Record<string, unknown>) => boolean;
  listModels: () => Promise<{ id: string; variant: string; label: string }[]>;
}

const MAX_BODY = 1024 * 1024;
const MAX_RUNNING = 8;
const REQUEST_MS = 15 * 60 * 1000;
const PING_MS = 15_000;

let server: http.Server | null = null;
let cfg: ApiConfig = { enabled: false, lan: false, port: 8917, token: '' };
let deps: ApiDeps | null = null;
let failed: string | null = null;

export function newApiToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function normalizeApi(raw: unknown): ApiConfig {
  const r = (raw ?? {}) as Partial<ApiConfig>;
  const port = typeof r.port === 'number' && Number.isInteger(r.port) && r.port >= 1 && r.port <= 65535 ? r.port : 8917;
  return { enabled: r.enabled === true, lan: r.lan === true, port, token: typeof r.token === 'string' ? r.token : '' };
}

export function apiConfig(): ApiView {
  return { ...cfg, error: failed };
}

export function applyApiSettings(next: ApiConfig, d: ApiDeps): void {
  cfg = { ...next };
  deps = d;
  failed = null;
  if (server) {
    server.close();
    try {
      server.closeAllConnections();
    } catch {
    }
    server = null;
  }
  if (!cfg.enabled) return;
  if (!cfg.token) {
    failed = t("An access key is missing, so the API stays off. Turn it off and on again to create one.");
    return;
  }
  const host = cfg.lan ? '0.0.0.0' : '127.0.0.1';
  const s = http.createServer((req, res) => {
    route(req, res).catch(() => {
      try {
        json(res, 500, err('api_error', t("Something went wrong.")));
      } catch {
      }
    });
  });
  s.on('error', (e) => {
    failed = /EADDRINUSE/i.test(String(e)) ? t("Port {0} is already in use by another program. Pick a different one.", String(cfg.port)) : String(e);
    server = null;
  });
  s.listen(cfg.port, host);
  server = s;
}

export function apiEngineDown(): void {
  for (const r of [...live.values()]) settle(r, 'api_error', t("The engine is not running."), 503);
}

interface LiveReq {
  id: string;
  model: string;
  content: string;
  pending: string;
  reasoning: string;
  maxTokens: number | null;
  sse: http.ServerResponse | null;
  ping: NodeJS.Timeout | null;
  deadline: NodeJS.Timeout | null;
  settled: boolean;
  statsDone: Record<string, unknown> | null;
  fail: ((status: number, e: { message: string; type: string }) => void) | null;
  finish: ((m: Record<string, unknown>) => void) | null;
}

const live = new Map<string, LiveReq>();

export function apiEngineMessage(m: unknown): boolean {
  if (!m || typeof m !== 'object') return false;
  const id = (m as { id?: unknown }).id;
  if (typeof id !== 'string' || !id.startsWith('api-')) return false;
  const r = live.get(id);
  if (!r) return true;
  const type = (m as { type?: unknown }).type;
  if (type === 'tokens') {
    const text = typeof (m as { text?: unknown }).text === 'string' ? (m as { text: string }).text : '';
    const redo = (m as { redo?: unknown }).redo === true;
    const think = (m as { think?: unknown }).think === true;
    if (redo) {
      r.content = text;
      r.pending = text;
    } else if (think) {
      r.reasoning += text;
      if (r.sse) sseChunk(r, { reasoning_content: text }, null);
    } else if (r.sse) {
      if (r.pending) sseChunk(r, { content: r.pending }, null);
      r.pending = text;
    } else {
      r.content += text;
    }
    return true;
  }
  if (type === 'error') {
    const message = String((m as { message?: unknown }).message ?? t("The model failed to answer."));
    const notFound = message.includes('not downloaded yet');
    settle(r, notFound ? 'model_not_found' : 'api_error', message, notFound ? 404 : 500);
    return true;
  }
  if (type === 'done') {
    const stats = (m as { stats?: Record<string, unknown> }).stats ?? null;
    const cancelled = (m as { cancelled?: unknown }).cancelled === true;
    r.statsDone = stats;
    if (r.sse) {
      if (r.pending) sseChunk(r, { content: r.pending }, null);
      const finish = cancelled ? 'stop' : finishOf(stats ?? {}, r.maxTokens);
      sseChunk(r, {}, finish, stats);
      r.sse.write('data: [DONE]\n\n');
    }
    settleDone(r);
    return true;
  }
  return true;
}

function endReq(r: LiveReq): void {
  if (r.ping) clearInterval(r.ping);
  if (r.deadline) clearTimeout(r.deadline);
  if (r.sse) {
    r.sse.end();
    r.sse = null;
  }
  live.delete(r.id);
}

function settle(r: LiveReq, type: string, message: string, status = 500): void {
  if (r.settled) return;
  r.settled = true;
  if (r.sse) {
    r.sse.write(`data: ${JSON.stringify({ error: { message, type } })}\n\n`);
    r.sse.write('data: [DONE]\n\n');
  }
  if (r.fail) r.fail(status, { message, type });
  endReq(r);
}

function settleDone(r: LiveReq): void {
  if (r.settled) return;
  r.settled = true;
  if (r.finish) r.finish({ stats: r.statsDone });
  endReq(r);
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(body));
}

function err(type: string, message: string): unknown {
  return { error: { message, type, ...(type === 'model_not_found' ? { code: 'model_not_found' } : {}) } };
}

function authed(req: http.IncomingMessage): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
  const alt = req.headers['x-api-key'];
  const key = m?.[1] ?? (typeof alt === 'string' ? alt : '');
  if (!key || !cfg.token) return false;
  const a = Buffer.from(key, 'utf8');
  const b = Buffer.from(cfg.token, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => {
      size += d.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      parts.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

async function route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const url = new URL(req.url ?? '/', 'http://local');
  if (url.pathname === '/health') {
    json(res, 200, { ok: true });
    return;
  }
  if (!authed(req)) {
    json(res, 401, err('invalid_api_key', t("The access key is missing or wrong.")));
    return;
  }
  if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/models')) {
    const models = deps ? await deps.listModels() : [];
    json(res, 200, { object: 'list', data: models.map((m) => ({ id: m.id, object: 'model', created: 0, owned_by: 'localmaxxer' })) });
    return;
  }
  if (req.method === 'POST' && (url.pathname === '/v1/chat/completions' || url.pathname === '/chat/completions')) {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      json(res, 400, err('invalid_request_error', t("The request body is not valid JSON.")));
      return;
    }
    await chat(res, body);
    return;
  }
  json(res, 404, err('not_found', t("Unknown endpoint.")));
}

function flattenContent(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter((p) => p && typeof p === 'object' && (p as { type?: unknown }).type === 'text').map((p) => String((p as { text?: unknown }).text ?? '')).join('\n');
  return '';
}

function toEngineMessages(messages: unknown): { role: string; content: string }[] {
  if (!Array.isArray(messages)) return [];
  const out: { role: string; content: string }[] = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const role = String((m as { role?: unknown }).role ?? '');
    const mapped = role === 'developer' ? 'system' : role;
    if (!['system', 'user', 'assistant', 'tool'].includes(mapped)) continue;
    out.push({ role: mapped, content: flattenContent((m as { content?: unknown }).content) });
  }
  return out;
}

function usageOf(stats: Record<string, unknown>): Record<string, number> {
  const prompt = Number(stats.prompt_tokens ?? 0) || 0;
  const done = Number(stats.tokens ?? 0) || 0;
  return { prompt_tokens: prompt, completion_tokens: done, total_tokens: prompt + done };
}

function finishOf(stats: Record<string, unknown>, maxTokens: number | null): string {
  return maxTokens !== null && Number(stats.tokens ?? 0) >= maxTokens ? 'length' : 'stop';
}

function sseChunk(r: LiveReq, delta: Record<string, unknown>, finish: string | null, stats?: Record<string, unknown> | null): void {
  if (!r.sse) return;
  const chunk: Record<string, unknown> = {
    id: `chatcmpl-${r.id.slice(4)}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: r.model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
  if (stats) chunk.usage = usageOf(stats);
  r.sse.write(`data: ${JSON.stringify(chunk)}\n\n`);
}

async function chat(res: http.ServerResponse, body: unknown): Promise<void> {
  if (!deps || !deps.engineRunning()) {
    json(res, 503, err('api_error', t("The engine is not running.")));
    return;
  }
  const q = (body ?? {}) as Record<string, unknown>;
  const engineMessages = toEngineMessages(q.messages);
  if (!engineMessages.length) {
    json(res, 400, err('invalid_request_error', t("The request needs a messages array.")));
    return;
  }
  const models = await deps.listModels();
  const want = typeof q.model === 'string' && q.model ? models.find((m) => m.id === q.model) : undefined;
  if (typeof q.model === 'string' && q.model && !want) {
    json(res, 404, err('model_not_found', t("{0} is not downloaded yet.", q.model)));
    return;
  }
  const model = want ?? models[0];
  if (!model) {
    json(res, 503, err('api_error', t("No model is downloaded yet.")));
    return;
  }
  if (live.size >= MAX_RUNNING) {
    json(res, 429, err('server_busy', t("Too many requests are waiting. Try again in a moment.")));
    return;
  }
  const maxRaw = q.max_completion_tokens ?? q.max_tokens;
  const maxTokens = typeof maxRaw === 'number' && Number.isFinite(maxRaw) && maxRaw > 0 ? Math.floor(Math.min(maxRaw, 1 << 20)) : null;
  const effort = q.reasoning_effort === 'low' || q.reasoning_effort === 'high' ? String(q.reasoning_effort) : null;
  const id = `api-${crypto.randomBytes(8).toString('hex')}`;
  const gen: Record<string, unknown> = { type: 'generate', id, model: model.id, variant: model.variant, messages: engineMessages };
  if (maxTokens !== null) gen.max_tokens = maxTokens;
  if (effort) gen.effort = effort;
  const r: LiveReq = {
    id, model: model.id, content: '', pending: '', reasoning: '', maxTokens,
    sse: null, ping: null, deadline: null, settled: false, statsDone: null, fail: null, finish: null,
  };
  const stream = q.stream === true;
  let status = 500;
  const failure: { v: { message: string; type: string } | null } = { v: null };
  const started = new Promise<Record<string, unknown>>((resolve, reject) => {
    r.finish = resolve;
    r.fail = (s, e) => {
      status = s;
      failure.v = e;
      reject(new Error(e.message));
    };
  });
  started.catch(() => undefined);
  r.deadline = setTimeout(() => {
    deps?.send({ type: 'cancel', id });
    settle(r, 'timeout', t("The model took too long."), 504);
  }, REQUEST_MS);
  if (!deps.send(gen)) {
    settle(r, 'api_error', t("The engine is not running."), 503);
    json(res, 503, err('api_error', t("The engine is not running.")));
    return;
  }
  live.set(id, r);
  res.on('close', () => {
    if (!r.settled) {
      deps?.send({ type: 'cancel', id });
      settle(r, 'api_error', t("The request was cancelled."), 499);
    }
  });
  if (!stream) {
    try {
      const out = await started;
      const stats = (out.stats ?? {}) as Record<string, unknown>;
      const message: Record<string, unknown> = { role: 'assistant', content: r.content };
      if (r.reasoning) message.reasoning_content = r.reasoning;
      json(res, 200, {
        id: `chatcmpl-${id.slice(4)}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: r.model,
        choices: [{ index: 0, message, finish_reason: finishOf(stats, r.maxTokens) }], usage: usageOf(stats),
      });
    } catch {
      json(res, status, err(failure.v?.type ?? 'api_error', failure.v?.message ?? t("The model failed to answer.")));
    }
    return;
  }
  r.sse = res;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'Access-Control-Allow-Origin': '*' });
  res.flushHeaders();
  sseChunk(r, { role: 'assistant', content: '' }, null);
  r.ping = setInterval(() => r.sse?.write(': ping\n\n'), PING_MS);
}
