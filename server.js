#!/usr/bin/env node
'use strict';

/**
 * ShellForge - servidor HTTP minimalista (sem dependências externas)
 * Serve uma interface web em estilo terminal para gerar reverse/bind
 * shells, payloads MSFVenom/HoaxShell e comandos de listener.
 *
 * Uso autorizado: pentest, CTF e labs de segurança próprios/contratados.
 */

const http  = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { MsfRpc } = require('./msfrpc');

// Token de sessão gerado aleatoriamente na inicialização — válido enquanto o processo viver.
const SESSION_TOKEN = crypto.randomBytes(32).toString('hex');

// Número máximo de listeners simultâneos permitidos.
const MAX_LISTENERS = 10;

// Número máximo de consoles MSF simultâneos permitidos.
const MAX_MSF_CONSOLES = 10;

// Número máximo de clientes SSE por listener.
const MAX_SSE_CLIENTS = 5;

// Tempo (ms) sem atividade para encerrar um listener automaticamente (30 min).
const LISTENER_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

// Tempo (ms) de inatividade para destruir um console MSF (1 hora).
const CONSOLE_IDLE_MS = 60 * 60 * 1000;

// Rate limit global: máx requisições por janela de tempo por IP.
const RATE_MAX = 200;
const RATE_WINDOW_MS = 10000;
// Rate limit estrito: para rotas que disparam processos externos (msfvenom, listener).
const RATE_STRICT_MAX = 10;
const RATE_STRICT_WINDOW_MS = 60000;

const DATA_PATH = path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// ─── Rate limiter ─────────────────────────────────────────────────────────────

const rateLimits = new Map();       // ip -> { count, resetAt }
const rateStrictLimits = new Map(); // ip -> { count, resetAt }

setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of rateLimits) if (now > r.resetAt) rateLimits.delete(ip);
}, RATE_WINDOW_MS).unref();

setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of rateStrictLimits) if (now > r.resetAt) rateStrictLimits.delete(ip);
}, RATE_STRICT_WINDOW_MS).unref();

function checkRateLimit(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let r = rateLimits.get(ip);
  if (!r || now > r.resetAt) { r = { count: 0, resetAt: now + RATE_WINDOW_MS }; rateLimits.set(ip, r); }
  return ++r.count <= RATE_MAX;
}

// Rate limit estrito para rotas que disparam processos externos.
function checkStrictRateLimit(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let r = rateStrictLimits.get(ip);
  if (!r || now > r.resetAt) { r = { count: 0, resetAt: now + RATE_STRICT_WINDOW_MS }; rateStrictLimits.set(ip, r); }
  return ++r.count <= RATE_STRICT_MAX;
}

// ─── Cache do dataset ─────────────────────────────────────────────────────────

let dataCache = null;

function loadData() {
  if (dataCache) return dataCache;
  dataCache = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  return dataCache;
}

try {
  fs.watch(DATA_PATH, { persistent: false }, () => { dataCache = null; });
} catch (_) {}

// ─── Helpers de rede ──────────────────────────────────────────────────────────

function listLocalIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (!iface.internal) {
        ips.push({ iface: name, address: iface.address, family: iface.family });
      }
    }
  }
  return ips;
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

function securityHeaders(extra) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'",
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...extra
  };
}

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, securityHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  }));
  res.end(body);
}

function sendBodyError(res, e) {
  if (e && e.statusCode === 413) return sendJson(res, 413, { error: 'payload too large' });
  return sendJson(res, 400, { error: e ? e.message : 'bad request' });
}

