'use strict';

/**
 * Cliente Metasploit RPC (msfrpcd) sem dependências externas.
 * Protocolo: msgpack sobre HTTP POST em /api/
 * Referência: https://docs.metasploit.com/api/Msf/RPC.html
 */

const http  = require('http');
const https = require('https');

// ─── Encoder msgpack ─────────────────────────────────────────────────────────

function encodeMP(val) {
  if (val === null || val === undefined) return Buffer.from([0xc0]);
  if (val === false) return Buffer.from([0xc2]);
  if (val === true)  return Buffer.from([0xc3]);

  if (typeof val === 'number' && Number.isInteger(val)) {
    if (val >= 0 && val <= 0x7f) return Buffer.from([val]);
    if (val >= -32 && val < 0)   return Buffer.from([val & 0xff]);
    if (val >= 0 && val <= 0xff)   { const b=Buffer.alloc(2); b[0]=0xcc; b[1]=val; return b; }
    if (val >= 0 && val <= 0xffff) { const b=Buffer.alloc(3); b[0]=0xcd; b.writeUInt16BE(val,1); return b; }
    if (val >= 0)                  { const b=Buffer.alloc(5); b[0]=0xce; b.writeUInt32BE(val,1); return b; }
    if (val >= -128)   { const b=Buffer.alloc(2); b[0]=0xd0; b.writeInt8(val,1); return b; }
    if (val >= -32768) { const b=Buffer.alloc(3); b[0]=0xd1; b.writeInt16BE(val,1); return b; }
    { const b=Buffer.alloc(5); b[0]=0xd2; b.writeInt32BE(val,1); return b; }
  }

  if (typeof val === 'string') {
    const str = Buffer.from(val, 'utf8');
    const len = str.length;
    let hdr;
    if (len <= 31)      hdr = Buffer.from([0xa0 | len]);
    else if (len <= 0xff)   { hdr = Buffer.alloc(2); hdr[0]=0xd9; hdr[1]=len; }
    else if (len <= 0xffff) { hdr = Buffer.alloc(3); hdr[0]=0xda; hdr.writeUInt16BE(len,1); }
    else                    { hdr = Buffer.alloc(5); hdr[0]=0xdb; hdr.writeUInt32BE(len,1); }
    return Buffer.concat([hdr, str]);
  }

  if (Buffer.isBuffer(val)) {
    const len = val.length;
    let hdr;
    if (len <= 0xff)        { hdr = Buffer.alloc(2); hdr[0]=0xc4; hdr[1]=len; }
    else if (len <= 0xffff) { hdr = Buffer.alloc(3); hdr[0]=0xc5; hdr.writeUInt16BE(len,1); }
    else                    { hdr = Buffer.alloc(5); hdr[0]=0xc6; hdr.writeUInt32BE(len,1); }
    return Buffer.concat([hdr, val]);
  }

  if (Array.isArray(val)) {
    const len = val.length;
    let hdr;
    if (len <= 15)          hdr = Buffer.from([0x90 | len]);
    else if (len <= 0xffff) { hdr = Buffer.alloc(3); hdr[0]=0xdc; hdr.writeUInt16BE(len,1); }
    else                    { hdr = Buffer.alloc(5); hdr[0]=0xdd; hdr.writeUInt32BE(len,1); }
    return Buffer.concat([hdr, ...val.map(encodeMP)]);
  }

  if (typeof val === 'object') {
    const keys = Object.keys(val);
    const len = keys.length;
    let hdr;
    if (len <= 15)          hdr = Buffer.from([0x80 | len]);
    else if (len <= 0xffff) { hdr = Buffer.alloc(3); hdr[0]=0xde; hdr.writeUInt16BE(len,1); }
    else                    { hdr = Buffer.alloc(5); hdr[0]=0xdf; hdr.writeUInt32BE(len,1); }
    const parts = [hdr];
    for (const k of keys) { parts.push(encodeMP(k)); parts.push(encodeMP(val[k])); }
    return Buffer.concat(parts);
  }

  return Buffer.from([0xc0]);
}

// ─── Decoder msgpack ─────────────────────────────────────────────────────────

const DECODE_MAX_DEPTH = 100;

function _decodeArray(buf, offset, len, depth) {
  const arr = [];
  let off = offset;
  for (let i = 0; i < len; i++) {
    const r = decodeMP(buf, off, depth);
    arr.push(r.val);
    off = r.end;
  }
  return { val: arr, end: off };
}

