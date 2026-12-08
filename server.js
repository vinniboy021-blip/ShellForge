#!/usr/bin/env node
'use strict';

/**
 * ShellForge - servidor HTTP minimalista (sem dependências externas)
 * Serve uma interface web em estilo terminal para gerar reverse/bind
 * shells, payloads MSFVenom/HoaxShell e comandos de listener.
 *
 * Uso autorizado: pentest, CTF e labs de segurança próprios/contratados.
 */

const http = require('http');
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

// Cache em memoria do dataset - evita um readFileSync bloqueante a cada
// request em /api/data. Invalidado automaticamente se o arquivo mudar
// (ex: apos "node regenerate-data.js" com o servidor ja aberto).
let dataCache = null;

function loadData() {
  if (dataCache) return dataCache;
  dataCache = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  return dataCache;
}

try {
  fs.watch(DATA_PATH, { persistent: false }, () => {
    dataCache = null;
  });
} catch (_) {
  // ambientes sem suporte a fs.watch (raro) - cache so expira reiniciando o processo
}

function listLocalIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push({ iface: name, address: iface.address });
      }
    }
  }
  return ips;
}

function securityHeaders(extra) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'",
    'X-Frame-Options': 'DENY',
    ...extra
  };
}

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(
    statusCode,
    securityHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body)
    })
  );
  res.end(body);
}

function sendMethodNotAllowed(res, allow) {
  res.writeHead(
    405,
    securityHeaders({
      'Content-Type': 'text/plain; charset=utf-8',
      Allow: allow
    })
  );
  res.end('405 - Method Not Allowed');
}

function sendUnauthorized(res) {
  res.writeHead(401, securityHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  res.end(JSON.stringify({ error: 'token ausente ou inválido' }));
}

// Verifica o token de sessão no header X-ShellForge-Token.
// Rotas de leitura estática e /api/token são isentas.
function checkToken(req) {
  return req.headers['x-shellforge-token'] === SESSION_TOKEN;
}

function serveStatic(req, res, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendMethodNotAllowed(res, 'GET, HEAD');
  }

  let filePath = urlPath === '/' ? '/index.html' : urlPath;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, filePath);

  // Checagem robusta contra path traversal: fullPath precisa ser o proprio
  // PUBLIC_DIR ou estar estritamente dentro dele (com separador de caminho),
  // nao apenas comecar com a mesma string (o que aceitaria um diretorio
  // irmao tipo "public-evil" que colide no prefixo).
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
    res.writeHead(
      200,
      securityHeaders({
        'Content-Type': MIME[ext] || 'application/octet-stream',
        // conteudo estatico pode ser atualizado durante o desenvolvimento;
        // evita que o navegador sirva uma versao cacheada desatualizada.
        'Cache-Control': 'no-cache'
      })
    );
    res.end(req.method === 'HEAD' ? undefined : content);
  });
}

// -----------------------------------------------------------------
// Listeners em andamento: Map<port, { proc, output[], clients[] }>
// -----------------------------------------------------------------
const activeListeners = new Map();

// Sanitiza e valida porta (1-65535, inteiro)
function parsePort(raw) {
  const n = parseInt(String(raw || ''), 10);
  if (!Number.isFinite(n) || n < 1 || n > 65535) return null;
  return n;
}

