/**
 * ShellForge - funcoes puras compartilhadas entre o front-end (browser)
 * e os testes automatizados (Node). Sem dependencias de DOM aqui dentro.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RevshellLib = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KNOWN_TYPES = ['ReverseShell', 'BindShell', 'MSFVenom', 'HoaxShell', 'Assembled'];

  function slugify(name) {
    return (
      String(name)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'payload'
    );
  }

  function osTagsOf(meta) {
    return (meta || []).filter((m) => !KNOWN_TYPES.includes(m));
  }

  function typeTagOf(meta) {
    return (meta || []).find((m) => KNOWN_TYPES.includes(m)) || 'Outro';
  }

  function fillPlaceholders(cmd, params) {
    const ip = (params && params.ip && params.ip.trim()) || '{ip}';
    const port = (params && params.port && String(params.port).trim()) || '{port}';
    const shell = (params && params.shell) || '{shell}';
    return cmd
      .split('{ip}')
      .join(ip)
      .split('{port}')
      .join(port)
      .split('{shell}')
      .join(shell)
      .split('{type}')
      .join('curl')
      .split('{payload}')
      .join('generic/shell_reverse_tcp');
  }

  function guessExtension(entry, filledCommand) {
    const meta = (entry && entry.meta) || [];
    const name = (entry && entry.name) || '';
    const text = (name + ' ' + filledCommand).toLowerCase();
    if (text.includes('powershell') || text.includes('pwsh') || /\$client/.test(filledCommand)) return 'ps1';
    if (meta.includes('windows') && /^(cmd|@echo)/i.test(filledCommand.trim())) return 'bat';
    if (text.includes('python')) return 'py';
    if (text.includes('perl')) return 'pl';
    if (text.includes('php')) return 'php';
    if (text.includes(' c windows') || /#include\s*<wins/i.test(filledCommand)) return 'c';
    if (meta.includes('windows')) return 'bat';
    return 'sh';
  }

  // IPv4 simples ou hostname/IPv6 "soltos" (deixa passar, so bloqueia espacos/caracteres obviamente invalidos)
  function isValidIp(value) {
    const v = (value || '').trim();
    if (!v) return false;
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
    const m = v.match(ipv4);
    if (m) {
      return m.slice(1).every((octet) => Number(octet) >= 0 && Number(octet) <= 255);
    }
    // hostname (ex: target.htb) ou IPv6 - validacao permissiva, so rejeita espacos
    return /^[a-zA-Z0-9.:_-]+$/.test(v);
  }

  function isValidPort(value) {
    const v = String(value || '').trim();
    if (!/^\d+$/.test(v)) return false;
    const n = Number(v);
    return n >= 1 && n <= 65535;
  }

  function encodePayload(text, mode) {
    switch (mode) {
      case 'base64':
        return typeof Buffer !== 'undefined'
          ? Buffer.from(text, 'utf8').toString('base64')
          : btoa(unescape(encodeURIComponent(text)));
      case 'base64url-ps':
        // PowerShell -EncodedCommand espera UTF-16LE em base64
        return utf16leBase64(text);
      case 'url':
        return encodeURIComponent(text);
      case 'hex': {
        const bytes = typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(text)
          : Buffer.from(text, 'utf8');
        return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
      }
      case 'double-url':
        return encodeURIComponent(encodeURIComponent(text));
      case 'unicode':
        return Array.from(text).map(c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
      case 'xor': {
        // XOR with key 0x41 — simple obfuscation
        const bytes = typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(text)
          : Buffer.from(text, 'utf8');
        return Array.from(bytes).map(b => (b ^ 0x41).toString(16).padStart(2, '0')).join('');
      }
      default:
        return text;
    }
  }

  function randomizeVarNames(cmd) {
    const vars = new Set();
    const re = /\$([a-zA-Z_]\w{0,20})\b/g;
    let m;
    while ((m = re.exec(cmd)) !== null) vars.add(m[1]);
    let result = cmd;
    for (const v of vars) {
      const rand = '$' + String.fromCharCode(97 + Math.floor(Math.random() * 26)) +
        Math.random().toString(36).substring(2, 6);
      result = result.split('$' + v).join(rand);
    }
    return result;
  }

  function utf16leBase64(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      bytes.push(code & 0xff, (code >> 8) & 0xff);
    }
    const bin = bytes.map((b) => String.fromCharCode(b)).join('');
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bin, 'binary').toString('base64');
    }
    return btoa(bin);
  }

  /**
   * Sugere o indice do listener mais adequado para um payload, por
   * heuristica simples de palavras-chave no nome/comando.
   */
  function suggestListenerIndex(entry, listenerCommands) {
    const text = ((entry && entry.name) + ' ' + (entry && entry.command)).toLowerCase();
    const find = (needle) => listenerCommands.findIndex(([name]) => name.toLowerCase().includes(needle));
    let idx = -1;
    if (text.includes('hoaxshell')) idx = find('hoaxshell');
    else if (text.includes('msfvenom') || text.includes('meterpreter')) idx = find('msfconsole');
    else if (text.includes('powercat')) idx = find('powercat');
    else if (text.includes('socat')) idx = find('socat');
    else if (text.includes('ncat.exe')) idx = find('ncat.exe');
    else if (text.includes('ncat')) idx = find('ncat') >= 0 ? find('ncat') : find('ncat.exe');
    else if (text.includes('busybox')) idx = find('busybox');
    else if (text.includes('rlwrap')) idx = find('rlwrap');
    else if (text.includes('nc.exe') || text.includes('windows conpty')) idx = find('windows conpty');
    if (idx < 0) idx = find('nc');
    return idx >= 0 ? idx : 0;
  }

  return {
    KNOWN_TYPES,
    slugify,
    osTagsOf,
    typeTagOf,
    fillPlaceholders,
    guessExtension,
    isValidIp,
    isValidPort,
    encodePayload,
    randomizeVarNames,
    suggestListenerIndex
  };
});