function sendMethodNotAllowed(res, allow) {
  res.writeHead(405, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8', Allow: allow }));
  res.end('405 - Method Not Allowed');
}

function sendUnauthorized(res) {
  res.writeHead(401, securityHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  res.end(JSON.stringify({ error: 'token ausente ou inválido' }));
}

function sendTooManyRequests(res) {
  res.writeHead(429, securityHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  res.end(JSON.stringify({ error: 'muitas requisições — aguarde e tente novamente' }));
}

// Verifica o token via cookie HttpOnly (interface web) ou header X-ShellForge-Token (API/CLI).
// Cookie: enviado automaticamente pelo browser em fetch e EventSource (same-origin).
// Header: mantido para retrocompatibilidade e uso direto via curl/scripts.
const SESSION_TOKEN_BUF = Buffer.from(SESSION_TOKEN);

function timingSafeEqual(candidate) {
  try {
    const ab = Buffer.from(String(candidate));
    if (ab.length !== SESSION_TOKEN_BUF.length) {
      // comprimentos diferentes: gasta tempo equivalente antes de retornar false
      crypto.timingSafeEqual(SESSION_TOKEN_BUF, SESSION_TOKEN_BUF);
      return false;
    }
    return crypto.timingSafeEqual(ab, SESSION_TOKEN_BUF);
  } catch (_) { return false; }
}

function checkToken(req) {
  const header = req.headers['x-shellforge-token'];
  if (header) return timingSafeEqual(header);
  const raw = req.headers.cookie || '';
  const m = raw.match(/(?:^|;\s*)sf_token=([^;]+)/);
  return m ? timingSafeEqual(m[1]) : false;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      body += chunk;
      if (body.length > 4096) {
        done = true;
        reject(Object.assign(new Error('body too large'), { statusCode: 413 }));
      }
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try { resolve(body ? JSON.parse(body) : {}); }
      catch (_e) { reject(new Error('invalid JSON')); }
    });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

// ─── Arquivos estáticos ───────────────────────────────────────────────────────

function serveStatic(req, res, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendMethodNotAllowed(res, 'GET, HEAD');
  }

  let filePath = urlPath === '/' ? '/index.html' : urlPath;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, filePath);

  const withinPublicDir = fullPath === PUBLIC_DIR || fullPath.startsWith(PUBLIC_DIR + path.sep);
  if (!withinPublicDir) {
    res.writeHead(403, securityHeaders());
    return res.end('Forbidden');
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      return res.end('404 - Not Found');
    }

    const ext = path.extname(fullPath);
    const headers = securityHeaders({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });

    // Define cookie HttpOnly ao servir index.html:
    // - HttpOnly: JS não consegue ler → token nunca fica exposto no DOM
    // - SameSite=Strict: protege contra CSRF
    // - Browser envia automaticamente em fetch e EventSource (same-origin)
    if (filePath === '/index.html' || filePath === 'index.html') {
      headers['Set-Cookie'] = `sf_token=${SESSION_TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`;
    }

    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : content);
  });
}

// ─── Listeners ────────────────────────────────────────────────────────────────

const activeListeners = new Map(); // port -> { proc, pid, output[], clients[], startedAt, logStream, _timeoutId }

function listenerLogPath(port) {
  return path.join(os.tmpdir(), `shellforge-listener-${port}.log`);
}

function parsePort(raw) {
  const n = parseInt(String(raw || ''), 10);
  if (!Number.isFinite(n) || n < 1 || n > 65535) return null;
  return n;
}

// Reinicia o temporizador de inatividade de um listener.
function resetListenerTimeout(port) {
  const entry = activeListeners.get(port);
  if (!entry) return;
  clearTimeout(entry._timeoutId);
  entry._timeoutId = setTimeout(() => {
    if (activeListeners.has(port)) {
      broadcast(port, 'timeout', { message: `listener encerrado por inatividade (${LISTENER_IDLE_TIMEOUT_MS / 60000} min)` });
      try { entry.proc.kill('SIGTERM'); } catch (_) {}
    }
  }, LISTENER_IDLE_TIMEOUT_MS);
}

// Monta argumentos para o comando de listener sem passar via shell.
// ipv6=true usa TCP6/flags -6 onde suportado.
function buildListenerArgs(type, port, ipv6 = false) {
  const p = String(port);
  const v6 = ipv6 ? ['-6'] : [];
  const proto = ipv6 ? 'TCP6' : 'TCP';
  const cmds = {
    nc:     ['nc',         [...v6, '-lvnp', p]],
    ncat:   ['ncat',       [...v6, '-lvnp', p]],
    socat:  ['socat',      [`${proto}-LISTEN:${p},reuseaddr,fork`, 'EXEC:/bin/bash,pty,stderr,setsid,sigint,sane']],
    rlwrap: ['rlwrap',     ['nc', ...v6, '-lvnp', p]],
    pwncat: ['pwncat-cs',  ['-lp', p]]
  };
  return cmds[type] || null;
}

function broadcast(port, event, data) {
  const entry = activeListeners.get(port);
  if (!entry) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  entry.clients = entry.clients.filter((r) => !r.writableEnded);
  entry.clients.forEach((r) => { try { r.write(msg); } catch (_) {} });
}

