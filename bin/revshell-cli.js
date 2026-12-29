#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer, listLocalIps, SESSION_TOKEN, shutdownListeners } = require('../server.js');
const { spawn, execFileSync } = require('child_process');

// ─── TLS (certificado auto-assinado) ─────────────────────────────────────────

function tlsConfigDir() {
  return path.join(os.homedir(), '.config', 'shellforge');
}

function ensureCert() {
  const dir = tlsConfigDir();
  const keyPath  = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
  }

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048',
      '-keyout', keyPath, '-out', certPath,
      '-days', '3650', '-nodes',
      '-subj', '/CN=shellforge/O=ShellForge/C=XX'
    ], { stdio: 'pipe' });
    fs.chmodSync(keyPath, 0o600);
    fs.chmodSync(certPath, 0o644);
    console.log(`  Certificado TLS gerado em ${dir}`);
  } catch (e) {
    console.error(`\n[!] Falha ao gerar certificado TLS: ${e.message}`);
    console.error('    Certifique-se de que openssl está instalado (apt install openssl).\n');
    process.exit(1);
  }
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}

function pidFilePath(port) {
  return path.join(os.tmpdir(), `shellforge-${port}.pid`);
}

function logFilePath(port) {
  return path.join(os.tmpdir(), `shellforge-${port}.log`);
}

function isValidPortNumber(n) {
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function parseArgs(argv) {
  const envPort = process.env.SF_PORT ? Number.parseInt(process.env.SF_PORT, 10) : null;
  const envHost = process.env.SF_HOST || null;
  const opts = {
    port: envPort && isValidPortNumber(envPort) ? envPort : 5678,
    host: envHost || '127.0.0.1',
    open: true,
    exposed: envHost ? (envHost !== '127.0.0.1' && envHost !== 'localhost') : false,
    daemon: false,
    tls: false,
    command: null, // 'stop' | 'status' | null (rodar em foreground)
    portError: null
  };

  if (argv[0] === 'stop' || argv[0] === 'status') {
    opts.command = argv[0];
    argv = argv.slice(1);
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' || a === '-p') {
      const raw = argv[++i];
      const parsed = Number.parseInt(raw, 10);
      if (raw === undefined || !isValidPortNumber(parsed) || String(parsed) !== String(raw).trim()) {
        opts.portError = `porta invalida: "${raw ?? ''}" (use um numero inteiro entre 1 e 65535)`;
      } else {
        opts.port = parsed;
      }
    } else if (a === '--host' || a === '-H') {
      opts.host = argv[++i];
      opts.exposed = opts.host !== '127.0.0.1' && opts.host !== 'localhost';
    } else if (a === '--expose') {
      opts.host = '0.0.0.0';
      opts.exposed = true;
    } else if (a === '--no-open') {
      opts.open = false;
    } else if (a === '--daemon' || a === '-d') {
      opts.daemon = true;
    } else if (a === '--tls') {
      opts.tls = true;
    } else if (a === '--help' || a === '-h') {
      opts.help = true;
    }
  }
  return opts;
}

function printHelp() {
  console.log(`
shellforge — gerador interativo de reverse/bind shells (interface web)

Uso:
  shellforge [opcoes]              inicia o servidor (foreground por padrao)
  shellforge stop [--port <porta>] encerra um servidor rodando em background
  shellforge status [--port <porta>] mostra se ha um servidor rodando

Opcoes:
  -p, --port <porta>   Porta do servidor web (padrao: 5678)
  -H, --host <host>    Host de bind do servidor (padrao: 127.0.0.1)
      --expose         Faz bind em 0.0.0.0 (acessivel na rede) - cuidado
  -d, --daemon         Roda em background (desacoplado do terminal)
      --no-open        Nao abrir o navegador automaticamente
      --tls            Habilita HTTPS com certificado auto-assinado (gerado em ~/.config/shellforge/)
  -h, --help           Mostra esta ajuda

Por padrao o servidor so escuta em 127.0.0.1 (localhost). Use --expose
apenas se souber que mais ninguem na rede do engajamento pode acessar a
porta. A interface usa token de sessao, mas ele e transmitido em texto
claro sem TLS — prefira --tls junto com --expose.

Exemplos:
  shellforge --port 8080
  shellforge --daemon --port 8080     # fica rodando mesmo apos fechar o terminal
  shellforge stop --port 8080
`);
}

function openBrowser(url) {
  const platform = process.platform;
  let cmd;
  let args;
  if (platform === 'linux') {
    cmd = 'xdg-open';
    args = [url];
  } else if (platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else if (platform === 'win32') {
    cmd = 'cmd';
    args = ['/c', 'start', url];
  } else {
    return;
  }
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
  } catch (_) {
    // silencioso: abrir o navegador e so uma conveniencia
  }
}

// ---------------------------------------------------------------------------
// Pidfile: permite "shellforge stop"/"status" de outro terminal, e evita
// ambiguidade de qual processo matar quando o servidor roda em background.
// ---------------------------------------------------------------------------

function readPid(port) {
  try {
    const raw = fs.readFileSync(pidFilePath(port), 'utf8').trim();
    const pid = parseInt(raw, 10);
    return Number.isFinite(pid) ? pid : null;
  } catch (_) {
    return null;
  }
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (_) {
    return false;
  }
}

// No Linux, verifica se o processo ainda é o shellforge (evita matar PID reutilizado pelo OS).
function isShellForgeProcess(pid) {
  if (process.platform !== 'linux') return true;
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    return cmdline.includes('shellforge') || cmdline.includes('revshell-cli');
  } catch (_) {
    return false;
  }
}

function writePid(port, pid) {
  const p = pidFilePath(port);
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) throw new Error('symlink detectado no pidfile');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  fs.writeFileSync(p, String(pid), { mode: 0o600 });
}

