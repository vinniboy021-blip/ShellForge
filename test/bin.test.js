'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, isValidPortNumber } = require('../bin/revshell-cli.js');

test('isValidPortNumber aceita faixa 1-65535', () => {
  assert.equal(isValidPortNumber(1), true);
  assert.equal(isValidPortNumber(65535), true);
  assert.equal(isValidPortNumber(5678), true);
});

test('isValidPortNumber rejeita fora de faixa ou nao inteiro', () => {
  assert.equal(isValidPortNumber(0), false);
  assert.equal(isValidPortNumber(65536), false);
  assert.equal(isValidPortNumber(4.5), false);
  assert.equal(isValidPortNumber(NaN), false);
});

test('parseArgs usa a porta padrao quando nao informada', () => {
  const opts = parseArgs([]);
  assert.equal(opts.port, 5678);
  assert.equal(opts.portError, null);
  assert.equal(opts.host, '127.0.0.1');
});

test('parseArgs aceita --port valido', () => {
  const opts = parseArgs(['--port', '8080']);
  assert.equal(opts.port, 8080);
  assert.equal(opts.portError, null);
});

test('parseArgs rejeita --port nao numerico', () => {
  const opts = parseArgs(['--port', 'abc']);
  assert.ok(opts.portError);
  assert.equal(opts.port, 5678); // mantem o default, nao usa o valor invalido
});

test('parseArgs rejeita --port fora da faixa', () => {
  const opts = parseArgs(['--port', '99999']);
  assert.ok(opts.portError);
});

test('parseArgs rejeita --port negativo ou zero', () => {
  assert.ok(parseArgs(['--port', '0']).portError);
  assert.ok(parseArgs(['--port', '-1']).portError);
});

test('parseArgs --expose forca host 0.0.0.0 e marca exposed', () => {
  const opts = parseArgs(['--expose']);
  assert.equal(opts.host, '0.0.0.0');
  assert.equal(opts.exposed, true);
});

test('parseArgs reconhece subcomandos stop/status', () => {
  assert.equal(parseArgs(['stop']).command, 'stop');
  assert.equal(parseArgs(['status', '--port', '9000']).command, 'status');
  assert.equal(parseArgs(['status', '--port', '9000']).port, 9000);
});

test('parseArgs --no-open desativa abertura do navegador', () => {
  assert.equal(parseArgs([]).open, true);
  assert.equal(parseArgs(['--no-open']).open, false);
});

test('parseArgs --daemon marca modo daemon', () => {
  assert.equal(parseArgs(['--daemon']).daemon, true);
  assert.equal(parseArgs(['-d']).daemon, true);
  assert.equal(parseArgs([]).daemon, false);
});