// Monta argumentos para o comando de listener sem passar via shell
function buildListenerArgs(type, port) {
  const p = String(port);
  const cmds = {
    nc:     ['nc', ['-lvnp', p]],
    ncat:   ['ncat', ['-lvnp', p]],
    socat:  ['socat', [`TCP-LISTEN:${p},reuseaddr,fork`, 'EXEC:/bin/bash,pty,stderr,setsid,sigint,sane']],
    rlwrap: ['rlwrap', ['nc', '-lvnp', p]],
    pwncat: ['pwncat-cs', ['-lp', p]]
  };
  return cmds[type] || null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4096) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (_e) {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// SSE: envia evento para todos os clientes daquele listener
function broadcast(port, event, data) {
  const entry = activeListeners.get(port);
  if (!entry) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  entry.clients.forEach((res) => {
    try { res.write(msg); } catch (_) { /* cliente ja desconectado */ }
  });
}

function handleListenerStart(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then((body) => {
    const port = parsePort(body.port);
    if (!port) return sendJson(res, 400, { error: 'porta invalida' });

    const type = /^[a-z_-]{1,16}$/.test(body.type || '') ? body.type : 'nc';
    if (activeListeners.has(port)) return sendJson(res, 409, { error: 'listener ja ativo nessa porta' });
    if (activeListeners.size >= MAX_LISTENERS)
      return sendJson(res, 429, { error: `limite de ${MAX_LISTENERS} listeners simultâneos atingido` });

    const pair = buildListenerArgs(type, port);
    if (!pair) return sendJson(res, 400, { error: 'tipo de listener desconhecido' });

    const [cmd, args] = pair;
    let proc;
    try {
      proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return sendJson(res, 500, { error: `falha ao iniciar: ${e.message}` });
    }

    const entry = { proc, pid: proc.pid, output: [], clients: [], startedAt: Date.now() };
    activeListeners.set(port, entry);

    const onData = (chunk) => {
      const line = chunk.toString();
      entry.output.push(line);
      if (entry.output.length > 200) entry.output.shift();
      broadcast(port, 'data', { line });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);

    proc.on('close', (code) => {
      broadcast(port, 'close', { code });
      entry.clients.forEach((r) => { try { r.end(); } catch (_) {} });
      activeListeners.delete(port);
    });

    proc.on('error', (_err) => {
      broadcast(port, 'error', { message: _err.message });
      activeListeners.delete(port);
    });

    return sendJson(res, 200, { pid: proc.pid, port, type });
  }).catch((e) => sendJson(res, 400, { error: e.message }));
}

function handleListenerStop(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then((body) => {
    const port = parsePort(body.port);
    if (!port) return sendJson(res, 400, { error: 'porta invalida' });
    const entry = activeListeners.get(port);
    if (!entry) return sendJson(res, 404, { error: 'nenhum listener nessa porta' });
    try { entry.proc.kill('SIGTERM'); } catch (_) {}
    return sendJson(res, 200, { stopped: true, port });
  }).catch((e) => sendJson(res, 400, { error: e.message }));
}

function handleListenerStatus(req, res) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  const all = [];
  activeListeners.forEach((entry, port) => {
    all.push({ port, pid: entry.pid, startedAt: entry.startedAt });
  });
  return sendJson(res, 200, { listeners: all });
}

// SSE de saida de um listener especifico
function handleListenerEvents(req, res, port) {
  if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
  if (!checkToken(req)) return sendUnauthorized(res);
  const entry = activeListeners.get(port);
  if (!entry) return sendJson(res, 404, { error: 'nenhum listener ativo nessa porta' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(':\n\n'); // keep-alive inicial

  // replay do historico
  entry.output.forEach((line) => {
    res.write(`event: data\ndata: ${JSON.stringify({ line })}\n\n`);
  });

  entry.clients.push(res);
  req.on('close', () => {
    const idx = entry.clients.indexOf(res);
    if (idx >= 0) entry.clients.splice(idx, 1);
  });
}

// -----------------------------------------------------------------
// msfvenom via API (spawn sem shell, valida payload/format/lhost/lport)
// -----------------------------------------------------------------
const SAFE_PAYLOAD = /^[a-zA-Z0-9/_-]{1,100}$/;
const SAFE_FORMAT  = /^[a-zA-Z0-9_-]{1,20}$/;
const SAFE_HOST    = /^[a-zA-Z0-9._:-]{1,64}$/;
// Cada token de extras deve ser estritamente CHAVE=VALOR (sem flags arbitrárias)
const SAFE_EXTRA_TOKEN = /^[A-Z_][A-Z0-9_]{0,31}=[^\s]{1,128}$/;

function handleMsfvenom(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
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
    if (extraTokens.length) {
      extraTokens.forEach((s) => args.push(s));
    }
    args.push('--platform', 'auto');

    execFile('msfvenom', args, { maxBuffer: 8 * 1024 * 1024, timeout: 120000 }, (err, stdout, stderr) => {
      if (err) {
        return sendJson(res, 500, { error: err.message, stderr: stderr.slice(0, 2000) });
      }
      // se o formato produz binario, devolve em base64
      const isBinary = format && ['exe', 'elf', 'macho', 'dll', 'raw'].includes(format);
      if (isBinary) {
        return sendJson(res, 200, { base64: Buffer.from(stdout, 'binary').toString('base64'), format });
      }
      return sendJson(res, 200, { output: stdout, format });
    });
  }).catch((e) => sendJson(res, 400, { error: e.message }));
}

// -----------------------------------------------------------------
// Metasploit RPC — estado global (uma conexão por instância do servidor)
// -----------------------------------------------------------------
let msfClient = null;

async function msfGuard() {
  if (!msfClient || !msfClient.token) throw new Error('não conectado ao msfrpcd');
  return msfClient;
}

