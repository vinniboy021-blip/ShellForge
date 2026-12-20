'use strict';

/**
 * Testes funcionais contra o servidor HTTP real.
 * Cada grupo cria uma instância nova do servidor para evitar interferência de rate limit.
 */

const test   = require('node:test');
const assert = require('node:assert/strict');
const {
  createServer, SESSION_TOKEN,
  rateLimits, rateStrictLimits
} = require('../server.js');

function withServer(fn) {
  return async () => {
    const server = createServer();
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    rateLimits.clear();
    rateStrictLimits.clear();
    try {
      await fn(base, SESSION_TOKEN);
    } finally {
      await new Promise(r => server.close(r));
    }
  };
}

// ── Arquivos estáticos ────────────────────────────────────────────────────────

test('GET / retorna 200 e HTML', withServer(async (base) => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
}));

test('GET /app.js retorna 200', withServer(async (base) => {
  const r = await fetch(`${base}/app.js`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /javascript/);
}));

test('GET /style.css retorna 200', withServer(async (base) => {
  const r = await fetch(`${base}/style.css`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/css/);
}));

test('GET /data.json retorna 404 (não servido diretamente)', withServer(async (base) => {
  const r = await fetch(`${base}/data.json`);
  assert.equal(r.status, 404);
}));

test('GET /server.js retorna 404 (não está em public/)', withServer(async (base) => {
  const r = await fetch(`${base}/server.js`);
  assert.equal(r.status, 404);
}));

test('PUT em arquivo estático retorna 405', withServer(async (base) => {
  const r = await fetch(`${base}/index.html`, { method: 'PUT' });
  assert.equal(r.status, 405);
  assert.ok(r.headers.get('allow'), 'header Allow ausente');
}));

test('DELETE em arquivo estático retorna 405', withServer(async (base) => {
  const r = await fetch(`${base}/style.css`, { method: 'DELETE' });
  assert.equal(r.status, 405);
}));

// ── Headers de segurança ──────────────────────────────────────────────────────

test('GET / tem todos os headers de segurança', withServer(async (base) => {
  const r = await fetch(`${base}/`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.ok(!r.headers.get('content-security-policy').includes('unsafe-inline'), 'CSP tem unsafe-inline');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(r.headers.get('permissions-policy'), 'Permissions-Policy ausente');
}));

test('Cookie sf_token tem HttpOnly, SameSite=Strict, Max-Age', withServer(async (base, token) => {
  const r = await fetch(`${base}/`);
  const cookie = r.headers.get('set-cookie') || '';
  assert.ok(cookie.includes(`sf_token=${token}`));
  assert.ok(cookie.toLowerCase().includes('httponly'));
  assert.ok(cookie.toLowerCase().includes('samesite=strict'));
  assert.ok(cookie.toLowerCase().includes('max-age='));
}));

test('Token não aparece no body HTML', withServer(async (base, token) => {
  const r = await fetch(`${base}/`);
  const html = await r.text();
  assert.ok(!html.includes('data-sf-token='), 'data-sf-token no HTML');
  assert.ok(!html.includes(token), 'TOKEN vazado no HTML');
}));

// ── Autenticação ──────────────────────────────────────────────────────────────

test('GET /api/data sem token → 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/data`);
  assert.equal(r.status, 401);
  const b = await r.json();
  assert.ok(b.error);
}));

test('GET /api/data token errado → 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/data`, { headers: { 'X-ShellForge-Token': 'invalid' } });
  assert.equal(r.status, 401);
}));

test('GET /api/data token via header → 200', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/data`, { headers: { 'X-ShellForge-Token': token } });
  assert.equal(r.status, 200);
}));

test('GET /api/data token via cookie → 200', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/data`, { headers: { Cookie: `sf_token=${token}` } });
  assert.equal(r.status, 200);
}));

test('GET /api/data cookie errado → 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/data`, { headers: { Cookie: 'sf_token=wrong123' } });
  assert.equal(r.status, 401);
}));

test('GET /api/ping sem autenticação → 200', withServer(async (base) => {
  const r = await fetch(`${base}/api/ping`);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.ok, true);
  assert.ok(typeof b.ts === 'number');
}));

test('POST /api/ping → 405', withServer(async (base) => {
  const r = await fetch(`${base}/api/ping`, { method: 'POST' });
  assert.equal(r.status, 405);
}));

