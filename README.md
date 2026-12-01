# ShellForge

Interface web interativa (estilo terminal) para geração de reverse/bind shells,
payloads MSFVenom/HoaxShell, listener automático com saída em tempo real e
integração com a API RPC do Metasploit. Servidor Node.js **sem dependências
externas em runtime**, frontend em **Preact + htm sem build step**.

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
- [Testes, Lint e Formatação](#testes-lint-e-formatação)
- [Segurança](#segurança)

---

## Requisitos

| Componente | Versão mínima | Notas |
|---|---|---|
| Node.js | 18 | Testado em 18 / 20 / 22 / 24 |
| `nc` / `ncat` | qualquer | Para o listener automático |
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

# Daemon: continua rodando após fechar o terminal
shellforge --daemon --port 8080

# Verificar e encerrar o daemon
shellforge status --port 8080
shellforge stop   --port 8080

# Exposto na rede (cuidado: sem autenticação)
shellforge --expose --port 5678
```

---

## Interface Web

Acesse `http://127.0.0.1:5678` após iniciar o servidor.

### Painel de Parâmetros

- **LHOST**: IP da máquina atacante (preenchido manualmente ou pelo botão
  "detectar IP" que chama `/api/ips`).
- **LPORT**: Porta de escuta.
- **Shell**: `bash`, `sh`, `powershell`, `cmd`, `python`, etc.
- **Codificação**: `none` · `base64` · `base64 UTF-16LE` (PowerShell
  `-EncodedCommand`) · `urlencode`.
- **Alvos salvos**: salve e restaure conjuntos IP/porta/shell com um clique.

### Tabela de Payloads

Todos os payloads são exibidos com LHOST/LPORT/SHELL já preenchidos. Para
cada linha:

| Ação | Descrição |
|---|---|
| Clique no comando | Copia para a área de transferência |
| ★ Favorito | Marca/desmarca o payload como favorito |
| Listener | Rola até o comando de listener sugerido para aquele payload |
| Baixar | Salva o payload como arquivo local (`.sh`, `.ps1`, `.bat`, `.py`, etc.) |

### Filtros

- **Sistema**: Linux · Windows · macOS
- **Tipo**: ReverseShell · BindShell · MSFVenom · HoaxShell · Assembled
- **Busca textual**: filtra por nome ou conteúdo do comando
- **Somente favoritos**: exibe apenas os payloads marcados com ★

### Listener Estático

Exibe o comando de listener correspondente ao payload selecionado
(`nc`, `ncat`, `socat`, `rlwrap`, `msfconsole`, `hoaxshell`, `pwncat`).
Sempre em texto puro, sem codificação.

### Listener Automático

Inicia e encerra processos de listener reais (nc/ncat/socat/rlwrap/pwncat-cs)
via API. A saída é transmitida ao vivo via **Server-Sent Events (SSE)**.

### MSFVenom

Preencha **Payload**, **LHOST**, **LPORT**, **Formato** e **Extras** (`KEY=VALUE`).
O servidor executa `msfvenom` e devolve o resultado. Payloads binários são
devolvidos em base64 com opção de download.

### Metasploit RPC

Conecte ao `msfrpcd` preenchendo host, porta, usuário e senha. Após conectar:

| Aba | Funcionalidade |
|---|---|
| **Sessões** | Lista sessões ativas; console interativo para Meterpreter/shell com polling em tempo real |
| **Console** | Múltiplos consoles `msfconsole` com envio de comandos e saída contínua |
| **Módulos** | Busca, carrega opções e executa módulos (auxiliary, exploit, post) |
| **Jobs** | Lista jobs em execução com opção de encerramento |

### Atalhos de Teclado

| Tecla | Ação |
|---|---|
| `/` | Foca a caixa de busca |
| `Esc` | Limpa a busca |
| `Enter` (na busca) | Copia o primeiro resultado visível |

### Persistência

Todo o estado (IP, porta, shell, codificação, tema, favoritos, alvos salvos)
é armazenado no `localStorage` do navegador sob o prefixo `shellforge.*` e
restaurado automaticamente ao reabrir a página.

---

## API REST

Todas as rotas retornam `Content-Type: application/json` exceto o endpoint SSE
e os arquivos estáticos. Métodos incorretos retornam **405 Method Not Allowed**.

### Payloads e IPs

#### `GET /api/data`

Retorna o dataset completo de payloads, listeners e shells. Cacheado em
memória; invalidado automaticamente quando `data.json` é modificado.

**Resposta:**
```json
{
  "shells":    [ { "name": "...", "cmd": "...", "tags": ["linux","reverse"] } ],
  "listeners": [ { "name": "nc", "cmd": "nc -lvnp {port}" } ],
  "msfvenom":  [ ... ],
  "hoaxshell": [ ... ]
}
```

---

#### `GET /api/ips`

Retorna os IPs de interfaces de rede não-loopback da máquina local.

**Resposta:**
```json
[
  { "iface": "eth0", "address": "10.10.10.5", "family": "IPv4" }
]
```

---

### Listener Automático

#### `POST /api/listener/start`

Inicia um listener em background.

**Body:**
```json
{
  "port":    4444,
  "type":    "nc",
  "extras":  ""
}
```

| Campo | Tipo | Obrigatório | Valores aceitos |
|---|---|---|---|
| `port` | inteiro | sim | 1–65535 |
| `type` | string | sim | `nc` · `ncat` · `socat` · `rlwrap` · `pwncat-cs` |
| `extras` | string | não | flags adicionais (validadas por regex) |

**Resposta 200:**
```json
{ "ok": true, "port": 4444, "type": "nc" }
```

**Erros:** `400` porta/tipo inválido · `409` listener já ativo nessa porta.

---

#### `POST /api/listener/stop`

Encerra um listener ativo.

**Body:**
```json
{ "port": 4444 }
```

**Resposta 200:**
```json
{ "ok": true }
```

**Erros:** `400` porta inválida · `404` nenhum listener nessa porta.

---

#### `GET /api/listener/status`

Lista todos os listeners ativos.

**Resposta:**
```json
{
  "listeners": [
    { "port": 4444, "type": "nc", "pid": 12345, "lines": 7 }
  ]
}
```

---

#### `GET /api/listener/events/:port`

**Server-Sent Events** — transmite a saída do listener em tempo real.

Cada evento tem o formato:
```
data: {"line":"connect to [10.10.10.5] from ..."}
```

O histórico das últimas 200 linhas é enviado no momento da conexão (replay).
O stream fica aberto até o listener encerrar ou o cliente desconectar.

---

### MSFVenom

#### `POST /api/msfvenom`

Executa `msfvenom` com os parâmetros fornecidos.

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

| Campo | Tipo | Obrigatório |
|---|---|---|
| `payload` | string | sim |
| `lhost` | string | sim |
| `lport` | inteiro | sim |
| `format` | string | não |
| `extras` | string | não (`KEY=VALUE` separados por espaço) |

**Resposta — payload texto:**
```json
{ "output": "#!/bin/sh\n..." }
```

**Resposta — payload binário:**
```json
{ "binary": true, "base64": "f0VMRgIB...", "size": 194 }
```

**Erros:** `400` parâmetro inválido · `500` falha na execução do msfvenom.

---

### Metasploit RPC

Todas as rotas abaixo requerem conexão prévia via `/api/msf/connect`.

#### `POST /api/msf/connect`

**Body:**
```json
{
  "host":     "127.0.0.1",
  "port":     55553,
  "user":     "msf",
  "pass":     "senha",
  "ssl":      false
}
```

**Resposta 200:**
```json
{ "ok": true, "version": "6.3.x" }
```

---

#### `POST /api/msf/disconnect`

Encerra a sessão RPC. Sem body.

---

#### `GET /api/msf/status`

Retorna se há conexão ativa.

```json
{ "connected": true, "host": "127.0.0.1", "port": 55553 }
```

---

#### `GET /api/msf/sessions`

Lista todas as sessões abertas no Metasploit.

```json
{
  "sessions": {
    "1": { "type": "meterpreter", "tunnel_peer": "10.10.10.10:49152", "info": "..." }
  }
}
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

---

#### `GET /api/msf/jobs`

Lista os jobs em execução.

```json
{ "jobs": { "0": { "name": "Exploit: multi/handler" } } }
```

---

#### `POST /api/msf/job/stop`

Encerra um job.

**Body:** `{ "id": "0" }`

---

#### `POST /api/msf/module/search`

Busca módulos Metasploit.

**Body:** `{ "query": "eternalblue" }`

**Resposta:** `{ "modules": [ { "fullname": "exploit/windows/smb/ms17_010_eternalblue", ... } ] }`

---

#### `POST /api/msf/module/options`

Retorna as opções configuráveis de um módulo.

**Body:** `{ "mtype": "exploit", "mname": "windows/smb/ms17_010_eternalblue" }`

---

#### `POST /api/msf/module/run`

Executa um módulo como job.

**Body:**
```json
{
  "mtype":   "exploit",
  "mname":   "windows/smb/ms17_010_eternalblue",
  "options": { "RHOSTS": "10.10.10.10", "LHOST": "10.10.10.5" }
}
```

---

#### `POST /api/msf/console/create`

Cria um novo console msfconsole.

**Resposta:** `{ "id": "0", "prompt": "msf6 > " }`

---

#### `POST /api/msf/console/read`

Lê a saída pendente de um console.

**Body:** `{ "id": "0" }`

**Resposta:** `{ "data": "msf6 > ", "busy": false }`

---

#### `POST /api/msf/console/write`

Envia um comando ao console.

**Body:** `{ "id": "0", "data": "use exploit/multi/handler\n" }`

---

#### `POST /api/msf/console/destroy`

Destrói um console.

**Body:** `{ "id": "0" }`

---

## Metasploit RPC — Configuração

Inicie o `msfrpcd` antes de conectar pela interface:

```bash
# Inicia msfrpcd na porta padrão 55553 (HTTP, sem SSL)
msfrpcd -P senha -S -a 127.0.0.1

# Com SSL (recomendado em redes expostas)
msfrpcd -P senha -a 127.0.0.1
```

| Parâmetro msfrpcd | Significado |
|---|---|
| `-P <senha>` | Senha para autenticação RPC |
| `-S` | Desabilita SSL (use apenas localmente) |
| `-a <host>` | Endereço de bind |
| `-p <porta>` | Porta (padrão: 55553) |

---

## Arquitetura

```
ShellForge/
├── bin/
│   └── revshell-cli.js     # Entrypoint CLI — parseArgs, pidfile, daemon, abre navegador
├── server.js               # Servidor HTTP (Node built-ins apenas)
│                           #   rotas: /api/data, /api/ips, /api/listener/*, /api/msfvenom, /api/msf/*
│                           #   serving estático de public/ com proteção path traversal
│                           #   headers de segurança: CSP, X-Frame-Options, X-Content-Type-Options
├── msfrpc.js               # Cliente Metasploit RPC
│                           #   msgpack encoder/decoder em ~160 linhas de Node puro
│                           #   suporte HTTP e HTTPS (self-signed via rejectUnauthorized: false)
├── data.json               # Dataset de payloads/listeners/shells (gerado de js/data.js)
├── public/
│   ├── index.html          # SPA — carrega Preact, htm e app.js
│   ├── theme-preload.js    # Aplica tema salvo ANTES do 1º paint (externo por causa da CSP)
│   ├── lib.js              # Funções puras: fillPlaceholders, encodePayload, isValidIp/Port, etc.
│   ├── app.js              # Componentes Preact — ~600 linhas, sem build step
│   ├── style.css           # Tema terminal verde + claro + alto contraste
│   └── vendor/
│       ├── preact.umd.js        # Preact 10 (11 KB)
│       ├── preact-hooks.umd.js  # Preact hooks (3,8 KB)
│       └── htm.umd.js           # htm (1,4 KB)
├── test/
│   ├── lib.test.js         # Testes das funções puras (node --test)
│   ├── server.test.js      # Testes de integração HTTP
│   └── bin.test.js         # Testes do parser da CLI
├── eslint.config.js        # ESLint flat config (v10+)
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
| `fs.watch` no data.json | Recarrega o dataset em memória sem reiniciar o servidor |
| Pidfile em `/tmp` | Permite `shellforge stop` de qualquer terminal, mesmo com daemon |
| SSE para saída do listener | Push nativo do navegador sem polling; replay do histórico na reconexão |

---

## Testes, Lint e Formatação

```bash
# Instalar ferramentas de desenvolvimento
npm install

# Rodar os 38 testes automatizados
npm test

# Verificar estilo de código
npm run lint
npm run format:check

# Aplicar formatação
npm run format
```

Os testes cobrem:
- Funções puras: `fillPlaceholders`, `encodePayload`, `isValidIp/Port`, `suggestListenerIndex`
- Rotas HTTP: `/api/data`, `/api/ips`, 404, 405, path traversal
- Parser da CLI: flags, subcomandos, validação de porta

---

## Segurança

- **Bind padrão em `127.0.0.1`** — a interface não tem autenticação. Use
  `--expose` apenas se tiver certeza de que a rede é confiável.
- **Validação de entrada** — todos os parâmetros de `/api/msfvenom` e
  `/api/listener/start` são validados por regex antes de chegarem ao `spawn`.
- **Sem shell injection** — `spawn` recebe array de argumentos, nunca string
  interpolada em shell.
- **Path traversal** — `fullPath.startsWith(PUBLIC_DIR + path.sep)` garante
  que arquivos fora de `public/` nunca são servidos.
- **CSP** — `script-src 'self'` bloqueia scripts externos/inline; tema é
  aplicado por arquivo externo (`theme-preload.js`) para respeitar a política.
- **Headers de segurança** — `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Cache-Control: no-cache`.
- **Body limit** — requisições POST aceitam no máximo 4096 bytes.