// Valida ID de sessão/console MSF: apenas dígitos, até 10 caracteres.
function parseMsfId(raw) {
  const s = String(raw || '');
  return /^\d{1,10}$/.test(s) ? s : null;
}

function handleMsfConnect(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const host = /^[a-zA-Z0-9._-]{1,64}$/.test(body.host || '') ? body.host : '127.0.0.1';
    const port = parsePort(body.port) || 55553;
    const user = typeof body.user === 'string' ? body.user.slice(0, 64) : 'msf';
    const pass = typeof body.pass === 'string' ? body.pass.slice(0, 128) : '';
    const ssl  = !!body.ssl;

    if (msfClient) {
      try { await msfClient.logout(); } catch (_) {}
    }
    // Para hosts remotos com SSL, valida o certificado por padrão.
    // O usuário pode forçar rejectUnauthorized=false explicitamente se necessário.
    const rejectUnauthorized = body.rejectUnauthorized !== undefined
      ? !!body.rejectUnauthorized
      : undefined; // deixa MsfRpc decidir pelo host
    msfClient = new MsfRpc({ host, port, ssl, rejectUnauthorized });
    try {
      await msfClient.login(user, pass);
      const ver = await msfClient.version();
      return sendJson(res, 200, { connected: true, ...ver });
    } catch (e) {
      msfClient = null;
      return sendJson(res, 401, { error: e.message });
    }
  }).catch((e) => sendJson(res, 400, { error: e.message }));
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
  msfClient.version().then((v) => sendJson(res, 200, { connected: true, ...v }))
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
    const opts = typeof body.options === 'object' && body.options ? body.options : {};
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

// Console MSF interativo (uma instancia por cliente via SSE)
const msfConsoles = new Map(); // consoleId -> { id, clients[] }

function handleMsfConsoleCreate(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  msfGuard().then(async (c) => {
    const id = await c.consoleCreate();
    msfConsoles.set(id, { id, clients: [] });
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
    return sendJson(res, 200, r);
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function handleMsfConsoleDestroy(req, res) {
  if (req.method !== 'POST') return sendMethodNotAllowed(res, 'POST');
  if (!checkToken(req)) return sendUnauthorized(res);
  readBody(req).then(async (body) => {
    const id = parseMsfId(body.id);
    if (!id) return sendJson(res, 400, { error: 'id de console inválido' });
    const c = await msfGuard();
    await c.consoleDestroy(id);
    msfConsoles.delete(id);
    return sendJson(res, 200, { ok: true });
  }).catch((e) => sendJson(res, 500, { error: e.message }));
}

function createServer() {
  return http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (_) {
      res.writeHead(400, securityHeaders());
      return res.end('400 - Bad Request');
    }

    // Rota especial: retorna o token para o front-end na primeira carga.
    // Apenas acessível via localhost (garantido pelo bind padrão em 127.0.0.1).
    if (url.pathname === '/api/token') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      return sendJson(res, 200, { token: SESSION_TOKEN });
    }

    if (url.pathname === '/api/data') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      if (!checkToken(req)) return sendUnauthorized(res);
      try {
        return sendJson(res, 200, loadData());
      } catch (e) {
        return sendJson(res, 500, { error: String(e && e.message ? e.message : e) });
      }
    }

    if (url.pathname === '/api/ips') {
      if (req.method !== 'GET') return sendMethodNotAllowed(res, 'GET');
      if (!checkToken(req)) return sendUnauthorized(res);
      try {
        return sendJson(res, 200, { ips: listLocalIps() });
      } catch (e) {
        return sendJson(res, 500, { error: String(e && e.message ? e.message : e) });
      }
    }

    if (url.pathname === '/api/listener/start') return handleListenerStart(req, res);
    if (url.pathname === '/api/listener/stop')  return handleListenerStop(req, res);
    if (url.pathname === '/api/listener/status') return handleListenerStatus(req, res);

    // SSE: /api/listener/events/:port
    const evMatch = url.pathname.match(/^\/api\/listener\/events\/(\d+)$/);
    if (evMatch) {
      const port = parsePort(evMatch[1]);
      if (!port) return sendJson(res, 400, { error: 'porta invalida' });
      return handleListenerEvents(req, res, port);
    }

    if (url.pathname === '/api/msfvenom') return handleMsfvenom(req, res);

    // Metasploit RPC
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

    return serveStatic(req, res, url.pathname);
  });
}

module.exports = { createServer, loadData, listLocalIps, activeListeners, parsePort, SESSION_TOKEN };