function handleListenerStart(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (!checkStrictRateLimit(req)) return sendTooManyRequests(res);
  readBody(req).then((body) => {
    const port = parsePort(body.port);
    if (!port) return sendJson(res, 400, { error: 'porta invalida' });

    const type = /^[a-z_-]{1,16}$/.test(body.type || '') ? body.type : 'nc';
    const ipv6 = body.ipv6 === true;

    if (activeListeners.has(port)) return sendJson(res, 409, { error: 'listener ja ativo nessa porta' });
    if (activeListeners.size >= MAX_LISTENERS)
      return sendJson(res, 429, { error: `limite de ${MAX_LISTENERS} listeners simultâneos atingido` });

    const pair = buildListenerArgs(type, port, ipv6);
    if (!pair) return sendJson(res, 400, { error: 'tipo de listener desconhecido' });

    const [cmd, args] = pair;
    let proc;
    try {
      proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return sendJson(res, 500, { error: `falha ao iniciar: ${e.message}` });
    }
    if (proc.pid == null) return sendJson(res, 500, { error: 'processo não iniciou (pid indefinido)' });

    // Abre arquivo de log em /tmp. Verifica symlink antes de criar para evitar symlink attack.
    let logStream = null;
    try {
      const logPath = listenerLogPath(port);
      try {
        const st = fs.lstatSync(logPath);
        if (st.isSymbolicLink()) throw new Error('symlink detectado no caminho do log');
      } catch (e) {
        if (e.code !== 'ENOENT') throw e; // ENOENT = arquivo não existe ainda, ok
      }
      logStream = fs.createWriteStream(logPath, { flags: 'a', mode: 0o600 });
    } catch (_) {}

    const entry = { proc, pid: proc.pid, output: [], clients: [], startedAt: Date.now(), logStream, _timeoutId: null };
    activeListeners.set(port, entry);
    resetListenerTimeout(port);

    const onData = (chunk) => {
      const line = chunk.toString();
      entry.output.push(line);
      if (entry.output.length > 200) entry.output.shift();
      if (logStream) { try { logStream.write(line); } catch (_) {} }
      broadcast(port, 'data', { line });
      resetListenerTimeout(port);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);

    proc.on('close', (code) => {
      clearTimeout(entry._timeoutId);
      if (logStream) { try { logStream.end(); } catch (_) {} }
      broadcast(port, 'close', { code });
      entry.clients.forEach((r) => { try { r.end(); } catch (_) {} });
      activeListeners.delete(port);
    });

    proc.on('error', (err) => {
      clearTimeout(entry._timeoutId);
      if (logStream) { try { logStream.end(); } catch (_) {} }
      broadcast(port, 'error', { message: err.message });
      activeListeners.delete(port);
    });

    return sendJson(res, 200, { pid: proc.pid, port, type, ipv6, logFile: listenerLogPath(port) });
  }).catch((e) => sendBodyError(res, e));
}

function handleListenerStop(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (!checkStrictRateLimit(req)) return sendTooManyRequests(res);
  readBody(req).then((body) => {
    const port = parsePort(body.port);
    if (!port) return sendJson(res, 400, { error: 'porta invalida' });
    const entry = activeListeners.get(port);
    if (!entry) return sendJson(res, 404, { error: 'nenhum listener nessa porta' });
    try { entry.proc.kill('SIGTERM'); } catch (_) {}
    return sendJson(res, 200, { stopped: true, port });
  }).catch((e) => sendBodyError(res, e));
}

function handleListenerStatus(req, res) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  const all = [];
  activeListeners.forEach((entry, port) => {
    all.push({ port, pid: entry.pid, startedAt: entry.startedAt, logFile: listenerLogPath(port) });
  });
  return sendJson(res, 200, { listeners: all });
}

function handleListenerWrite(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (!checkStrictRateLimit(req)) return sendTooManyRequests(res);
  readBody(req).then((body) => {
    const port = parsePort(body.port);
    if (!port) return sendJson(res, 400, { error: 'porta invalida' });
    const entry = activeListeners.get(port);
    if (!entry) return sendJson(res, 404, { error: 'nenhum listener ativo nessa porta' });
    if (!entry.proc.stdin || entry.proc.stdin.destroyed) {
      return sendJson(res, 409, { error: 'stdin do listener não disponível (use socat ou pwncat para pty interativo)' });
    }
    const data = typeof body.data === 'string' ? body.data.slice(0, 65536) : '';
    try {
      entry.proc.stdin.write(data);
    } catch (e) {
      return sendJson(res, 500, { error: `falha ao escrever no stdin: ${e.message}` });
    }
    resetListenerTimeout(port);
    return sendJson(res, 200, { ok: true, bytes: Buffer.byteLength(data) });
  }).catch((e) => sendBodyError(res, e));
}