function _decodeMap(buf, offset, len, depth) {
  const obj = {};
  let off = offset;
  for (let i = 0; i < len; i++) {
    const k = decodeMP(buf, off, depth); off = k.end;
    const v = decodeMP(buf, off, depth); off = v.end;
    const key = Buffer.isBuffer(k.val) ? k.val.toString('utf8') : String(k.val);
    obj[key] = v.val;
  }
  return { val: obj, end: off };
}

function decodeMP(buf, offset, depth) {
  const off = offset || 0;
  const d = (depth || 0) + 1;
  if (d > DECODE_MAX_DEPTH) throw new Error(`msgpack: profundidade máxima de ${DECODE_MAX_DEPTH} excedida`);
  const b = buf[off];

  if (b <= 0x7f)              return { val: b, end: off + 1 };
  if ((b & 0xf0) === 0x80)    return _decodeMap(buf, off + 1, b & 0x0f, d);
  if ((b & 0xf0) === 0x90)    return _decodeArray(buf, off + 1, b & 0x0f, d);
  if ((b & 0xe0) === 0xa0) {
    const len = b & 0x1f;
    return { val: buf.slice(off + 1, off + 1 + len).toString('utf8'), end: off + 1 + len };
  }
  if (b >= 0xe0) return { val: b - 256, end: off + 1 };

  switch (b) {
    case 0xc0: return { val: null,  end: off + 1 };
    case 0xc2: return { val: false, end: off + 1 };
    case 0xc3: return { val: true,  end: off + 1 };
    case 0xc4: { const len = buf[off+1]; return { val: buf.slice(off+2, off+2+len), end: off+2+len }; }
    case 0xc5: { const len = buf.readUInt16BE(off+1); return { val: buf.slice(off+3, off+3+len), end: off+3+len }; }
    case 0xc6: { const len = buf.readUInt32BE(off+1); return { val: buf.slice(off+5, off+5+len), end: off+5+len }; }
    case 0xcc: return { val: buf[off+1], end: off+2 };
    case 0xcd: return { val: buf.readUInt16BE(off+1), end: off+3 };
    case 0xce: return { val: buf.readUInt32BE(off+1), end: off+5 };
    case 0xcf: return { val: Number(buf.readBigUInt64BE(off+1)), end: off+9 };
    case 0xd0: return { val: buf.readInt8(off+1), end: off+2 };
    case 0xd1: return { val: buf.readInt16BE(off+1), end: off+3 };
    case 0xd2: return { val: buf.readInt32BE(off+1), end: off+5 };
    case 0xd3: return { val: Number(buf.readBigInt64BE(off+1)), end: off+9 };
    case 0xd9: { const len = buf[off+1]; return { val: buf.slice(off+2, off+2+len).toString('utf8'), end: off+2+len }; }
    case 0xda: { const len = buf.readUInt16BE(off+1); return { val: buf.slice(off+3, off+3+len).toString('utf8'), end: off+3+len }; }
    case 0xdb: { const len = buf.readUInt32BE(off+1); return { val: buf.slice(off+5, off+5+len).toString('utf8'), end: off+5+len }; }
    case 0xdc: { const len = buf.readUInt16BE(off+1); return _decodeArray(buf, off+3, len, d); }
    case 0xdd: { const len = buf.readUInt32BE(off+1); return _decodeArray(buf, off+5, len, d); }
    case 0xde: { const len = buf.readUInt16BE(off+1); return _decodeMap(buf, off+3, len, d); }
    case 0xdf: { const len = buf.readUInt32BE(off+1); return _decodeMap(buf, off+5, len, d); }
    default: throw new Error(`msgpack: tipo desconhecido 0x${b.toString(16)} no offset ${off}`);
  }
}

// ─── Helpers para converter Buffer do MSF em string ───────────────────────────

function bufToStr(v) {
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (v === null || v === undefined) return '';
  return String(v);
}

function normalizeSession(raw, id) {
  const s = {};
  for (const [k, v] of Object.entries(raw)) s[bufToStr(k)] = bufToStr(v);
  s.id = String(id);
  return s;
}

// ─── Cliente RPC ──────────────────────────────────────────────────────────────

class MsfRpc {
  constructor({ host = '127.0.0.1', port = 55553, ssl = false, rejectUnauthorized } = {}) {
    this.host  = host;
    this.port  = port;
    this.ssl   = ssl;
    // Por padrão aceita cert auto-assinado do msfrpcd apenas quando o host é local;
    // para hosts remotos rejeita certificados inválidos a menos que explicitamente desabilitado.
    this.rejectUnauthorized = rejectUnauthorized !== undefined
      ? rejectUnauthorized
      : !(host === '127.0.0.1' || host === 'localhost' || host === '::1');
    this.token = null;
  }