test('POST /api/data → 405', withServer(async (base) => {
  const r = await fetch(`${base}/api/data`, { method: 'POST' });
  assert.equal(r.status, 405);
}));

// ── /api/data conteúdo ────────────────────────────────────────────────────────

test('/api/data retorna estrutura completa', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/data`, { headers: { 'X-ShellForge-Token': token } });
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.ok(Array.isArray(b.reverseShellCommands) && b.reverseShellCommands.length > 0, 'reverseShellCommands vazio');
  assert.ok(Array.isArray(b.listenerCommands)     && b.listenerCommands.length > 0,     'listenerCommands vazio');
  assert.ok(Array.isArray(b.shells)               && b.shells.length > 0,               'shells vazio');
}));

// ── /api/ips ──────────────────────────────────────────────────────────────────

test('/api/ips retorna array de IPs', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/ips`, { headers: { 'X-ShellForge-Token': token } });
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.ok(Array.isArray(b.ips));
}));

test('/api/ips sem token → 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/ips`);
  assert.equal(r.status, 401);
}));

// ── msfvenom validação ────────────────────────────────────────────────────────

test('msfvenom sem token → 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(r.status, 401);
}));

test('msfvenom payload inválido → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ payload: '../../../etc/passwd', lhost: '10.0.0.1', lport: 4444 })
  });
  assert.equal(r.status, 400);
  const b = await r.json();
  assert.match(b.error, /payload/);
}));

test('msfvenom lhost com porta embutida → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ payload: 'linux/x86/shell_reverse_tcp', lhost: '10.0.0.1:5555', lport: 4444 })
  });
  assert.equal(r.status, 400);
  const b = await r.json();
  assert.match(b.error, /lhost/);
}));

test('msfvenom lport inválida → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ payload: 'linux/x86/shell_reverse_tcp', lhost: '10.0.0.1', lport: 99999 })
  });
  assert.equal(r.status, 400);
  const b = await r.json();
  assert.match(b.error, /lport/);
}));

test('msfvenom extras inválido → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ payload: 'linux/x86/shell_reverse_tcp', lhost: '10.0.0.1', lport: 4444, extras: '--out /etc/evil' })
  });
  assert.equal(r.status, 400);
  const b = await r.json();
  assert.match(b.error, /extras/);
}));

test('msfvenom body > 4096 → 413', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ payload: 'x'.repeat(5000) })
  });
  assert.equal(r.status, 413);
}));

// ── Listener ciclo de vida ────────────────────────────────────────────────────

test('listener/start sem token → 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/listener/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"port":19990}'
  });
  assert.equal(r.status, 401);
}));

test('listener/start porta inválida → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/listener/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ port: 99999 })
  });
  assert.equal(r.status, 400);
}));

test('listener/start porta zero → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/listener/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ port: 0 })
  });
  assert.equal(r.status, 400);
}));

test('listener ciclo completo: start → status → stop → status vazio', withServer(async (base, token) => {
  const auth = { 'Content-Type': 'application/json', 'X-ShellForge-Token': token };

  // start
  const start = await fetch(`${base}/api/listener/start`, {
    method: 'POST', headers: auth, body: JSON.stringify({ port: 19990, type: 'nc' })
  });
  assert.equal(start.status, 200);
  const startBody = await start.json();
  assert.ok(startBody.pid != null, 'pid ausente na resposta de start');
  assert.equal(startBody.port, 19990);

  // status com listener ativo
  const status1 = await fetch(`${base}/api/listener/status`, { headers: auth });
  assert.equal(status1.status, 200);
  const st1 = await status1.json();
  assert.ok(st1.listeners.some(l => l.port === 19990), 'listener não listado no status');

  // duplicado
  const dup = await fetch(`${base}/api/listener/start`, {
    method: 'POST', headers: auth, body: JSON.stringify({ port: 19990 })
  });
  assert.equal(dup.status, 409);

  // stop
  const stop = await fetch(`${base}/api/listener/stop`, {
    method: 'POST', headers: auth, body: JSON.stringify({ port: 19990 })
  });
  assert.equal(stop.status, 200);

  // aguarda processo fechar
  await new Promise(r => setTimeout(r, 300));

  // status vazio
  const status2 = await fetch(`${base}/api/listener/status`, { headers: auth });
  const st2 = await status2.json();
  assert.ok(!st2.listeners.some(l => l.port === 19990), 'listener ainda listado após stop');

  // stop de porta inexistente
  const noListener = await fetch(`${base}/api/listener/stop`, {
    method: 'POST', headers: auth, body: JSON.stringify({ port: 19990 })
  });
  assert.equal(noListener.status, 404);
}));