function handleListenerEvents(req, res, port) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  const entry = activeListeners.get(port);
  if (!entry) return sendJson(res, 404, { error: 'nenhum listener ativo nessa porta' });

  // Verificar limite ANTES de abrir a resposta SSE — não é possível mudar status após writeHead.
  if (entry.clients.length >= MAX_SSE_CLIENTS)
    return sendJson(res, 429, { error: 'limite de clientes SSE atingido para esta porta' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(':\n\n');

  entry.output.forEach((line) => {
    res.write(`event: data\ndata: ${JSON.stringify({ line })}\n\n`);
  });

  entry.clients.push(res);
  req.on('close', () => {
    const idx = entry.clients.indexOf(res);
    if (idx >= 0) entry.clients.splice(idx, 1);
  });
}

// ─── msfvenom ─────────────────────────────────────────────────────────────────

const SAFE_PAYLOAD    = /^[a-zA-Z0-9/_-]{1,100}$/;
const SAFE_FORMAT     = /^[a-zA-Z0-9_-]{1,20}$/;
// Aceita hostname/IPv4 ou IPv6 entre colchetes: [::1], [2001:db8::1]
const SAFE_HOST       = /^(?:[a-zA-Z0-9._-]{1,64}|\[[\da-fA-F:]{3,45}\])$/;
const SAFE_EXTRA_TOKEN = /^[A-Z_][A-Z0-9_]{0,31}=[^\s]{1,128}$/;

function handleMsfvenom(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (!checkStrictRateLimit(req)) return sendTooManyRequests(res);
  readBody(req).then((body) => {
    const { payload, lhost, lport, format, extras } = body;

    if (!payload || !SAFE_PAYLOAD.test(payload))
      return sendJson(res, 400, { error: 'payload invalido' });
    if (!lhost || !SAFE_HOST.test(lhost))
      return sendJson(res, 400, { error: 'lhost invalido' });
    const port = parsePort(lport);
    if (!port) return sendJson(res, 400, { error: 'lport invalido' });
    if (format && !SAFE_FORMAT.test(format))
      return sendJson(res, 400, { error: 'format invalido' });

    const extraTokens = extras ? String(extras).trim().split(/\s+/).filter(Boolean) : [];
    for (const tok of extraTokens) {
      if (!SAFE_EXTRA_TOKEN.test(tok))
        return sendJson(res, 400, { error: `extras invalido: "${tok}" — use formato CHAVE=VALOR` });
    }

    const args = ['-p', payload, `LHOST=${lhost}`, `LPORT=${String(port)}`];
    if (format) args.push('-f', format);
    extraTokens.forEach((s) => args.push(s));
    args.push('--platform', 'auto');

    execFile('msfvenom', args, { maxBuffer: 8 * 1024 * 1024, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) {
        // stderr pode conter caminhos internos e versões — logado no servidor, não exposto ao cliente
        process.stderr.write(`[msfvenom] ${err.message}\n${stderr.slice(0, 500)}\n`);
        return sendJson(res, 500, { error: 'msfvenom falhou — verifique o log do servidor' });
      }
      const isBinary = format && ['exe', 'elf', 'macho', 'dll', 'raw'].includes(format);
      if (isBinary) return sendJson(res, 200, { base64: Buffer.from(stdout, 'binary').toString('base64'), format });
      // Trunca output texto a 512 KB para evitar resposta JSON excessivamente grande.
      const TEXT_LIMIT = 512 * 1024;
      const out = stdout.length > TEXT_LIMIT ? stdout.slice(0, TEXT_LIMIT) + '\n[truncado]' : stdout;
      return sendJson(res, 200, { output: out, format });
    });
  }).catch((e) => sendBodyError(res, e));
}

// ─── Metasploit RPC ───────────────────────────────────────────────────────────

let msfClient = null;
let msfConnecting = false;

async function msfGuard() {
  if (!msfClient || !msfClient.token) throw new Error('não conectado ao msfrpcd');
  return msfClient;
}

