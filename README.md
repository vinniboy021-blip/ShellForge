<p align="center">
  <br>
  <code>
  ┌──────────────────────────────┐
  │         SHELLFORGE           │
  └──────────────────────────────┘
  </code>
  <br><br>
  <strong>Gerador interativo de reverse/bind shells para pentest e CTF</strong>
  <br><br>
  <a href="https://github.com/vinniboy021-blip/ShellForge/actions/workflows/ci.yml"><img src="https://github.com/vinniboy021-blip/ShellForge/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen" alt="Node >= 18">
  <img src="https://img.shields.io/badge/dependencies-0-blue" alt="Zero dependencies">
  <img src="https://img.shields.io/badge/tests-115_passing-green" alt="115 tests">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-yellow" alt="MIT License"></a>
</p>

<p align="center">
  Interface web estilo terminal para geração de reverse/bind shells,
  payloads MSFVenom/HoaxShell, upgrade de shell pós-exploração, listener automático
  com terminal interativo integrado e integração Metasploit RPC.
  <br>
  Servidor Node.js <strong>sem dependências externas</strong>, frontend em <strong>Preact + htm sem build step</strong>.
</p>

> **Uso ético e legal**: exclusivo para laboratórios próprios, CTFs e
> engajamentos de pentest/red team com autorização explícita do proprietário
> do sistema. Nunca use contra alvos sem permissão.

---

## Destaques

| | Funcionalidade |
|---|---|
| **175+ Payloads** | Reverse/bind shells em 20+ linguagens (Bash, Python, PHP, PowerShell, Go, Rust, Nim, Kotlin, Deno…) com preenchimento automático |
| **Encoding/Ofuscação** | Base64, URL, Double-URL, Hex, Unicode escape, XOR, PowerShell EncodedCommand, randomização de variáveis |
| **Listener automático** | Inicia nc/ncat/socat/pwncat via API com output em tempo real (SSE) e input interativo |
| **MSFVenom** | Gera payloads binários e texto via API — download direto pelo browser |
| **Metasploit RPC** | Sessões, console interativo, módulos e jobs — tudo na interface web |
| **Upgrade de shell** | One-liners para pty, stty, SUID, LinPEAS prontos para copiar |
| **File Transfer** | 15 técnicas de transferência de arquivos (wget, curl, certutil, bitsadmin, SMB, base64…) |
| **Persistência** | 10 técnicas com filtro por OS (crontab, systemd, registry, scheduled tasks, SSH keys…) |
| **Pivoting** | 15 comandos de port forwarding e pivoting (SSH, Chisel, Ligolo-ng, socat, proxychains…) |
| **Webshells** | PHP, JSP e ASPX webshells prontos para deploy |
| **Relatório** | Exporta sessão como Markdown ou HTML para evidência de pentest |
| **Zero deps** | Nenhum `npm install` necessário — roda direto com Node.js |
| **Segurança** | Cookie HttpOnly, CSP strict, rate limiting, spawn sem shell |
| **MCP Servers** | Integração com Semgrep, Burp Suite, Kali Linux e Metasploit via MCP |

---

## Quick Start

```bash
git clone https://github.com/vinniboy021-blip/ShellForge.git
cd ShellForge
node bin/revshell-cli.js
```

O navegador abre automaticamente em `http://127.0.0.1:5678`.

Para registrar como comando global:

```bash
npm link
shellforge
```

### Docker

```bash
docker build -t shellforge .
docker run --rm -p 127.0.0.1:5678:5678 shellforge
```

---

## Sumário