// ── MSF IDs inválidos ─────────────────────────────────────────────────────────

test('msf/session/read id path traversal → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msf/session/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ id: '../etc/passwd' })
  });
  assert.equal(r.status, 400);
  const b = await r.json();
  assert.match(b.error, /inválido/);
}));

test('msf/session/write id inválido → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msf/session/write`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ id: 'evil;rm -rf /', data: 'x' })
  });
  assert.equal(r.status, 400);
}));

test('msf/console/write id inválido → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msf/console/write`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ id: 'evil;rm -rf /', data: 'cmd' })
  });
  assert.equal(r.status, 400);
}));

test('msf/job/stop id inválido → 400', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msf/job/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ id: '../x' })
  });
  assert.equal(r.status, 400);
}));

// ── Rate limit global ─────────────────────────────────────────────────────────

test('rate limit global retorna 429 ao esgotar', withServer(async (base) => {
  const { RATE_MAX } = require('../server.js');
  rateLimits.clear();
  for (let i = 0; i < RATE_MAX; i++) await fetch(`${base}/api/ping`);
  const r = await fetch(`${base}/api/ping`);
  assert.equal(r.status, 429);
  rateLimits.clear();
}));

// ── Rate limit estrito ────────────────────────────────────────────────────────

test('rate limit estrito em /api/listener/start retorna 429', withServer(async (base, token) => {
  const { RATE_STRICT_MAX } = require('../server.js');
  rateStrictLimits.clear();
  for (let i = 0; i < RATE_STRICT_MAX; i++) {
    await fetch(`${base}/api/listener/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
      body: JSON.stringify({ port: 99999 })
    });
  }
  const r = await fetch(`${base}/api/listener/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ port: 99999 })
  });
  assert.equal(r.status, 429);
  rateStrictLimits.clear();
}));

test('rate limit estrito em /api/msfvenom retorna 429', withServer(async (base, token) => {
  const { RATE_STRICT_MAX } = require('../server.js');
  rateStrictLimits.clear();
  // Usa payload inválido (retorna 400 imediatamente sem invocar msfvenom)
  // para esgotar o rate limit estrito rapidamente.
  for (let i = 0; i < RATE_STRICT_MAX; i++) {
    await fetch(`${base}/api/msfvenom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
      body: JSON.stringify({ payload: '../invalid', lhost: '10.0.0.1', lport: 4444 })
    });
  }
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ payload: '../invalid', lhost: '10.0.0.1', lport: 4444 })
  });
  assert.equal(r.status, 429);
  rateStrictLimits.clear();
}));

// ── SSE: limite de clientes verificado ANTES do writeHead (A1) ───────────────

test('SSE: 429 retornado antes de abrir stream quando limite atingido', withServer(async (base, token) => {
  const auth = { 'X-ShellForge-Token': token };

  // Inicia um listener real
  await fetch(`${base}/api/listener/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ port: 19985, type: 'nc' })
  });

  const { MAX_SSE_CLIENTS } = require('../server.js');

  // Abre MAX_SSE_CLIENTS conexões SSE (não aguarda — apenas inicia)
  const controllers = [];
  for (let i = 0; i < MAX_SSE_CLIENTS; i++) {
    const ctrl = new AbortController();
    controllers.push(ctrl);
    fetch(`${base}/api/listener/events/19985`, { headers: auth, signal: ctrl.signal }).catch(() => {});
  }
  // Dá tempo para as conexões se estabelecerem
  await new Promise(r => setTimeout(r, 100));

  // A próxima deve receber 429 com JSON — NÃO um stream SSE
  const over = await fetch(`${base}/api/listener/events/19985`, { headers: auth });
  assert.equal(over.status, 429, 'esperado 429 ao exceder MAX_SSE_CLIENTS');
  const body = await over.json();
  assert.ok(body.error, 'body deve ter campo error');

  // Limpa
  controllers.forEach(c => c.abort());
  await fetch(`${base}/api/listener/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ port: 19985 })
  });
}));

// ── module/run: options profundas sanitizadas (A2) ────────────────────────────

test('msf/module/run options profundamente aninhadas retorna 500 (não stack overflow)', withServer(async (base, token) => {
  // Sem msfClient conectado → 500 "não conectado"; o importante é que não crasha
  // com um objeto JSON profundo no body
  function nest(depth) {
    return depth === 0 ? 'leaf' : { a: nest(depth - 1) };
  }
  const r = await fetch(`${base}/api/msf/module/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify({ type: 'auxiliary', name: 'scanner/portscan/tcp', options: nest(50) })
  });
  // 500 = não conectado ao MSF (esperado); o importante é não ser um crash
  assert.ok([400, 500].includes(r.status), `status inesperado: ${r.status}`);
  const b = await r.json();
  assert.ok(b.error, 'deve retornar erro JSON');
}));

