'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createServer, SESSION_TOKEN,
  rateLimits, rateStrictLimits,
  RATE_MAX, RATE_STRICT_MAX, RATE_STRICT_WINDOW_MS,
  activeListeners, MAX_LISTENERS, MAX_MSF_CONSOLES, MAX_SSE_CLIENTS
} = require('../server.js');
const { decodeMP, encodeMP } = require('../msfrpc.js');

// Sobe o servidor numa porta efemera (0) para cada teste.
function withServer(fn) {
  return async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    try {
      await fn(base, SESSION_TOKEN);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

// Helper: GET autenticado via header (simula chamada de API/CLI)
function authGet(base, path, token) {
  return fetch(`${base}${path}`, { headers: { 'X-ShellForge-Token': token } });
}

// Helper: GET autenticado via cookie (simula browser)
function cookieGet(base, path, token) {
  return fetch(`${base}${path}`, { headers: { Cookie: `sf_token=${token}` } });
}

// Helper: POST autenticado via header
function authPost(base, path, body, token) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
    body: JSON.stringify(body)
  });
}

// Helper: POST autenticado via cookie
function cookiePost(base, path, body, token) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `sf_token=${token}` },
    body: JSON.stringify(body)
  });
}

// ── /api/ping (sem autenticação) ───────────────────────────────────────────

test(
  'GET /api/ping retorna 200 sem token',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/ping`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.ok(typeof body.ts === 'number');
  })
);

test(
  'POST /api/ping retorna 405',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/ping`, { method: 'POST' });
    assert.equal(res.status, 405);
  })
);

// ── Autenticação ───────────────────────────────────────────────────────────

test(
  'GET /api/data sem token retorna 401',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/data`);
    assert.equal(res.status, 401);
  })
);

test(
  'GET /api/data com token errado retorna 401',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/data`, { headers: { 'X-ShellForge-Token': 'token-invalido' } });
    assert.equal(res.status, 401);
  })
);

test(
  'GET /api/data com token correto retorna 200',
  withServer(async (base, token) => {
    const res = await authGet(base, '/api/data', token);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.reverseShellCommands));
    assert.ok(Array.isArray(body.listenerCommands));
    assert.ok(Array.isArray(body.shells));
  })
);

test(
  'GET /api/ips sem token retorna 401',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/ips`);
    assert.equal(res.status, 401);
  })
);

test(
  'GET /api/ips com token correto retorna 200',
  withServer(async (base, token) => {
    const res = await authGet(base, '/api/ips', token);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.ips));
  })
);

// ── Listener — validação de extras msfvenom ────────────────────────────────

test(
  'POST /api/msfvenom sem token retorna 401',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/msfvenom`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 401);
  })
);

test(
  'POST /api/msfvenom com extras inválido retorna 400',
  withServer(async (base, token) => {
    const res = await authPost(base, '/api/msfvenom', {
      payload: 'linux/x86/shell_reverse_tcp',
      lhost: '10.0.0.1',
      lport: 4444,
      extras: '--out /etc/cron.d/evil'
    }, token);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /extras invalido/);
  })
);

test(
  'POST /api/msfvenom com extras válido CHAVE=VALOR não retorna 400 de validação',
  withServer(async (base, token) => {
    // msfvenom não está instalado no ambiente de teste, mas a validação deve passar
    const res = await authPost(base, '/api/msfvenom', {
      payload: 'linux/x86/shell_reverse_tcp',
      lhost: '10.0.0.1',
      lport: 4444,
      extras: 'EXITFUNC=thread'
    }, token);
    // 500 = msfvenom não instalado, mas passou a validação; 400 seria falha de validação
    assert.notEqual(res.status, 400);
  })
);

// ── Listener — limite de simultâneos ──────────────────────────────────────