function removePidFile(port) {
  try {
    fs.unlinkSync(pidFilePath(port));
  } catch (_) {
    // ja pode ter sido removido
  }
}

function cmdStop(opts) {
  const pid = readPid(opts.port);
  if (!pid || !isProcessAlive(pid)) {
    console.log(`Nenhum shellforge rodando na porta ${opts.port} (pidfile ausente ou processo morto).`);
    removePidFile(opts.port);
    return;
  }
  // Protege contra PID reuse: confere que o processo ainda é o shellforge antes de enviar sinal.
  if (!isShellForgeProcess(pid)) {
    console.error(`[!] PID ${pid} no pidfile não parece ser um processo shellforge (possível reutilização de PID). Abortando.`);
    removePidFile(opts.port);
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
    removePidFile(opts.port);
    console.log(`shellforge (pid ${pid}, porta ${opts.port}) encerrado.`);
  } catch (e) {
    console.error(`Falha ao encerrar pid ${pid}: ${e.message}`);
  }
}

function cmdStatus(opts) {
  const pid = readPid(opts.port);
  if (pid && isProcessAlive(pid)) {
    console.log(`shellforge rodando (pid ${pid}, porta ${opts.port}) - http://127.0.0.1:${opts.port}`);
  } else {
    console.log(`shellforge nao esta rodando na porta ${opts.port}.`);
  }
}

// ---------------------------------------------------------------------------

function runDaemon(opts) {
  const args = process.argv.slice(2).filter((a) => a !== '--daemon' && a !== '-d');
  const log = fs.openSync(logFilePath(opts.port), 'a');
  const child = spawn(process.execPath, [__filename, ...args], {
    detached: true,
    stdio: ['ignore', log, log]
  });
  child.unref();
  writePid(opts.port, child.pid);
  console.log(`\n\x1b[32m ShellForge \x1b[0m iniciado em background (pid ${child.pid}).`);
  console.log(`  Interface web : \x1b[36mhttp://127.0.0.1:${opts.port}\x1b[0m`);
  console.log(`  Log           : ${logFilePath(opts.port)}`);
  console.log(`  Parar com     : shellforge stop --port ${opts.port}\n`);
}

function runForeground(opts) {
  const existingPid = readPid(opts.port);
  if (existingPid && existingPid !== process.pid && isProcessAlive(existingPid)) {
    console.error(`\n[!] Ja existe um shellforge rodando na porta ${opts.port} (pid ${existingPid}).`);
    console.error(
      `    Use "shellforge stop --port ${opts.port}" para encerra-lo, ou escolha outra porta com --port.\n`
    );
    process.exitCode = 1;
    return;
  }

  const tlsOpts = opts.tls ? ensureCert() : null;
  const proto   = tlsOpts ? 'https' : 'http';
  const server  = createServer(tlsOpts);

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `\n[!] A porta ${opts.port} ja esta em uso por outro processo (nao iniciado por este shellforge).`
      );
      console.error(`    Tente outra porta: shellforge --port ${opts.port + 1}\n`);
    } else if (err.code === 'EACCES') {
      console.error(
        `\n[!] Sem permissao para abrir a porta ${opts.port} (portas <1024 exigem root). Tente outra porta.\n`
      );
    } else {
      console.error(`\n[!] Erro ao iniciar o servidor: ${err.message}\n`);
    }
    process.exitCode = 1;
  });

  server.listen(opts.port, opts.host, () => {
    writePid(opts.port, process.pid);
    const localUrl = `${proto}://127.0.0.1:${opts.port}`;
    const ips = listLocalIps();

    console.log('\n\x1b[32m ShellForge \x1b[0m — gerador interativo de shells (CTF/pentest)\n');
    console.log(`  Interface web : \x1b[36m${localUrl}\x1b[0m`);
    if (tlsOpts) console.log(`  TLS           : ativo (certificado auto-assinado — aceite no navegador)`);
    console.log(`  Token sessão  : \x1b[33m${SESSION_TOKEN}\x1b[0m  (gerado aleatoriamente; reiniciar gera um novo)`);

    if (opts.exposed) {
      console.log(
        `  \x1b[33m[!] servidor exposto em ${opts.host} - sem autenticacao, qualquer um na rede acessa.\x1b[0m`
      );
      for (const ip of ips) {
        console.log(`  Acessivel em  : \x1b[36m${proto}://${ip.address}:${opts.port}\x1b[0m  (${ip.iface})`);
      }
    } else {
      console.log(`  Bind          : ${opts.host} (apenas local; use --expose para liberar na rede)`);
    }

    console.log(`\n  Ctrl+C para encerrar.\n`);

    if (opts.open) openBrowser(localUrl);
  });

  const shutdown = () => {
    console.log('\nEncerrando shellforge...');
    shutdownListeners();
    removePidFile(opts.port);
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Falhas assincronas nao tratadas nao devem morrer silenciosamente: loga e
// sai com codigo != 0 em vez de deixar o processo travado ou sem rastro.
function installGlobalErrorHandlers() {
  process.on('unhandledRejection', (reason) => {
    console.error('\n[!] Promise rejeitada sem tratamento:', reason);
    process.exitCode = 1;
  });
  process.on('uncaughtException', (err) => {
    console.error('\n[!] Excecao nao tratada:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

function main() {
  installGlobalErrorHandlers();

  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.portError) {
    console.error(`\n[!] ${opts.portError}\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.command === 'stop') return cmdStop(opts);
  if (opts.command === 'status') return cmdStatus(opts);

  if (opts.daemon) return runDaemon(opts);
  return runForeground(opts);
}

module.exports = { parseArgs, isValidPortNumber, pidFilePath, logFilePath };

if (require.main === module) {
  main();
}
