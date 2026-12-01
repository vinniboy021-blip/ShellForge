'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server.js');

// Sobe o servidor numa porta efemera (0) para cada teste, sem depender de
// nenhuma porta fixa (evita conflito com uma instancia real ja rodando).
function withServer(fn) {
  return async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    try {
      await fn(base);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

test(
  'GET /api/data retorna o dataset completo',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/data`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/json/);
    const body = await res.json();
    assert.ok(Array.isArray(body.reverseShellCommands));
    assert.ok(Array.isArray(body.listenerCommands));
    assert.ok(Array.isArray(body.shells));
  })
);

test(
  'POST /api/data retorna 405 (metodo nao permitido)',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/data`, { method: 'POST' });
    assert.equal(res.status, 405);
    assert.ok(res.headers.get('allow'));
  })
);

test(
  'GET /api/ips retorna lista de interfaces',
  withServer(async (base) => {
    const res = await fetch(`${base}/api/ips`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.ips));
  })
);

test(
  'GET / serve o index.html com os headers de seguranca',
  withServer(async (base) => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('content-security-policy'));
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
    // "../server.js" tentaria vazar o codigo-fonte do servidor (fora de public/).
    // Mesmo apos qualquer normalizacao de URL, a resposta nunca pode ser um 200
    // servindo o conteudo de server.js.
    const res = await fetch(`${base}/../server.js`);
    assert.notEqual(res.status, 200);
  })
);

test(
  'PUT em rota estatica retorna 405',
  withServer(async (base) => {
    const res = await fetch(`${base}/index.html`, { method: 'PUT' });
    assert.equal(res.status, 405);
  })
);