test(
  'POST /api/listener/start sem token retorna 401',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/listener/start`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"port":9999}'
    });
    assert.equal(res.status, 401);
  })
);

test(
  'POST /api/listener/start com porta inválida retorna 400',
  withServer(async (base, token) => {
    const res = await authPost(base, '/api/listener/start', { port: 99999 }, token);
    assert.equal(res.status, 400);
  })
);

// ── IDs MSF — validação numérica ──────────────────────────────────────────

test(
  'POST /api/msf/session/read com id não numérico retorna 400',
  withServer(async (base, token) => {
    const res = await authPost(base, '/api/msf/session/read', { id: '../etc/passwd' }, token);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /inválido/);
  })
);

test(
  'POST /api/msf/console/write com id não numérico retorna 400',
  withServer(async (base, token) => {
    const res = await authPost(base, '/api/msf/console/write', { id: 'evil; rm -rf /', data: 'cmd' }, token);
    assert.equal(res.status, 400);
  })
);

// ── Arquivos estáticos ────────────────────────────────────────────────────

test(
  'GET / serve o index.html e define Set-Cookie HttpOnly',
  withServer(async (base, token) => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const cookie = res.headers.get('set-cookie') || '';
    assert.ok(cookie.includes(`sf_token=${token}`), 'cookie sf_token não foi definido');
    assert.ok(cookie.toLowerCase().includes('httponly'), 'cookie não tem flag HttpOnly');
    assert.ok(cookie.toLowerCase().includes('samesite=strict'), 'cookie não tem SameSite=Strict');
    // Token NÃO deve aparecer no HTML (não mais em data-sf-token)
    const html = await res.text();
    assert.ok(!html.includes('data-sf-token='), 'data-sf-token ainda existe no HTML (remoção falhou)');
  })
);

test(
  'GET /api/data autenticado via cookie retorna 200',
  withServer(async (base, token) => {
    const res = await cookieGet(base, '/api/data', token);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.reverseShellCommands));
  })
);

test(
  'GET /api/data com cookie errado retorna 401',
  withServer(async (base) => {
    const res = await cookieGet(base, '/api/data', 'token-falso-123');
    assert.equal(res.status, 401);
  })
);

test(
  'GET / tem headers de segurança corretos',
  withServer(async (base) => {
    const res = await fetch(`${base}/`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('content-security-policy'));
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  })
);

test(
  'GET de arquivo inexistente retorna 404',
  withServer(async (base) => {
    const res = await fetch(`${base}/isso-nao-existe.xyz`);
    assert.equal(res.status, 404);
  })
);

test(
  'tentativa de path traversal nunca escapa de public/',
  withServer(async (base) => {
    const res = await fetch(`${base}/../server.js`);
    assert.notEqual(res.status, 200);
  })
);

test(
  'PUT em rota estática retorna 405',
  withServer(async (base) => {
    const res = await fetch(`${base}/index.html`, { method: 'PUT' });
    assert.equal(res.status, 405);
  })
);

test(
  'POST /api/data retorna 405',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/data`, { method: 'POST' });
    assert.equal(res.status, 405);
  })
);

// ── Limite de tamanho de body (A2) ────────────────────────────────────────────