function parseMsfId(raw) {
  const s = String(raw || '');
  return /^\d{1,10}$/.test(s) ? s : null;
}

function handleMsfConnect(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (msfConnecting) return sendJson(res, 409, { error: 'conexão com msfrpcd já em andamento' });
  readBody(req).then(async (body) => {
    if (msfConnecting) return sendJson(res, 409, { error: 'conexão já em andamento' });
    msfConnecting = true;
    const host = /^[a-zA-Z0-9._-]{1,64}$/.test(body.host || '') ? body.host : '127.0.0.1';
    const port = parsePort(body.port) || 55553;
    const user = typeof body.user === 'string' ? body.user.slice(0, 64) : 'msf';
    const pass = typeof body.pass === 'string' ? body.pass.slice(0, 128) : '';
    const ssl  = !!body.ssl;
    const rejectUnauthorized = body.rejectUnauthorized !== undefined ? !!body.rejectUnauthorized : undefined;

    if (msfClient) { try { await msfClient.logout(); } catch (_) {} }
    const candidate = new MsfRpc({ host, port, ssl, rejectUnauthorized });
    try {
      await candidate.login(user, pass);
      const ver = await candidate.version();
      msfClient = candidate;
      msfConnecting = false;
      return sendJson(res, 200, { connected: true, ...ver });
    } catch (e) {
      msfConnecting = false;
      return sendJson(res, 401, { error: e.message });
    }
  }).catch((e) => { msfConnecting = false; sendBodyError(res, e); });
}

function handleMsfDisconnect(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (msfClient) { msfClient.logout().catch(() => {}); msfClient = null; }
  return sendJson(res, 200, { disconnected: true });
}

function handleMsfStatus(req, res) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (!msfClient || !msfClient.token) return sendJson(res, 200, { connected: false });
  msfClient.version()
    .then((v) => sendJson(res, 200, { connected: true, ...v }))
    .catch(() => sendJson(res, 200, { connected: false }));
}

