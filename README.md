# ShellForge

Ferramenta CLI que levanta uma interface web interativa (estilo terminal) para
gerar reverse shells, bind shells, payloads MSFVenom/HoaxShell e comandos de
listener, além de integração com a API RPC do Metasploit.

> Uso restrito a laboratórios próprios, CTFs e engajamentos de pentest/red team
> com autorização. Não use contra sistemas sem permissão explícita.

## Requisitos

- Node.js >= 18 (testado em 18/20/22/24 via CI). Em runtime, zero
  dependências externas — `eslint`/`prettier` são só `devDependencies` para
  quem for contribuir, não são necessárias para rodar a ferramenta.

## Instalação / execução

```bash
cd shellforge
node bin/revshell-cli.js
```

Ou torne executável e registre como comando global (validado com `npm link`):

```bash
chmod +x bin/revshell-cli.js
npm link
shellforge
```

## Opções

```
shellforge [opcoes]              inicia o servidor (foreground por padrao)
shellforge stop [--port <porta>] encerra um servidor rodando em background
shellforge status [--port <porta>] mostra se ha um servidor rodando

  -p, --port <porta>   Porta do servidor web (padrao: 5678)
  -H, --host <host>    Host de bind do servidor (padrao: 127.0.0.1)
      --expose         Faz bind em 0.0.0.0 (acessivel na rede) - cuidado
  -d, --daemon         Roda em background (desacoplado do terminal)
      --no-open        Nao abrir o navegador automaticamente
  -h, --help           Mostra ajuda
```

Por padrão o servidor **só escuta em `127.0.0.1`** (a interface não tem
autenticação, então expor na rede do engajamento deixaria qualquer host
visualizar/baixar os payloads). Use `--expose` apenas quando tiver certeza
de que ninguém mais tem acesso à rede/porta.

Se a porta já estiver em uso, o erro é tratado e uma mensagem clara sugere
outra porta ou `shellforge stop`, em vez de uma stack trace crua do Node.

Exemplos:

```bash
shellforge --port 8080 --no-open

# roda em background (sobrevive ao fechar o terminal) e guarda um pidfile
shellforge --daemon --port 8080

# consulta e encerra depois
shellforge status --port 8080
shellforge stop --port 8080
```

## Funcionalidades da interface web

- Define **IP (LHOST)**, **porta (LPORT)** e **shell** (`bash`, `sh`,
  `powershell`, `cmd`, etc.) e vê todos os payloads já preenchidos.
- Botão **"detectar IP local"**: consulta `/api/ips` e preenche o LHOST com
  um IP de interface não-loopback da própria máquina atacante.
- Filtros por **sistema** (linux/windows/mac) e por **categoria**
  (ReverseShell, BindShell, MSFVenom, HoaxShell, Assembled).
- Busca textual por nome ou trecho do comando.
- Clique em qualquer comando (ou no botão "copiar") para copiar para a área
  de transferência.
- Seção de **listener**: gera o comando correspondente (`nc`, `ncat`,
  `socat`, `rlwrap`, `msfconsole`, `pwncat`, `hoaxshell`, etc.) já com a porta
  preenchida, para rodar na máquina atacante antes de disparar o payload.
- **Listener automático**: inicia e encerra `nc`/`ncat`/`socat`/`rlwrap`/
  `pwncat-cs` via API, com saída transmitida por SSE em tempo real.
- **MSFVenom**: gera payloads binários/texto via `msfvenom` real, com opção
  de download do arquivo resultante.
- **Metasploit RPC**: conecta ao `msfrpcd`, gerencia sessões interativas,
  consoles msfconsole, jobs e busca/execução de módulos.
- Botão **"baixar"** em cada payload: salva o comando como arquivo local com
  extensão inferida pelo conteúdo (`.sh`, `.ps1`, `.bat`, `.py`, etc.).
- **Codificação de saída**: `base64`, `base64` UTF-16LE (PowerShell
  `-EncodedCommand`) ou URL-encode.
- **Favoritos** (★): marque os payloads mais usados; filtro "somente
  favoritos". Persistido no `localStorage`.
- **Tema**: terminal (escuro), claro e alto contraste. Persistido por navegador.
- **Alvos salvos**: salve conjuntos nomeados de IP/porta/shell.
- **Atalhos de teclado**: `/` foca a busca, `Esc` limpa, `Enter` copia o
  primeiro resultado.
- **Persistência de sessão**: último IP/porta/shell/codificação restaurados
  ao reabrir a página.
- **Responsivo**: layout adaptado para telas estreitas.

## Estrutura

```
shellforge/
├── bin/revshell-cli.js    # entrypoint CLI (parse de args, pidfile, daemon, abre navegador)
├── server.js              # servidor HTTP (sem dependências externas em runtime)
├── msfrpc.js              # cliente Metasploit RPC (msgpack puro Node.js)
├── data.json              # payloads extraídos de js/data.js do cheatsheet
├── public/
│   ├── index.html         # interface web (tema terminal)
│   ├── theme-preload.js   # aplica o tema salvo antes do 1o paint (externo por causa da CSP)
│   ├── lib.js             # funções puras (validação, encoding, etc.)
│   ├── app.js             # lógica do front-end (Preact + htm, sem build step)
│   ├── style.css          # estilo "terminal verde" + temas claro/alto-contraste
│   └── vendor/            # Preact 10, preact-hooks e htm (UMD, servidos localmente)
├── test/
│   ├── lib.test.js        # testes das funções puras do front-end
│   ├── server.test.js     # testes de integração HTTP
│   └── bin.test.js        # testes do parser de argumentos da CLI
├── eslint.config.js
├── .prettierrc.json / .prettierignore
└── README.md
```

## Endpoints da API local

- `GET /api/data` — retorna todo o dataset de payloads/listeners/shells.
- `GET /api/ips` — retorna os IPs de rede não-loopback da máquina local.
- `POST /api/listener/start` — inicia um listener (nc/ncat/socat/etc.).
- `POST /api/listener/stop` — encerra um listener ativo.
- `GET /api/listener/status` — lista listeners ativos.
- `GET /api/listener/events/:port` — SSE com saída em tempo real do listener.
- `POST /api/msfvenom` — executa `msfvenom` e retorna o payload.
- `POST /api/msf/connect` — conecta ao msfrpcd.
- `GET /api/msf/sessions` — lista sessões Metasploit.
- e demais rotas `/api/msf/*` para sessões, consoles, jobs e módulos.

## Testes, lint e formatação

```bash
npm install   # instala eslint/prettier (devDependencies)
npm test      # testes automatizados (node --test)
npm run lint  # ESLint
npm run format:check   # verifica formatação (Prettier)
npm run format          # aplica a formatação
```