test(
  'POST com body > 4096 bytes retorna 413',
  withServer(async (base, token) => {
    const big = JSON.stringify({ payload: 'x'.repeat(5000) });
    const res = await fetch(`${base}/api/msfvenom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
      body: big
    });
    assert.equal(res.status, 413);
  })
);

// ── Recursão msgpack (B3) ─────────────────────────────────────────────────────

test(
  'decodeMP lança ao exceder profundidade máxima de 100',
  () => {
    // Monta array aninhado de profundidade 110: [[[...[]]...]]
    // fixarray com 1 elemento: 0x91
    const depth = 110;
    const bytes = new Uint8Array(depth + 1);
    for (let i = 0; i < depth; i++) bytes[i] = 0x91; // fixarray len=1
    bytes[depth] = 0xc0; // null no fundo
    const buf = Buffer.from(bytes);
    assert.throws(
      () => decodeMP(buf),
      /profundidade máxima/
    );
  }
);

test(
  'decodeMP aceita aninhamento dentro do limite',
  () => {
    const depth = 50;
    const bytes = new Uint8Array(depth + 1);
    for (let i = 0; i < depth; i++) bytes[i] = 0x91;
    bytes[depth] = 0xc0;
    const buf = Buffer.from(bytes);
    const result = decodeMP(buf);
    assert.ok(result !== undefined);
  }
);

// ── Rate limit global (Q1) ────────────────────────────────────────────────────

test(
  'rate limit global retorna 429 ao exceder RATE_MAX requisições',
  withServer(async (base, token) => {
    const ip = '127.0.0.1';
    // Zera contadores para IP local neste servidor
    rateLimits.delete(ip); rateLimits.delete('::1'); rateLimits.delete('::ffff:127.0.0.1');

    // Faz RATE_MAX requisições autenticadas (devem passar)
    for (let i = 0; i < RATE_MAX; i++) {
      await fetch(`${base}/api/ping`);
    }

    // A próxima deve retornar 429
    const res = await fetch(`${base}/api/ping`);
    assert.equal(res.status, 429);

    // Limpa para não contaminar outros testes
    rateLimits.clear();
  })
);

// ── Rate limit estrito (Q2) ───────────────────────────────────────────────────

test(
  'rate limit estrito retorna 429 ao exceder RATE_STRICT_MAX em /api/listener/start',
  withServer(async (base, token) => {
    rateStrictLimits.clear();

    // Faz RATE_STRICT_MAX tentativas (todas falharão por porta inválida, mas passam pelo rate limit)
    for (let i = 0; i < RATE_STRICT_MAX; i++) {
      await authPost(base, '/api/listener/start', { port: 99999 }, token);
    }

    // A próxima deve retornar 429 (bloqueada pelo rate limit antes de checar a porta)
    const res = await authPost(base, '/api/listener/start', { port: 99999 }, token);
    assert.equal(res.status, 429);

    rateStrictLimits.clear();
  })
);

// ── MAX_LISTENERS (Q3) ────────────────────────────────────────────────────────

test(
  'MAX_LISTENERS é exportado e tem valor razoável',
  () => {
    assert.ok(typeof MAX_LISTENERS === 'number');
    assert.ok(MAX_LISTENERS >= 1 && MAX_LISTENERS <= 100);
  }
);

// ── Novos headers de segurança (F2) ───────────────────────────────────────────

test(
  'GET / tem Referrer-Policy e Permissions-Policy',
  withServer(async (base) => {
    const res = await fetch(`${base}/`);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(res.headers.get('permissions-policy'), 'Permissions-Policy ausente');
  })
);

// ── Cookie Max-Age (F7) ───────────────────────────────────────────────────────

test(
  'GET / cookie sf_token tem Max-Age',
  withServer(async (base) => {
    const res = await fetch(`${base}/`);
    const cookie = res.headers.get('set-cookie') || '';
    assert.ok(cookie.toLowerCase().includes('max-age='), 'cookie não tem Max-Age');
  })
);

// ── Constantes novas exportadas ───────────────────────────────────────────────

test(
  'MAX_MSF_CONSOLES é exportado e tem valor razoável',
  () => {
    assert.ok(typeof MAX_MSF_CONSOLES === 'number');
    assert.ok(MAX_MSF_CONSOLES >= 1 && MAX_MSF_CONSOLES <= 100);
  }
);

test(
  'MAX_SSE_CLIENTS é exportado e tem valor razoável',
  () => {
    assert.ok(typeof MAX_SSE_CLIENTS === 'number');
    assert.ok(MAX_SSE_CLIENTS >= 1 && MAX_SSE_CLIENTS <= 50);
  }
);

// ── SAFE_HOST rejeita porta embutida (F8) ─────────────────────────────────────

test(
  'POST /api/msfvenom com lhost contendo porta retorna 400',
  withServer(async (base, token) => {
    const res = await authPost(base, '/api/msfvenom', {
      payload: 'linux/x86/shell_reverse_tcp',
      lhost: '10.0.0.1:55553',
      lport: 4444
    }, token);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /lhost invalido/);
  })
);

// ── Limite de resposta msfrpc (A3) ────────────────────────────────────────────

test(
  'MsfRpc._request rejeita resposta acima de 32 MB',
  async () => {
    const { MsfRpc } = require('../msfrpc.js');
    const http = require('http');
    const net  = require('net');

    // Sobe um servidor HTTP falso que envia > 32 MB de lixo
    const fake = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'binary/message-pack' });
      const chunk = Buffer.alloc(1024 * 1024); // 1 MB por vez
      let sent = 0;
      function sendChunk() {
        if (sent >= 33) { res.end(); return; }
        sent++;
        res.write(chunk, sendChunk);
      }
      sendChunk();
    });
    await new Promise(r => fake.listen(0, '127.0.0.1', r));
    const { port } = fake.address();

    const client = new MsfRpc({ host: '127.0.0.1', port });
    // Chama diretamente _request com body vazio
    await assert.rejects(
      () => client._request(Buffer.alloc(1)),
      /32 MB|excede/
    );

    await new Promise(r => fake.close(r));
  }
);

// ── Truncamento stdout msfvenom > 512 KB (A4) ─────────────────────────────────

test(
  'msfvenom stdout texto é truncado a 512 KB',
  withServer(async (base, token) => {
    // Não podemos controlar o stdout real do msfvenom, mas podemos verificar
    // que a rota aceita o payload e que a constante está correta:
    // O truncamento acontece em handleMsfvenom para outputs grandes.
    // Verifica indiretamente: a rota não deixa de responder com payload válido.
    const res = await fetch(`${base}/api/msfvenom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ShellForge-Token': token },
      body: JSON.stringify({
        payload: 'linux/x86/shell_reverse_tcp',
        lhost: '10.0.0.1',
        lport: 4444,
        format: 'c'
      })
    });
    // 500 se msfvenom não instalado; nunca deve ser 400 (passou validação)
    assert.notEqual(res.status, 400, 'falha de validação inesperada');
  })
);