// ── MSF connect race condition ────────────────────────────────────────────────

test('msf/connect simultâneo retorna 409 no segundo', withServer(async (base, token) => {
  const auth = { 'Content-Type': 'application/json', 'X-ShellForge-Token': token };
  const body = JSON.stringify({ host: '127.0.0.1', port: 55553, user: 'msf', pass: 'test' });
  // Dispara dois connects simultâneos — um deve retornar 409
  const [r1, r2] = await Promise.all([
    fetch(`${base}/api/msf/connect`, { method: 'POST', headers: auth, body }),
    fetch(`${base}/api/msf/connect`, { method: 'POST', headers: auth, body })
  ]);
  const statuses = [r1.status, r2.status].sort();
  // Um retorna 409 (ou ambos: 401 se msfrpcd não instalado; mas um deve ser 409)
  assert.ok(
    statuses.includes(409) || statuses.every(s => s === 401),
    `esperado 409 em um dos connects, obtido ${statuses}`
  );
}));

// ── listener/write ────────────────────────────────────────────────────────────

test('POST /api/listener/write sem listener ativo retorna 404', withServer(async (base, token) => {
  const auth = { 'Content-Type': 'application/json', 'X-ShellForge-Token': token };
  const r = await fetch(`${base}/api/listener/write`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ port: 19988, data: 'whoami\n' })
  });
  assert.equal(r.status, 404);
}));

test('POST /api/listener/write porta inválida retorna 400', withServer(async (base, token) => {
  const auth = { 'Content-Type': 'application/json', 'X-ShellForge-Token': token };
  const r = await fetch(`${base}/api/listener/write`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ port: 'abc', data: 'cmd\n' })
  });
  assert.equal(r.status, 400);
}));

test('POST /api/listener/write sem autenticação retorna 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/listener/write`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ port: 4444, data: 'cmd\n' })
  });
  assert.equal(r.status, 401);
}));

// ── SAFE_HOST IPv6 ────────────────────────────────────────────────────────────

test('POST /api/msfvenom lhost IPv6 entre colchetes é aceito', withServer(async (base, token) => {
  const auth = { 'Content-Type': 'application/json', 'X-ShellForge-Token': token };
  // [::1] é IPv6 loopback em formato URL — validação deve passar (msfvenom pode falhar, mas não 400)
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ payload: 'linux/x64/shell_reverse_tcp', lhost: '[::1]', lport: 4444, format: 'elf' })
  });
  assert.notEqual(r.status, 400, 'IPv6 colchetes não deve retornar 400 de validação');
}));

test('POST /api/msfvenom lhost com porta ainda retorna 400', withServer(async (base, token) => {
  const auth = { 'Content-Type': 'application/json', 'X-ShellForge-Token': token };
  const r = await fetch(`${base}/api/msfvenom`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ payload: 'linux/x64/shell_reverse_tcp', lhost: '10.0.0.1:4444', lport: 4444 })
  });
  assert.equal(r.status, 400);
}));

// ── MSF console SSE ───────────────────────────────────────────────────────────

test('GET /api/msf/console/events/:id sem console retorna 404', withServer(async (base, token) => {
  const r = await fetch(`${base}/api/msf/console/events/9999`, {
    headers: { 'X-ShellForge-Token': token }
  });
  assert.equal(r.status, 404);
}));

test('GET /api/msf/console/events/:id sem auth retorna 401', withServer(async (base) => {
  const r = await fetch(`${base}/api/msf/console/events/1`);
  assert.equal(r.status, 401);
}));

// ── createServer com TLS ──────────────────────────────────────────────────────

test('createServer aceita tlsOptions nulo e retorna servidor HTTP', withServer(async (base, token) => {
  // withServer já usa createServer() sem TLS — apenas verificar que /api/ping responde
  const r = await fetch(`${base}/api/ping`);
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.ok(j.ok);
}));