function handleMsfSessions(req, res) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  msfGuard().then((c) => c.sessions()).then((s) => sendJson(res, 200, { sessions: s }))
    .catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfSessionRead(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de sessão inválido' });
    const c = await msfGuard();
    const data = await c.sessionRead(id);
    return sendJson(res, 200, { data });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfSessionWrite(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de sessão inválido' });
    const c = await msfGuard();
    if (typeof body.data !== 'string') throw new Error('data deve ser string');
    await c.sessionWrite(id, body.data.slice(0, 65536));
    return sendJson(res, 200, { ok: true });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfSessionStop(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de sessão inválido' });
    const c = await msfGuard();
    await c.sessionStop(id);
    return sendJson(res, 200, { ok: true });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfJobs(req, res) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  msfGuard().then((c) => c.jobs()).then((j) => sendJson(res, 200, { jobs: j }))
    .catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfJobStop(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de job inválido' });
    const c = await msfGuard();
    await c.jobStop(id);
    return sendJson(res, 200, { ok: true });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfModuleRun(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const c = await msfGuard();
    const type = /^[a-z]+$/.test(body.type || '') ? body.type : 'auxiliary';
    const name = typeof body.name === 'string' ? body.name.slice(0, 200) : '';
    if (!name) throw new Error('name obrigatorio');
    const rawOpts = typeof body.options === 'object' && body.options ? body.options : {};
    // Achata para um nível: apenas chaves string com valores escalares aceitos pelo MSF.
    const opts = {};
    for (const [k, v] of Object.entries(rawOpts)) {
      if (typeof k === 'string' && k.length <= 64 &&
          (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
        opts[k.slice(0, 64)] = typeof v === 'string' ? v.slice(0, 512) : v;
      }
    }
    const result = await c.moduleRun(type, name, opts);
    return sendJson(res, 200, result);
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfModuleSearch(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const c = await msfGuard();
    const q = typeof body.q === 'string' ? body.q.slice(0, 200) : '';
    const results = await c.moduleSearch(q);
    return sendJson(res, 200, { results });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfModuleOptions(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const c = await msfGuard();
    const type = /^[a-z]+$/.test(body.type || '') ? body.type : 'auxiliary';
    const name = typeof body.name === 'string' ? body.name.slice(0, 200) : '';
    if (!name) throw new Error('name obrigatorio');
    const opts = await c.moduleOptions(type, name);
    return sendJson(res, 200, { options: opts });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

// ─── Consoles MSF ─────────────────────────────────────────────────────────────

const msfConsoles = new Map(); // consoleId -> { id, clients[], lastActivityAt }

// Destrói consoles MSF inativos após CONSOLE_IDLE_MS.
// Remove do Map independente de msfClient estar conectado — evita leak de entradas órfãs.
setInterval(() => {
  const now = Date.now();
  for (const [id, con] of msfConsoles.entries()) {
    if (now - con.lastActivityAt > CONSOLE_IDLE_MS) {
      if (con._pollTimer) { clearInterval(con._pollTimer); con._pollTimer = null; }
      con.sseClients.forEach(c => { try { c.end(); } catch (_) {} });
      msfConsoles.delete(id);
      if (msfClient) msfClient.consoleDestroy(id).catch(() => {});
    }
  }
}, 5 * 60 * 1000).unref();

// Poller interno do console MSF para SSE: lê output do msfrpcd e empurra para clientes.
function startConsolePoller(id) {
  const con = msfConsoles.get(id);
  if (!con || con._pollTimer) return;

  async function doPoll() {
    const c = msfConsoles.get(id);
    if (!c) return;
    if (c.sseClients.length === 0) {
      clearInterval(c._pollTimer);
      c._pollTimer = null;
      return;
    }
    if (!msfClient) return;
    try {
      const r = await msfClient.consoleRead(id);
      if (r.data || r.prompt !== undefined) {
        const payload = JSON.stringify({ data: r.data || '', prompt: r.prompt || '', busy: !!r.busy });
        const msg = `event: data\ndata: ${payload}\n\n`;
        c.sseClients = c.sseClients.filter(s => !s.writableEnded);
        c.sseClients.forEach(s => { try { s.write(msg); } catch (_) {} });
        c.lastActivityAt = Date.now();
      }
    } catch (_) {}
  }

  con._pollTimer = setInterval(doPoll, 300);
}

function handleMsfConsoleEvents(req, res, id) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  const con = msfConsoles.get(id);
  if (!con) return sendJson(res, 404, { error: 'console não encontrado' });

  if (con.sseClients.length >= MAX_SSE_CLIENTS)
    return sendJson(res, 429, { error: 'limite de clientes SSE atingido para este console' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(':\n\n');

  con.sseClients.push(res);
  startConsolePoller(id);

  req.on('close', () => {
    const idx = con.sseClients.indexOf(res);
    if (idx >= 0) con.sseClients.splice(idx, 1);
    if (con.sseClients.length === 0 && con._pollTimer) {
      clearInterval(con._pollTimer);
      con._pollTimer = null;
    }
  });
}

function handleMsfConsoleCreate(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  if (msfConsoles.size >= MAX_MSF_CONSOLES)
    return sendJson(res, 429, { error: `limite de ${MAX_MSF_CONSOLES} consoles MSF atingido` });
  msfGuard().then(async (c) => {
    const id = await c.consoleCreate();
    msfConsoles.set(id, { id, clients: [], sseClients: [], _pollTimer: null, lastActivityAt: Date.now() });
    return sendJson(res, 200, { id });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfConsoleWrite(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de console inválido' });
    const c = await msfGuard();
    const data = typeof body.data === 'string' ? body.data.slice(0, 65536) : '';
    await c.consoleWrite(id, data);
    const con = msfConsoles.get(id);
    if (con) con.lastActivityAt = Date.now();
    return sendJson(res, 200, { ok: true });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfConsoleRead(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de console inválido' });
    const c = await msfGuard();
    const r = await c.consoleRead(id);
    const con = msfConsoles.get(id);
    if (con) con.lastActivityAt = Date.now();
    return sendJson(res, 200, r);
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfConsoleDestroy(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de console inválido' });
    const con = msfConsoles.get(id);
    if (con) {
      if (con._pollTimer) { clearInterval(con._pollTimer); con._pollTimer = null; }
      con.sseClients.forEach(s => { try { s.end(); } catch (_) {} });
    }
    msfConsoles.delete(id);
    const c = await msfGuard();
    await c.consoleDestroy(id);
    return sendJson(res, 200, { ok: true });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

// ─── Router principal ─────────────────────────────────────────────────────────

function createServer(tlsOptions) {
  const handler = (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (_) {
      res.writeHead(400, securityHeaders());
      return res.end('400 - Bad Request');
    }

    // Rate limit para todos os endpoints /api/*
    if (url.pathname.startsWith('/api/') && !checkRateLimit(req)) {
      return sendTooManyRequests(res);
    }

    // Ping simples sem autenticação — usado pelo front-end para verificar conectividade.
    if (url.pathname === '/api/ping') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      return sendJson(res, 200, { ok: true, ts: Date.now() });
    }

    if (url.pathname === '/api/data') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      if (!checkToken(req)) return sendUnauthorized(res);
      try { return sendJson(res, 200, loadData()); }
      catch (e) { return sendJson(res, 500, { error: String(e && e.message ? e.message : e) }); }
    }

    if (url.pathname === '/api/ips') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      if (!checkToken(req)) return sendUnauthorized(res);
      try { return sendJson(res, 200, { ips: listLocalIps() }); }
      catch (e) { return sendJson(res, 500, { error: String(e && e.message ? e.message : e) }); }
    }

    if (url.pathname === '/api/listener/start')  return handleListenerStart(req, res);
    if (url.pathname === '/api/listener/stop')   return handleListenerStop(req, res);
    if (url.pathname === '/api/listener/status') return handleListenerStatus(req, res);
    if (url.pathname === '/api/listener/write')  return handleListenerWrite(req, res);

    const evMatch = url.pathname.match(/^\/api\/listener\/events\/(\d+)$/);
    if (evMatch) {
      const port = parsePort(evMatch[1]);
      if (!port) return sendJson(res, 400, { error: 'porta invalida' });
      return handleListenerEvents(req, res, port);
    }

    if (url.pathname === '/api/msfvenom') return handleMsfvenom(req, res);

    if (url.pathname === '/api/msf/connect')         return handleMsfConnect(req, res);
    if (url.pathname === '/api/msf/disconnect')      return handleMsfDisconnect(req, res);
    if (url.pathname === '/api/msf/status')          return handleMsfStatus(req, res);
    if (url.pathname === '/api/msf/sessions')        return handleMsfSessions(req, res);
    if (url.pathname === '/api/msf/session/read')    return handleMsfSessionRead(req, res);
    if (url.pathname === '/api/msf/session/write')   return handleMsfSessionWrite(req, res);
    if (url.pathname === '/api/msf/session/stop')    return handleMsfSessionStop(req, res);
    if (url.pathname === '/api/msf/jobs')            return handleMsfJobs(req, res);
    if (url.pathname === '/api/msf/job/stop')        return handleMsfJobStop(req, res);
    if (url.pathname === '/api/msf/module/run')      return handleMsfModuleRun(req, res);
    if (url.pathname === '/api/msf/module/search')   return handleMsfModuleSearch(req, res);
    if (url.pathname === '/api/msf/module/options')  return handleMsfModuleOptions(req, res);
    if (url.pathname === '/api/msf/console/create')  return handleMsfConsoleCreate(req, res);
    if (url.pathname === '/api/msf/console/write')   return handleMsfConsoleWrite(req, res);
    if (url.pathname === '/api/msf/console/read')    return handleMsfConsoleRead(req, res);
    if (url.pathname === '/api/msf/console/destroy') return handleMsfConsoleDestroy(req, res);

    const consoleEvMatch = url.pathname.match(/^\/api\/msf\/console\/events\/(\d{1,10})$/);
    if (consoleEvMatch) return handleMsfConsoleEvents(req, res, consoleEvMatch[1]);

    return serveStatic(req, res, url.pathname);
  };
  return tlsOptions ? https.createServer(tlsOptions, handler) : http.createServer(handler);
}

function shutdownListeners() {
  for (const [port, entry] of activeListeners) {
    clearTimeout(entry._timeoutId);
    try { entry.proc.kill('SIGTERM'); } catch (_) {}
    if (entry.logStream) { try { entry.logStream.end(); } catch (_) {} }
    entry.clients.forEach(r => { try { r.end(); } catch (_) {} });
  }
  activeListeners.clear();
}

module.exports = { createServer, loadData, listLocalIps, activeListeners, parsePort, SESSION_TOKEN, listenerLogPath, rateLimits, rateStrictLimits, RATE_MAX, RATE_STRICT_MAX, RATE_STRICT_WINDOW_MS, MAX_LISTENERS, MAX_MSF_CONSOLES, MAX_SSE_CLIENTS, handleListenerWrite, shutdownListeners };