- [Requisitos](#requisitos)
- [Uso da CLI](#uso-da-cli)
- [Variáveis de Ambiente](#variáveis-de-ambiente)
- [Interface Web](#interface-web)
- [API REST](#api-rest)
- [Metasploit RPC — Configuração](#metasploit-rpc--configuração)
- [Integração MCP](#integração-mcp)
- [Arquitetura](#arquitetura)
- [Testes](#testes)
- [Segurança](#segurança)
- [Licença](#licença)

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
| `--tls` | — | Habilita HTTPS com certificado auto-assinado |
| `--no-open` | — | Não abrir o navegador automaticamente |
| `-h, --help` | — | Exibe a ajuda |

### Subcomandos

| Comando | Descrição |
|---|---|
| `shellforge stop` | Encerra o servidor em background (via pidfile) |
| `shellforge status` | Mostra se há um servidor rodando e em qual PID |

### Exemplos

```bash
# Porta personalizada, sem abrir o navegador
shellforge --port 8080 --no-open

# HTTPS com certificado auto-assinado
shellforge --tls --port 5678

# Daemon: continua rodando após fechar o terminal
shellforge --daemon --port 8080

# Verificar e encerrar o daemon
shellforge status --port 8080
shellforge stop   --port 8080

# Exposto na rede (use --tls para proteger o token)
shellforge --expose --tls --port 5678
```

---

## Variáveis de Ambiente

O servidor também aceita configuração via variáveis de ambiente (flags da CLI têm prioridade):

| Variável | Padrão | Descrição |
|---|---|---|
| `SF_PORT` | `5678` | Porta do servidor web |
| `SF_HOST` | `127.0.0.1` | Host de bind |

```bash
SF_PORT=8080 SF_HOST=0.0.0.0 node bin/revshell-cli.js --no-open
```

No Docker, as variáveis `SF_PORT` e `SF_HOST` já estão configuradas no Dockerfile (`5678` e `0.0.0.0`).

---

## Interface Web

Acesse `http://127.0.0.1:5678` após iniciar o servidor.

A autenticação é feita automaticamente via **cookie HttpOnly** (`sf_token`)
definido pelo servidor ao servir `index.html`. O navegador envia o cookie em
todas as requisições same-origin sem que o JavaScript tenha acesso ao valor.

### Painéis

| # | Painel | Descrição |
|---|---|---|
| 1 | **Parâmetros** | LHOST, LPORT, shell, codificação (base64/URL), alvos salvos |
| 2 | **Filtros** | Sistema (Linux/Windows/macOS), tipo, busca textual, favoritos |
| 3 | **Payloads** | Tabela com todos os payloads preenchidos — copiar, baixar, ir ao listener |
| 4 | **Listener estático** | Comando de listener correspondente ao payload (texto puro) |
| 5 | **Upgrade de shell** | One-liners para pty, stty, SUID, LinPEAS, whoami |
| 6 | **Listener automático** | Inicia listener real via API com output SSE e input interativo |
| 7 | **MSFVenom** | Gera payloads via `msfvenom` local — binários em base64 com download |
| 8 | **Metasploit RPC** | Sessões, console, módulos e jobs do Metasploit |
| — | **Exportar sessão** | Relatório MD/HTML com payloads usados (evidência de pentest) |
| — | **Histórico** | Últimos 30 payloads copiados/baixados (persistido em localStorage) |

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

Todas as rotas retornam `Content-Type: application/json` exceto SSE e estáticos.
Métodos incorretos retornam **405**. Todas as rotas `/api/*` (exceto `/api/ping`)
exigem autenticação via cookie `sf_token` ou header `X-ShellForge-Token`.

<details>
<summary><strong>Payloads e IPs</strong></summary>

#### `GET /api/ping`

Verificação de conectividade sem autenticação.

**Resposta:** `{ "ok": true, "ts": 1234567890 }`

#### `GET /api/data`

Retorna o dataset completo de payloads, listeners e shells. Cacheado em
memória; invalidado automaticamente quando `data.json` é modificado.

```json
{
  "reverseShellCommands": [ { "name": "...", "command": "...", "meta": ["linux","reverse"] } ],
  "listenerCommands": [ ["nc -lvnp {port}", "nc -lvnp {port}"] ],
  "shells": [ "bash", "sh", "powershell" ]
}
```

#### `GET /api/ips`

Retorna os IPs de interfaces de rede não-loopback da máquina local.

```json
{ "ips": [ { "iface": "eth0", "address": "10.10.10.5", "family": "IPv4" } ] }
```

</details>

<details>
<summary><strong>Listener Automático</strong></summary>

#### `POST /api/listener/start`

Inicia um listener em background. Rate limit estrito (10 req/60s).

**Body:**
```json
{ "port": 4444, "type": "nc", "ipv6": false }
```

| Campo | Tipo | Obrigatório | Valores |
|---|---|---|---|
| `port` | int | sim | 1–65535 |
| `type` | string | não | `nc` · `ncat` · `socat` · `rlwrap` · `pwncat` |
| `ipv6` | bool | não | `true` para `-6` / `TCP6` |

**Resposta:** `{ "pid": 12345, "port": 4444, "type": "nc", "ipv6": false, "logFile": "..." }`

**Erros:** `400` porta/tipo inválido · `409` já ativo · `429` limite atingido

#### `POST /api/listener/stop`

Encerra um listener ativo (SIGTERM).

**Body:** `{ "port": 4444 }`

#### `GET /api/listener/status`

Lista todos os listeners ativos.

```json
{ "listeners": [ { "port": 4444, "pid": 12345, "startedAt": 1234567890 } ] }
```

#### `GET /api/listener/events/:port` _(SSE)_

Transmite a saída do listener em tempo real. Replay das últimas 200 linhas na conexão. Máximo 5 clientes SSE por porta.

| Evento | Dados |
|---|---|
| `data` | `{ "line": "..." }` |
| `close` | `{ "code": 0 }` |
| `error` | `{ "message": "..." }` |
| `timeout` | `{ "message": "..." }` |

#### `POST /api/listener/write`

Envia dados ao stdin do listener ativo.

**Body:** `{ "port": 4444, "data": "whoami\n" }`
**Resposta:** `{ "ok": true, "bytes": 7 }`

</details>

<details>
<summary><strong>MSFVenom</strong></summary>

#### `POST /api/msfvenom`

Executa `msfvenom` localmente. Rate limit estrito (10 req/60s). Output texto truncado a 512 KB.

**Body:**
```json
{
  "payload": "linux/x64/shell_reverse_tcp",
  "lhost": "10.10.10.5",
  "lport": 4444,
  "format": "elf",
  "extras": "PrependFork=true"
}
```

| Campo | Tipo | Obrigatório | Validação |
|---|---|---|---|
| `payload` | string | sim | `^[a-zA-Z0-9/_-]{1,100}$` |
| `lhost` | string | sim | `^[a-zA-Z0-9._-]{1,64}$` ou `[IPv6]` |
| `lport` | int | sim | 1–65535 |
| `format` | string | não | `^[a-zA-Z0-9_-]{1,20}$` |
| `extras` | string | não | tokens `CHAVE=VALOR` |

**Texto:** `{ "output": "...", "format": "bash" }`
**Binário:** `{ "base64": "...", "format": "elf" }`

</details>

<details>
<summary><strong>Metasploit RPC</strong></summary>

Todas as rotas requerem conexão prévia via `/api/msf/connect`.

| Rota | Método | Descrição |
|---|---|---|
| `/api/msf/connect` | POST | Conecta ao msfrpcd |
| `/api/msf/disconnect` | POST | Desconecta |
| `/api/msf/status` | GET | Status da conexão |
| `/api/msf/sessions` | GET | Lista sessões abertas |
| `/api/msf/session/read` | POST | Lê output de sessão |
| `/api/msf/session/write` | POST | Envia comando a sessão |
| `/api/msf/session/stop` | POST | Encerra sessão |
| `/api/msf/jobs` | GET | Lista jobs |
| `/api/msf/job/stop` | POST | Encerra job |
| `/api/msf/module/search` | POST | Busca módulos |
| `/api/msf/module/options` | POST | Opções de módulo |
| `/api/msf/module/run` | POST | Executa módulo |
| `/api/msf/console/create` | POST | Cria console (máx. 10) |
| `/api/msf/console/events/:id` | GET | SSE do console |
| `/api/msf/console/read` | POST | Lê output do console |
| `/api/msf/console/write` | POST | Envia comando ao console |
| `/api/msf/console/destroy` | POST | Destrói console |

**Exemplo de conexão:**
```json
{ "host": "127.0.0.1", "port": 55553, "user": "msf", "pass": "senha", "ssl": false }
```

</details>

---

## Metasploit RPC — Configuração

Inicie o `msfrpcd` antes de conectar pela interface:

```bash
# HTTP (sem SSL) — somente local
msfrpcd -P senha -S -a 127.0.0.1

# HTTPS (SSL, recomendado em redes expostas)
msfrpcd -P senha -a 127.0.0.1
```

| Parâmetro | Significado |
|---|---|
| `-P <senha>` | Senha para autenticação RPC |
| `-S` | Desabilita SSL (use apenas localmente) |
| `-a <host>` | Endereço de bind |
| `-p <porta>` | Porta (padrão: 55553) |

O ShellForge aceita certificados auto-assinados quando o host é `127.0.0.1`,
`localhost` ou `::1`. Para hosts remotos, o certificado é validado por padrão.

---

## Integração MCP

O ShellForge inclui configuração pronta para 4 MCP (Model Context Protocol) servers
que conectam agentes de IA (Claude Code, Claude Desktop, VS Code Copilot) a ferramentas
de segurança ofensiva. Isso permite que um agente execute scans, análise de
vulnerabilidades e exploits diretamente durante uma sessão de pentest.

### MCP Servers incluídos

| Server | Descrição | Transporte |
|---|---|---|
| **[Semgrep](https://github.com/semgrep/mcp)** | Scan estático de código, busca de vulnerabilidades, integração com plataforma Semgrep | stdio |
| **[Burp Suite](https://github.com/PortSwigger/mcp-server)** | Proxy de segurança web, scanner DAST, análise de requisições HTTP | stdio → SSE |
| **[Kali Linux](https://github.com/k3nn3dy-ai/kali-mcp)** | 35+ ferramentas de pentest (nmap, sqlmap, hydra, nikto, gobuster...) em container Docker | SSE |
| **[Metasploit](https://github.com/GH05TCREW/MetasploitMCP)** | Exploits, payloads, sessões, módulos auxiliares e pós-exploração via msfrpcd | stdio |

### Setup rápido

```bash
# Instala todos os MCP servers
./tools/mcp/setup.sh

# Ou individualmente
./tools/mcp/setup.sh --semgrep
./tools/mcp/setup.sh --kali
./tools/mcp/setup.sh --metasploit
./tools/mcp/setup.sh --burp
```

### Configuração

O arquivo [`.mcp.json`](.mcp.json) na raiz do projeto configura todos os servers
para Claude Code e editores compatíveis. Copie `.env.example` para `.env` e
preencha os tokens/senhas:

```bash
cp .env.example .env
# Edite .env com suas credenciais
```

### Docker Compose (stack completa)

Levanta ShellForge + Kali MCP + msfrpcd em uma rede Docker compartilhada:

```bash
docker compose -f docker-compose.mcp.yml up -d
```

| Serviço | Porta | Descrição |
|---|---|---|
| `shellforge` | 5678 | Interface web do ShellForge |
| `kali-mcp` | 8000 | Kali MCP Server (SSE) |
| `msfrpcd` | 55553 | Metasploit RPC daemon |

### Ferramentas expostas por server

<details>
<summary><strong>Semgrep MCP</strong></summary>

| Ferramenta | Descrição |
|---|---|
| `security_check` | Scan de código por vulnerabilidades |
| `semgrep_scan` | Scan com config string customizada |
| `semgrep_scan_with_custom_rule` | Scan com regra YAML customizada |
| `get_abstract_syntax_tree` | AST do código analisado |
| `semgrep_findings` | Findings da plataforma Semgrep AppSec |
| `supported_languages` | Linguagens suportadas |

Requer: `uv` ou `pipx`. Token opcional: `SEMGREP_APP_TOKEN`.
</details>

<details>
<summary><strong>Burp Suite MCP</strong></summary>

Conecta ao Burp Suite Professional via proxy SSE (`http://127.0.0.1:9876`).
As ferramentas são derivadas automaticamente dos módulos do Burp — scanner,
proxy, repeater, intruder, etc.

Requer: Java, Burp Suite Professional com extensão MCP carregada.
</details>

<details>
<summary><strong>Kali MCP</strong></summary>

| Categoria | Ferramentas |
|---|---|
| Recon | `port_scan`, `dns_enum`, `network_discovery`, `subdomain_enum`, `recon_auto` |
| Web | `vulnerability_scan`, `web_enumeration`, `web_audit`, `spider_website`, `ssl_analysis` |
| Exploit | `hydra_attack`, `payload_generate`, `reverse_shell`, `exploit_search` |
| Análise | `encode_decode`, `hash_identify`, `parse_nmap`, `create_report` |
| Sessões | `session_create`, `session_list`, `session_switch`, `session_history` |

Requer: Docker. Roda em container Kali Linux com 50+ ferramentas pré-instaladas.
</details>

<details>
<summary><strong>Metasploit MCP</strong></summary>

| Ferramenta | Descrição |
|---|---|
| `list_exploits` | Lista exploits com filtro por plataforma/arquitetura |
| `list_payloads` | Lista payloads disponíveis |
| `run_exploit` | Executa um exploit |
| `run_auxiliary_module` | Executa módulo auxiliar |
| `run_post_module` | Executa módulo pós-exploração |
| `generate_payload` | Gera payload e salva localmente |
| `list_active_sessions` | Lista sessões abertas |
| `send_session_command` | Envia comando a uma sessão |
| `start_listener` | Inicia handler/listener |
| `stop_job` | Encerra job |

Requer: Python (uv/pip), msfrpcd rodando. Variável: `MSF_PASSWORD`.
</details>

---

## Arquitetura

```
ShellForge/
├── bin/revshell-cli.js      # CLI — parseArgs, pidfile, daemon, TLS, abre navegador
├── server.js                # Servidor HTTP — rotas, auth, rate limiting, listeners, MSF
├── msfrpc.js                # Cliente Metasploit RPC — msgpack encoder/decoder puro
├── data.json                # Dataset de payloads, listeners e shells
├── public/
│   ├── index.html           # SPA — carrega Preact, htm e app.js
│   ├── app.js               # Componentes Preact (~1400 linhas, sem build step)
│   ├── lib.js               # Funções puras: placeholders, encoding, validação
│   ├── style.css            # Tema terminal verde + claro + alto contraste
│   ├── theme-preload.js     # Aplica tema salvo antes do 1º paint
│   └── vendor/              # Preact 10 + hooks + htm (bundled, sem CDN)
├── tools/mcp/
│   ├── setup.sh             # Script de instalação dos MCP servers
│   └── .gitignore           # Ignora repos clonados e JARs compilados
├── test/                    # 115 testes (node --test nativo)
├── .mcp.json                # Config MCP para Claude Code/Desktop
├── .env.example             # Template de variáveis de ambiente
├── docker-compose.mcp.yml   # Stack completa: ShellForge + Kali + msfrpcd
├── Dockerfile               # Node 22-slim, nc, socat, openssl, non-root
├── .github/workflows/ci.yml # CI: Node 20 + 22
└── LICENSE                  # MIT
```

### Decisões de design

| Decisão | Motivo |
|---|---|
| Zero deps em runtime | Roda em qualquer máquina com Node.js, sem `npm install` |
| Preact + htm (vendor local) | CSP `script-src 'self'` bloqueia CDN; sem build step |
| msgpack puro Node.js | Protocolo obrigatório do msfrpcd; evita dependência npm |
| `spawn` com array de args | Nenhum input do usuário passa por shell — evita command injection |
| Cookie HttpOnly + `timingSafeEqual` | Token nunca exposto no DOM; comparação em tempo constante |
| SSE para output de listener | Push nativo sem polling; replay do histórico na reconexão |
| Rate limit estrito | Protege rotas que disparam processos externos |

---

## Testes

```bash
# Rodar os 115 testes automatizados
npm test

# Relatório de cobertura (Node 20+)
npm run coverage

# Lint e formatação
npm run lint
npm run format:check
```

| Arquivo | Testes | Cobertura |
|---|---|---|
| `test/lib.test.js` | 20 | Funções puras: placeholders, encoding, validação |
| `test/server.test.js` | 35 | Auth, rate limits, CSP, headers, SSE, msfrpc 32 MB |
| `test/functional.test.js` | 53 | Servidor real: listener lifecycle, MSF IDs, race conditions |
| `test/bin.test.js` | 11 | Parser da CLI: flags, subcomandos, validação de porta |

A suite usa `node --test` nativo (Node 18+), sem framework externo.
CI roda **Node 20 + 22** via GitHub Actions.

---

## Segurança

<details>
<summary><strong>Autenticação</strong></summary>

- Token de 32 bytes (`crypto.randomBytes`) gerado na inicialização
- Cookie **HttpOnly + SameSite=Strict + Max-Age=86400**
- Header `X-ShellForge-Token` para CLI/scripts
- `crypto.timingSafeEqual` em tempo constante
</details>

<details>
<summary><strong>Validação de entrada</strong></summary>

- Parâmetros de `/api/msfvenom` validados por regex
- Body POST limitado a **4096 bytes**
- Opções MSF achatadas a 1 nível (chaves ≤64, valores ≤512 chars)
- Output msfvenom truncado a **512 KB**
- Respostas msfrpcd limitadas a **32 MB**; msgpack com profundidade máx. 100
</details>

<details>
<summary><strong>Proteções de execução</strong></summary>

- `spawn` com **array de argumentos** — sem shell
- Logs com `mode: 0o600`; proteção contra symlink attack
- stdin do listener exposto como pipe (sem execução arbitrária)
</details>

<details>
<summary><strong>Headers HTTP</strong></summary>

| Header | Valor |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; style-src 'self'; script-src 'self'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
</details>

<details>
<summary><strong>Limites</strong></summary>

| Recurso | Limite |
|---|---|
| Rate limit global | 200 req / 10 s por IP |
| Rate limit estrito | 10 req / 60 s por IP |
| Listeners simultâneos | 10 |
| Clientes SSE por porta | 5 |
| Consoles MSF simultâneos | 10 |
| Idle timeout listener | 30 minutos |
| Idle timeout console MSF | 60 minutos |
</details>

### HTTPS / TLS

```bash
shellforge --tls --port 5678
```

Certificado RSA 2048 auto-assinado gerado em `~/.config/shellforge/` na
primeira execução (válido por 10 anos). Use `--tls` sempre que o token
possa trafegar por rede não confiável.

### Docker

```bash
docker build -t shellforge .
docker run --rm -p 127.0.0.1:5678:5678 shellforge
```

Imagem baseada em `node:22-slim` com `nc`, `socat` e `openssl`.
Roda como usuário não-root (`uid 1001`). Health check em `/api/ping` a cada 30s.

---

## Licença

[MIT](LICENSE) — Copyright (c) 2026 vinniboy021-blip
