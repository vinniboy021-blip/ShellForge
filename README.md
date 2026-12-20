# ShellForge

Interface web interativa (estilo terminal) para geração de reverse/bind shells,
payloads MSFVenom/HoaxShell, upgrade de shell pós-exploração, listener automático
com terminal interativo integrado, exportação de relatório de sessão e integração
com a API RPC do Metasploit. Servidor Node.js **sem dependências externas em
runtime**, frontend em **Preact + htm sem build step**.

> **Uso ético e legal**: exclusivo para laboratórios próprios, CTFs e
> engajamentos de pentest/red team com autorização explícita do proprietário
> do sistema. Nunca use contra alvos sem permissão.

---

## Sumário

- [Requisitos](#requisitos)
- [Instalação](#instalação)
- [Uso da CLI](#uso-da-cli)
- [Interface Web](#interface-web)
- [API REST](#api-rest)
  - [Payloads e IPs](#payloads-e-ips)
  - [Listener Automático](#listener-automático)
  - [MSFVenom](#msfvenom)
  - [Metasploit RPC](#metasploit-rpc)
- [Metasploit RPC — Configuração](#metasploit-rpc--configuração)
- [Arquitetura](#arquitetura)
- [Testes](#testes)
- [Segurança](#segurança)

---

## Requisitos

| Componente | Versão mínima | Notas |
|---|---|---|
| Node.js | 18 | Testado em 18 / 20 / 22 / 24 |
| `nc` / `ncat` | qualquer | Para o listener automático |
| `socat` | qualquer | Recomendado para terminal interativo com pty |
| `msfvenom` | 6+ | Opcional — só para geração de payloads |
| `msfrpcd` | Metasploit 6+ | Opcional — só para integração RPC |

**Nenhum `npm install` necessário para rodar.** `eslint` e `prettier` são
`devDependencies` usadas apenas para desenvolvimento e CI.

---

## Instalação

```bash
git clone https://github.com/vinniboy021-blip/ShellForge.git
cd ShellForge
node bin/revshell-cli.js
```

Para registrar como comando global (`shellforge`):

```bash
npm link          # cria o symlink em /usr/local/bin/shellforge
shellforge        # inicia o servidor
```

---

## Uso da CLI

```
shellforge [opcoes]
shellforge stop   [--port <porta>]
shellforge status [--port <porta>]
```

### Opções

| Flag | Padrão | Descrição |
|---|---|---|
| `-p, --port <porta>` | `5678` | Porta do servidor web |
| `-H, --host <host>` | `127.0.0.1` | Host de bind |
| `--expose` | — | Bind em `0.0.0.0` (acessível na rede) |
| `-d, --daemon` | — | Roda em background (desacoplado do terminal) |
| `--tls` | — | Habilita HTTPS com certificado auto-assinado (gerado em `~/.config/shellforge/`) |
| `--no-open` | — | Não abrir o navegador automaticamente |
| `-h, --help` | — | Exibe a ajuda |

### Subcomandos

| Comando | Descrição |
|---|---|
| `shellforge stop` | Encerra o servidor em background (via pidfile) |
| `shellforge status` | Mostra se há um servidor rodando e em qual PID |

### Exemplos

```bash
# Inicia na porta padrão (5678), abre o navegador automaticamente
shellforge

# Porta personalizada, sem abrir o navegador
shellforge --port 8080 --no-open

# HTTPS com certificado auto-assinado (gerado em ~/.config/shellforge/ na 1ª vez)
shellforge --tls --port 5678

# Daemon: continua rodando após fechar o terminal
shellforge --daemon --port 8080

# Verificar e encerrar o daemon
shellforge status --port 8080
shellforge stop   --port 8080

# Exposto na rede (cuidado: token de sessão rotacionado por reinício)
shellforge --expose --port 5678
```

---

## Interface Web

Acesse `http://127.0.0.1:5678` após iniciar o servidor.

A autenticação é feita automaticamente via **cookie HttpOnly** (`sf_token`)
definido pelo servidor ao servir `index.html`. O navegador envia o cookie em
todas as requisições `fetch` e `EventSource` same-origin sem que o JavaScript
tenha acesso ao valor do token.

### Painel 1 — Parâmetros

- **LHOST**: IP da máquina atacante (preenchido manualmente ou pelo botão
  "detectar IP" que chama `/api/ips`).
- **LPORT**: Porta de escuta.
- **Shell**: `bash`, `sh`, `powershell`, `cmd`, `python`, etc.
- **Codificação**: `none` · `base64` · `base64 UTF-16LE` (PowerShell
  `-EncodedCommand`) · `urlencode`.
- **Alvos salvos**: salve e restaure conjuntos IP/porta/shell com um clique.

### Painel 2 — Filtros

- **Sistema**: Linux · Windows · macOS
- **Tipo**: ReverseShell · BindShell · MSFVenom · HoaxShell · Assembled
- **Busca textual**: filtra por nome ou conteúdo do comando
- **Somente favoritos**: exibe apenas os payloads marcados com ★

### Painel 3 — Payloads gerados

Todos os payloads são exibidos com LHOST/LPORT/SHELL já preenchidos. Para
cada linha:

| Ação | Descrição |
|---|---|
| Clique no comando | Copia para a área de transferência |
| ★ Favorito | Marca/desmarca o payload como favorito |
| Listener | Rola até o comando de listener sugerido para aquele payload |
| Baixar | Salva o payload como arquivo local (`.sh`, `.ps1`, `.bat`, `.py`, etc.) |

### Painel 4 — Listener estático

Exibe o comando de listener correspondente ao payload selecionado
(`nc`, `ncat`, `socat`, `rlwrap`, `msfconsole`, `hoaxshell`, `pwncat`).
Sempre em texto puro, sem codificação.

### Painel 5 — Upgrade de shell & pós-exploração

One-liners prontos para transformar uma shell dumb em pty interativo e
iniciar enumeração do alvo:

| Ação | Comando |
|---|---|
| `python3 pty` | `python3 -c 'import pty; pty.spawn("/bin/bash")'` |
| `python2 pty` | `python -c 'import pty; pty.spawn("/bin/bash")'` |
| `script /dev/null` | `script /dev/null -c bash` |
| `socat pty` | Reverse shell com pty completo via socat |
| `stty raw + fg` | Sequência completa para upgrade no terminal local |
| `fix COLUMNS/ROWS` | `stty rows 50 columns 220` |
| `buscar SUID` | `find / -perm -4000 -type f 2>/dev/null` |
| `buscar writable` | `find / -writable ...` |
| `LinPEAS` | Download e execução via curl |
| `whoami + id` | Informações rápidas sobre o usuário e sistema |

### Painel 6 — Listener automático (com terminal interativo)

Inicia e encerra processos de listener reais (nc/ncat/socat/rlwrap/pwncat-cs)
via API. A saída é transmitida ao vivo via **Server-Sent Events (SSE)**.

Quando uma shell conectar e output começar a chegar, um **campo de input**
aparece abaixo da saída para enviar comandos diretamente ao stdin do processo
listener — sem precisar abrir outro terminal.

> **Nota:** o stdin interativo funciona com todos os tipos de listener.
> Para um pty totalmente interativo (setas, Tab, Ctrl+C) use `socat` com
> a opção `pty,setsid,sigint,sane`.

### Painel 7 — MSFVenom

Preencha **Payload**, **LHOST**, **LPORT**, **Formato** e **Extras** (`KEY=VALUE`).
O servidor executa `msfvenom` localmente e devolve o resultado. Payloads
binários são devolvidos em base64 com opção de download direto.

### Painel 8 — Metasploit RPC

Conecte ao `msfrpcd` preenchendo host, porta, usuário e senha. Após conectar:

| Aba | Funcionalidade |
|---|---|
| **Sessões** | Lista sessões ativas; console interativo para Meterpreter/shell com polling em tempo real |
| **Console** | Múltiplos consoles `msfconsole` com envio de comandos e saída contínua |
| **Módulos** | Busca, carrega opções e executa módulos (auxiliary, exploit, post) |
| **Jobs** | Lista jobs em execução com opção de encerramento |

### Exportar sessão

Painel que aparece automaticamente quando há payloads no histórico. Gera um
relatório com timestamp, parâmetros da sessão e todos os payloads copiados/
baixados, em **Markdown** (`.md`) ou **HTML** (`.html`) — útil como evidência
em relatórios de pentest.

### Histórico da sessão

Painel colapsável com os últimos 30 payloads copiados ou baixados nesta sessão,
persistido em `localStorage`. Clique em qualquer linha para copiar novamente.

### Atalhos de Teclado

| Tecla | Ação |
|---|---|
| `/` | Foca a caixa de busca de payloads |
| `Esc` | Limpa a busca |
| `Enter` (na busca) | Copia o primeiro resultado visível |
| `Ctrl+K` | Foca o input do terminal interativo do listener |

### Persistência

Todo o estado (IP, porta, shell, codificação, tema, favoritos, alvos salvos,
histórico) é armazenado no `localStorage` do navegador sob o prefixo
`shellforge.*` e restaurado automaticamente ao reabrir a página.

---

## API REST

Todas as rotas retornam `Content-Type: application/json` exceto o endpoint SSE
e os arquivos estáticos. Métodos incorretos retornam **405 Method Not Allowed**.
Todas as rotas `/api/*` (exceto `/api/ping`) exigem autenticação via cookie
`sf_token` ou header `X-ShellForge-Token`.

### Payloads e IPs

#### `GET /api/ping`

Verificação de conectividade sem autenticação.

**Resposta:** `{ "ok": true, "ts": 1234567890 }`

---

#### `GET /api/data`

Retorna o dataset completo de payloads, listeners e shells. Cacheado em
memória; invalidado automaticamente quando `data.json` é modificado.

**Resposta:**
```json
{
  "reverseShellCommands": [ { "name": "...", "command": "...", "meta": ["linux","reverse"] } ],
  "listenerCommands": [ ["nc -lvnp {port}", "nc -lvnp {port}"] ],
  "shells": [ "bash", "sh", "powershell" ]
}
```

---

#### `GET /api/ips`

Retorna os IPs de interfaces de rede não-loopback da máquina local.

**Resposta:**
```json
{ "ips": [ { "iface": "eth0", "address": "10.10.10.5", "family": "IPv4" } ] }
```

---

### Listener Automático

#### `POST /api/listener/start`

Inicia um listener em background. Sujeito a rate limit estrito (10 req/60s).

**Body:**
```json
{ "port": 4444, "type": "nc", "ipv6": false }
```

| Campo | Tipo | Obrigatório | Valores aceitos |
|---|---|---|---|
| `port` | inteiro | sim | 1–65535 |
| `type` | string | não | `nc` · `ncat` · `socat` · `rlwrap` · `pwncat` (padrão: `nc`) |
| `ipv6` | boolean | não | `true` para usar `-6` / `TCP6` |

**Resposta 200:**
```json
{ "pid": 12345, "port": 4444, "type": "nc", "ipv6": false, "logFile": "/tmp/shellforge-listener-4444.log" }
```

**Erros:** `400` porta/tipo inválido · `409` listener já ativo nessa porta ·
`429` limite de 10 listeners simultâneos ou rate limit estrito.

---

#### `POST /api/listener/stop`

Encerra um listener ativo (SIGTERM). Sujeito a rate limit estrito.

**Body:** `{ "port": 4444 }`

**Resposta 200:** `{ "stopped": true, "port": 4444 }`

**Erros:** `400` porta inválida · `404` nenhum listener nessa porta.

---

#### `GET /api/listener/status`

Lista todos os listeners ativos.

**Resposta:**
```json
{
  "listeners": [
    { "port": 4444, "pid": 12345, "startedAt": 1234567890, "logFile": "/tmp/shellforge-listener-4444.log" }
  ]
}
```

---

#### `GET /api/listener/events/:port`

**Server-Sent Events** — transmite a saída do listener em tempo real.

Eventos emitidos:

| Evento | Dados | Significado |
|---|---|---|
| `data` | `{ "line": "..." }` | Nova linha de saída do processo |
| `close` | `{ "code": 0 }` | Processo encerrado normalmente |
| `error` | `{ "message": "..." }` | Erro no processo |
| `timeout` | `{ "message": "..." }` | Encerrado por inatividade (30 min) |

O histórico das últimas 200 linhas é enviado no momento da conexão (replay).
Máximo de **5 clientes SSE por porta**; retorna `429` antes de abrir o stream
se o limite for atingido.

---

#### `POST /api/listener/write`

Envia dados ao **stdin** do listener ativo — permite interação com a shell
conectada diretamente pelo browser.

**Body:**
```json
{ "port": 4444, "data": "whoami\n" }
```

| Campo | Tipo | Limite | Descrição |
|---|---|---|---|
| `port` | inteiro | — | Porta do listener ativo |
| `data` | string | 65536 chars | Dados a enviar ao stdin (inclua `\n` para Enter) |

**Resposta 200:**
```json
{ "ok": true, "bytes": 7 }
```

**Erros:** `400` porta inválida · `404` nenhum listener nessa porta ·
`409` stdin não disponível (o processo não foi iniciado com pipe no stdin).

---

### MSFVenom

#### `POST /api/msfvenom`

Executa `msfvenom` localmente com os parâmetros fornecidos. Sujeito a rate
limit estrito (10 req/60s). Output texto truncado a 512 KB.

**Body:**
```json
{
  "payload": "linux/x64/shell_reverse_tcp",
  "lhost":   "10.10.10.5",
  "lport":   4444,
  "format":  "elf",
  "extras":  "PrependFork=true"
}
```

| Campo | Tipo | Obrigatório | Validação |
|---|---|---|---|
| `payload` | string | sim | regex `^[a-zA-Z0-9/_-]{1,100}$` |
| `lhost` | string | sim | regex `^[a-zA-Z0-9._-]{1,64}$` (sem porta) |
| `lport` | inteiro | sim | 1–65535 |
| `format` | string | não | regex `^[a-zA-Z0-9_-]{1,20}$` |
| `extras` | string | não | tokens `CHAVE=VALOR` separados por espaço |

**Resposta — payload texto:**
```json
{ "output": "#!/bin/sh\n...", "format": "bash" }
```

**Resposta — payload binário** (`elf`, `exe`, `dll`, `macho`, `raw`):
```json
{ "base64": "f0VMRgIB...", "format": "elf" }
```

**Erros:** `400` parâmetro inválido · `500` falha na execução do msfvenom.

---

### Metasploit RPC

Todas as rotas abaixo requerem conexão prévia via `/api/msf/connect`.

#### `POST /api/msf/connect`

**Body:**
```json
{ "host": "127.0.0.1", "port": 55553, "user": "msf", "pass": "senha", "ssl": false }
```

Retorna `409` se já houver uma conexão em andamento (proteção contra race
condition em cliques duplos).

**Resposta 200:**
```json
{ "connected": true, "version": "6.3.x", "ruby": "3.1.x", "api": "1.0" }
```

---

#### `POST /api/msf/disconnect`

Encerra a sessão RPC. Sem body.

---

#### `GET /api/msf/status`

Retorna se há conexão ativa.

```json
{ "connected": true, "version": "6.3.x" }
```

---

#### `GET /api/msf/sessions`

Lista todas as sessões abertas no Metasploit.

```json
{ "sessions": [ { "id": "1", "type": "meterpreter", "tunnel_peer": "10.10.10.10:49152" } ] }
```

---

#### `POST /api/msf/session/read`

Lê o buffer de saída de uma sessão shell/meterpreter.

**Body:** `{ "id": "1" }`  
**Resposta:** `{ "data": "meterpreter > " }`

---

#### `POST /api/msf/session/write`

Envia um comando a uma sessão.

**Body:** `{ "id": "1", "data": "sysinfo\n" }`  
**Resposta:** `{ "ok": true }`

---

#### `POST /api/msf/session/stop`

Encerra uma sessão.

**Body:** `{ "id": "1" }`  
**Resposta:** `{ "ok": true }`

---

#### `GET /api/msf/jobs`

Lista os jobs em execução.

```json
{ "jobs": [ { "id": "0", "name": "Exploit: multi/handler" } ] }
```

---

#### `POST /api/msf/job/stop`

Encerra um job.

**Body:** `{ "id": "0" }`  
**Resposta:** `{ "ok": true }`

---

#### `POST /api/msf/module/search`

Busca módulos Metasploit.

**Body:** `{ "q": "eternalblue" }`  
**Resposta:** `{ "results": [ { "type": "exploit", "fullname": "exploit/windows/smb/ms17_010_eternalblue", ... } ] }`

---

#### `POST /api/msf/module/options`

Retorna as opções configuráveis de um módulo.

**Body:** `{ "type": "exploit", "name": "windows/smb/ms17_010_eternalblue" }`  
**Resposta:** `{ "options": { "RHOSTS": { "required": true, "desc": "...", "default": null } } }`

---

#### `POST /api/msf/module/run`

Executa um módulo como job. Opções achatadas a 1 nível (chaves ≤64 chars,
valores ≤512 chars); objetos aninhados são ignorados.

**Body:**
```json
{
  "type":    "exploit",
  "name":    "windows/smb/ms17_010_eternalblue",
  "options": { "RHOSTS": "10.10.10.10", "LHOST": "10.10.10.5" }
}
```

**Resposta:** `{ "jobId": "0", "uuid": "abc123" }`

---

#### `POST /api/msf/console/create`

Cria um novo console msfconsole. Máximo de **10 consoles simultâneos**.
Consoles inativos por 1 hora são destruídos automaticamente.

**Resposta:** `{ "id": "0" }`

---

#### `GET /api/msf/console/events/:id` _(SSE)_

**Server-Sent Events** — o servidor sonda o msfrpcd a cada 300 ms e empurra
o output em tempo real. Substitui o polling manual por `console/read`.

Evento emitido: `event: data` com payload `{ "data": "...", "prompt": "...", "busy": false }`

O stream é aberto pelo frontend ao criar ou selecionar um console e encerrado
quando todos os clientes desconectam.

---

#### `POST /api/msf/console/read`

Lê a saída pendente de um console (compatibilidade — o frontend usa SSE).

**Body:** `{ "id": "0" }`  
**Resposta:** `{ "data": "msf6 > ", "prompt": "msf6 > ", "busy": false }`

---

#### `POST /api/msf/console/write`

Envia um comando ao console.

**Body:** `{ "id": "0", "data": "use exploit/multi/handler\n" }`  
**Resposta:** `{ "ok": true }`

---

#### `POST /api/msf/console/destroy`

Destrói um console e libera recursos no msfrpcd.

**Body:** `{ "id": "0" }`  
**Resposta:** `{ "ok": true }`

---

## Metasploit RPC — Configuração

Inicie o `msfrpcd` antes de conectar pela interface:

```bash
# HTTP (sem SSL) — somente local
msfrpcd -P senha -S -a 127.0.0.1

# HTTPS (SSL, recomendado em redes expostas)
msfrpcd -P senha -a 127.0.0.1
```

| Parâmetro msfrpcd | Significado |
|---|---|
| `-P <senha>` | Senha para autenticação RPC |
| `-S` | Desabilita SSL (use apenas localmente) |
| `-a <host>` | Endereço de bind |
| `-p <porta>` | Porta (padrão: 55553) |

O ShellForge aceita certificados auto-assinados quando o host é `127.0.0.1`,
`localhost` ou `::1`. Para hosts remotos, o certificado é validado por padrão.

---

## Arquitetura

```
ShellForge/
├── bin/
│   └── revshell-cli.js     # Entrypoint CLI — parseArgs, pidfile, daemon, abre navegador
├── server.js               # Servidor HTTP (Node built-ins apenas)
│                           #   rotas: /api/data, /api/ips
│                           #          /api/listener/{start,stop,status,write,events/:port}
│                           #          /api/msfvenom
│                           #          /api/msf/{connect,disconnect,status,sessions,
│                           #                    session/{read,write,stop},jobs,job/stop,
│                           #                    module/{run,search,options},
│                           #                    console/{create,read,write,destroy}}
│                           #   serving estático de public/ com proteção path traversal
│                           #   headers de segurança, rate limiting, autenticação por cookie/header
├── msfrpc.js               # Cliente Metasploit RPC
│                           #   msgpack encoder/decoder em ~170 linhas de Node puro
│                           #   suporte HTTP e HTTPS (self-signed via rejectUnauthorized)
│                           #   limite de 32 MB por resposta do msfrpcd
├── data.json               # Dataset de payloads/listeners/shells
├── public/
│   ├── index.html          # SPA — carrega Preact, htm e app.js
│   ├── theme-preload.js    # Aplica tema salvo ANTES do 1º paint (externo por causa da CSP)
│   ├── lib.js              # Funções puras: fillPlaceholders, encodePayload, isValidIp/Port, etc.
│   ├── app.js              # Componentes Preact (~1400 linhas, sem build step)
│   │                       #   ParamsPanel, FilterPanel, PayloadRow
│   │                       #   ListenerPanel (estático), ShellUpgradePanel
│   │                       #   AutoListenerPanel (SSE + stdin interativo)
│   │                       #   MsfvenomPanel, MsfRpcPanel
│   │                       #   ExportPanel (relatório MD/HTML), HistoryPanel
│   ├── style.css           # Tema terminal verde + claro + alto contraste
│   └── vendor/
│       ├── preact.umd.js        # Preact 10 (11 KB)
│       ├── preact-hooks.umd.js  # Preact hooks (3,8 KB)
│       └── htm.umd.js           # htm (1,4 KB)
├── test/
│   ├── lib.test.js         # Testes das funções puras (node --test)
│   ├── server.test.js      # 107 testes de integração HTTP
│   ├── functional.test.js  # 44 testes funcionais contra servidor real
│   └── bin.test.js         # Testes do parser da CLI
├── .github/
│   └── workflows/ci.yml    # CI matrix Node 20 + 22
├── eslint.config.js
├── .prettierrc.json
└── .prettierignore
```

### Decisões de design

| Decisão | Motivo |
|---|---|
| Zero deps em runtime | Facilita instalação em máquinas de lab sem `npm install` |
| Preact + htm (vendor local) | CSP `script-src 'self'` bloqueia CDN; sem build step, sem bundler |
| msgpack puro Node.js | Protocolo obrigatório do msfrpcd; evita dependência npm |
| `spawn` com array de args | Nenhum argumento do usuário passa por shell — evita command injection |
| `stdio: ['pipe', 'pipe', 'pipe']` | stdin pipe permite `/api/listener/write` sem reiniciar o processo |
| Cookie HttpOnly + `timingSafeEqual` | Token nunca exposto no DOM; comparação em tempo constante previne timing attack |
| `fs.watch` no data.json | Recarrega o dataset em memória sem reiniciar o servidor |
| Pidfile em `/tmp` | Permite `shellforge stop` de qualquer terminal, mesmo com daemon |
| SSE para saída do listener | Push nativo do navegador sem polling; replay do histórico na reconexão |
| Rate limit estrito (10 req/60s) | Protege `/api/msfvenom`, `/api/listener/start` e `/api/listener/stop` contra abuso |

---

## Testes

```bash
# Instalar ferramentas de desenvolvimento (apenas para lint/format)
npm install

# Rodar os 115 testes automatizados
npm test

# Relatório de cobertura (Node 20+)
npm run coverage

# Verificar estilo de código
npm run lint
npm run format:check

# Aplicar formatação
npm run format
```

### Cobertura

| Arquivo | Testes | O que cobre |
|---|---|---|
| `test/lib.test.js` | 20 | Funções puras: `fillPlaceholders`, `encodePayload`, `isValidIp/Port`, `suggestListenerIndex` |
| `test/server.test.js` | 35 | Autenticação, rate limits, CSP/headers, rotas HTTP, timingSafeEqual, msfvenom truncation, SSE limit, msfrpc 32 MB limit |
| `test/functional.test.js` | 53 | Servidor real em porta efêmera: listener start/stop/write, SSE, console SSE, IPv6 SAFE_HOST, TLS, MSF IDs, race condition, rate limits |
| `test/bin.test.js` | 11 | Parser da CLI: flags, subcomandos, validação de porta |

A suite é executada com `node --test` nativo (Node 18+), sem framework externo.
O CI roda a matriz **Node 20 + 22** via GitHub Actions.

---

## Segurança

### Autenticação

- Token de 32 bytes (`crypto.randomBytes`) gerado na inicialização, válido
  por toda a vida do processo.
- Transmitido como cookie **HttpOnly + SameSite=Strict + Max-Age=86400** ao
  servir `index.html` — JavaScript não consegue ler o valor.
- Também aceito via header `X-ShellForge-Token` para uso por CLI/scripts.
- Comparação com `crypto.timingSafeEqual` em tempo constante, mesmo quando os
  comprimentos diferem.

### Validação de entrada

- Todos os parâmetros de `/api/msfvenom` validados por regex antes de chegarem
  ao `spawn`.
- Body de requisições POST limitado a **4096 bytes** (retorna 413 acima disso).
- Opções de módulo MSF achatadas a 1 nível — chaves ≤64 chars, valores ≤512
  chars; tipos não-escalares são ignorados.
- Output do msfvenom truncado a **512 KB** antes de serializar como JSON.
- Respostas do msfrpcd limitadas a **32 MB**; decode msgpack com profundidade
  máxima de 100 níveis.

### Proteções de execução

- `spawn` recebe **array de argumentos** — nenhum input do usuário passa por
  shell, eliminando command injection.
- Listener log criado com `mode: 0o600` (somente dono); protegido contra
  symlink attack via `lstatSync` antes de criar.
- `stdin` do listener exposto como `pipe` — sem execução de código arbitrário;
  apenas bytes encaminhados ao processo já em execução.

### Headers HTTP

Todos os endpoints retornam:

| Header | Valor |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; style-src 'self'; script-src 'self'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

### Rate limiting

| Limite | Escopo | Rotas |
|---|---|---|
| 200 req / 10 s | Global por IP | Todos os endpoints `/api/*` |
| 10 req / 60 s | Estrito por IP | `/api/listener/start`, `/api/listener/stop`, `/api/msfvenom` |

### Limites de concorrência

| Recurso | Limite |
|---|---|
| Listeners simultâneos | 10 |
| Clientes SSE por porta | 5 |
| Consoles MSF simultâneos | 10 |
| Idle timeout listener | 30 minutos |
| Idle timeout console MSF | 60 minutos |

### HTTPS / TLS

Use `--tls` para servir a interface em HTTPS:

```bash
shellforge --tls --port 5678
```

Na primeira execução, um par de chaves RSA 2048 e um certificado X.509
auto-assinado válido por 10 anos são gerados em `~/.config/shellforge/`
via `openssl req`. Execuções subsequentes reutilizam o mesmo certificado.
O browser exibirá aviso de certificado não confiável — aceite e prossiga.

Sem `--tls`, o servidor roda em HTTP puro. Use `--tls` sempre que o token
de sessão possa trafegar por uma rede não confiável.

### Recomendações de deploy

- **Bind padrão em `127.0.0.1`** — use `--expose` apenas se a rede for
  confiável ou se houver um proxy reverso com autenticação adicional.
- Em modo daemon com `--expose`, use `--tls` para evitar que o token
  trafegue em texto puro.
- O token de sessão é rotacionado a cada reinício do processo — reinicie o
  servidor ao final de cada engajamento.

### Docker

```bash
# Build da imagem
docker build -t shellforge .

# Roda na porta 5678 apenas localmente
docker run --rm -p 127.0.0.1:5678:5678 shellforge

# Exposto em todas as interfaces
docker run --rm -p 5678:5678 shellforge
```

A imagem inclui `nc`, `socat` e `openssl`. O servidor roda como usuário
não-root (`uid 1001`). O health check verifica `/api/ping` a cada 30 s.