  _request(body) {
    const MSF_MAX_RESPONSE = 32 * 1024 * 1024; // 32 MB
    return new Promise((resolve, reject) => {
      const proto = this.ssl ? https : http;
      const opts = {
        hostname: this.host,
        port:     this.port,
        path:     '/api/',
        method:   'POST',
        headers:  { 'Content-Type': 'binary/message-pack', 'Content-Length': body.length },
        rejectUnauthorized: this.rejectUnauthorized
      };
      const req = proto.request(opts, (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total > MSF_MAX_RESPONSE) {
            req.destroy();
            return reject(new Error('resposta do msfrpcd excede limite de 32 MB'));
          }
          chunks.push(c);
        });
        res.on('end', () => {
          try {
            const buf = Buffer.concat(chunks);
            if (!buf.length) return resolve({});
            resolve(decodeMP(buf).val);
          } catch (e) { reject(e); }
        });
      });
      req.setTimeout(10000, () => { req.destroy(); reject(new Error('timeout')); });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  async call(method, ...args) {
    const params = this.token ? [method, this.token, ...args] : [method, ...args];
    const result = await this._request(encodeMP(params));
    if (result && result.error) {
      throw new Error(bufToStr(result.error_message) || `RPC error em ${method}`);
    }
    return result;
  }

  async login(user, pass) {
    const r = await this.call('auth.login', user, pass);
    if (r && bufToStr(r.result) === 'success') {
      this.token = bufToStr(r.token);
      return this.token;
    }
    throw new Error(bufToStr(r && r.error_message) || 'falha no login');
  }

  async logout() {
    if (this.token) {
      try { await this.call('auth.logout'); } catch (_) {}
      this.token = null;
    }
  }

  async version() {
    const r = await this.call('core.version');
    return { version: bufToStr(r.version), ruby: bufToStr(r.ruby), api: bufToStr(r.api) };
  }

  async sessions() {
    const r = await this.call('session.list');
    if (!r || typeof r !== 'object') return [];
    return Object.entries(r).map(([id, s]) => normalizeSession(s, id));
  }

  async sessionRead(id) {
    // tenta meterpreter primeiro, cai em shell
    try {
      const r = await this.call('session.meterpreter_read', String(id));
      return bufToStr(r && r.data);
    } catch (_) {}
    const r = await this.call('session.shell_read', String(id));
    return bufToStr(r && r.data);
  }

  async sessionWrite(id, data) {
    try {
      await this.call('session.meterpreter_write', String(id), data);
      return;
    } catch (_) {}
    await this.call('session.shell_write', String(id), data);
  }

  async sessionStop(id) {
    await this.call('session.stop', String(id));
  }

  async jobs() {
    const r = await this.call('job.list');
    if (!r || typeof r !== 'object') return [];
    return Object.entries(r).map(([id, name]) => ({ id: String(id), name: bufToStr(name) }));
  }

  async jobStop(id) {
    await this.call('job.stop', String(id));
  }

  async moduleRun(type, name, options) {
    // type: exploit | auxiliary | payload | post
    const r = await this.call(`module.execute`, type, name, options || {});
    return { jobId: r && bufToStr(r.job_id), uuid: r && bufToStr(r.uuid) };
  }

  async moduleInfo(type, name) {
    const r = await this.call('module.info', type, name);
    return r;
  }

  async moduleOptions(type, name) {
    const r = await this.call('module.options', type, name);
    return r;
  }

  async moduleSearch(query) {
    const r = await this.call('module.search', query);
    // retorna array de hashes
    if (!Array.isArray(r)) return [];
    return r.map((m) => {
      const o = {};
      if (m && typeof m === 'object') {
        for (const [k, v] of Object.entries(m)) o[bufToStr(k)] = bufToStr(v);
      }
      return o;
    });
  }

  async consoleCreate() {
    const r = await this.call('console.create');
    return bufToStr(r && r.id);
  }

  async consoleRead(id) {
    const r = await this.call('console.read', bufToStr(id));
    return { data: bufToStr(r && r.data), prompt: bufToStr(r && r.prompt), busy: !!(r && r.busy) };
  }

  async consoleWrite(id, data) {
    await this.call('console.write', bufToStr(id), data);
  }

  async consoleDestroy(id) {
    try { await this.call('console.destroy', bufToStr(id)); } catch (_) {}
  }
}

module.exports = { MsfRpc, encodeMP, decodeMP };
