#!/usr/bin/env bash
set -euo pipefail

# ShellForge MCP Integration Setup
# Instala e configura os MCP servers para uso com Claude Code/Desktop.
#
# Uso: ./tools/mcp/setup.sh [--all | --semgrep | --burp | --kali | --metasploit]
# Sem argumentos instala todos.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
MCP_DIR="$SCRIPT_DIR"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

info()  { echo -e "${CYAN}[*]${NC} $1"; }
ok()    { echo -e "${GREEN}[+]${NC} $1"; }
warn()  { echo -e "${YELLOW}[!]${NC} $1"; }
err()   { echo -e "${RED}[-]${NC} $1"; }

# ── Verificações ──────────────────────────────────────────────────────

check_cmd() {
  command -v "$1" &>/dev/null
}

require_cmd() {
  if ! check_cmd "$1"; then
    err "$1 não encontrado. Instale antes de continuar."
    return 1
  fi
}

# ── Semgrep MCP ───────────────────────────────────────────────────────

setup_semgrep() {
  info "Configurando Semgrep MCP Server..."

  if check_cmd uvx; then
    uvx semgrep-mcp --help &>/dev/null 2>&1 && ok "semgrep-mcp já disponível via uvx" && return 0
  fi

  if check_cmd pipx; then
    info "Instalando semgrep-mcp via pipx..."
    pipx install semgrep-mcp
  elif check_cmd pip; then
    info "Instalando semgrep-mcp via pip..."
    pip install --user semgrep-mcp
  elif check_cmd uv; then
    info "semgrep-mcp será executado via uvx (uv já instalado)"
  else
    err "Instale uv, pipx ou pip para usar o Semgrep MCP."
    echo "  curl -LsSf https://astral.sh/uv/install.sh | sh"
    return 1
  fi

  ok "Semgrep MCP configurado."
  if [ -z "${SEMGREP_APP_TOKEN:-}" ]; then
    warn "SEMGREP_APP_TOKEN não definido. Para integração com a plataforma:"
    echo "  export SEMGREP_APP_TOKEN=<seu_token>"
    echo "  Obtenha em: https://semgrep.dev/orgs/-/settings/tokens/api"
  fi
}

# ── Burp Suite MCP ────────────────────────────────────────────────────

setup_burp() {
  info "Configurando Burp Suite MCP Server..."

  require_cmd java || return 1
  require_cmd git  || return 1

  local burp_dir="$MCP_DIR/burp-mcp-server"

  if [ -d "$burp_dir" ]; then
    info "Repositório já clonado, atualizando..."
    git -C "$burp_dir" pull --ff-only 2>/dev/null || true
  else
    info "Clonando PortSwigger/mcp-server..."
    git clone https://github.com/PortSwigger/mcp-server.git "$burp_dir"
  fi

  info "Compilando extensão..."
  cd "$burp_dir"
  if [ -f gradlew ]; then
    chmod +x gradlew
    ./gradlew embedProxyJar
    local jar
    jar=$(find build/libs -name '*proxy*.jar' 2>/dev/null | head -1)
    if [ -n "$jar" ]; then
      cp "$jar" "$MCP_DIR/burp-mcp-proxy.jar"
      ok "Proxy JAR copiado para tools/mcp/burp-mcp-proxy.jar"
    else
      warn "JAR do proxy não encontrado. Verifique o build."
    fi
  else
    err "gradlew não encontrado no repositório."
    return 1
  fi

  cd "$PROJECT_DIR"

  ok "Burp MCP configurado."
  echo "  1. Carregue build/libs/burp-mcp-all.jar no Burp Suite (Extensions → Add)"
  echo "  2. Ative o MCP server na aba MCP do Burp"
  echo "  3. O proxy JAR conecta Claude ao Burp via SSE em http://127.0.0.1:9876"
}

# ── Kali MCP ──────────────────────────────────────────────────────────

setup_kali() {
  info "Configurando Kali MCP Server..."

  require_cmd docker || return 1

  local kali_dir="$MCP_DIR/kali-mcp"

  if [ -d "$kali_dir" ]; then
    info "Repositório já clonado, atualizando..."
    git -C "$kali_dir" pull --ff-only 2>/dev/null || true
  else
    info "Clonando k3nn3dy-ai/kali-mcp..."
    git clone https://github.com/k3nn3dy-ai/kali-mcp.git "$kali_dir"
  fi

  info "Construindo imagem Docker..."
  docker build -t kali-mcp-server "$kali_dir"

  ok "Kali MCP configurado."
  echo "  Iniciar: docker run --rm -p 127.0.0.1:8000:8000 kali-mcp-server"
  echo "  Ou:      docker compose -f docker-compose.mcp.yml up kali-mcp -d"
  echo "  SSE em:  http://localhost:8000/sse"
}

# ── Metasploit MCP ────────────────────────────────────────────────────

setup_metasploit() {
  info "Configurando Metasploit MCP Server..."

  require_cmd git || return 1

  local msf_dir="$MCP_DIR/MetasploitMCP"

  if [ -d "$msf_dir" ]; then
    info "Repositório já clonado, atualizando..."
    git -C "$msf_dir" pull --ff-only 2>/dev/null || true
  else
    info "Clonando GH05TCREW/MetasploitMCP..."
    git clone https://github.com/GH05TCREW/MetasploitMCP.git "$msf_dir"
  fi

  if check_cmd uv; then
    info "Instalando dependências via uv..."
    cd "$msf_dir"
    uv sync 2>/dev/null || uv pip install -r requirements.txt 2>/dev/null || true
    cd "$PROJECT_DIR"
  elif check_cmd pip; then
    info "Instalando dependências via pip..."
    pip install --user -r "$msf_dir/requirements.txt"
  else
    warn "Instale uv ou pip para as dependências Python."
    echo "  curl -LsSf https://astral.sh/uv/install.sh | sh"
  fi

  ok "Metasploit MCP configurado."
  echo "  1. Inicie msfrpcd: msfrpcd -P senha -S -a 127.0.0.1"
  echo "  2. Defina: export MSF_PASSWORD=senha"
  echo "  3. O MCP server conecta via RPC ao msfrpcd"
}

# ── Main ──────────────────────────────────────────────────────────────

echo ""
echo -e "${GREEN}┌──────────────────────────────────────────┐${NC}"
echo -e "${GREEN}│   ShellForge — MCP Integration Setup     │${NC}"
echo -e "${GREEN}└──────────────────────────────────────────┘${NC}"
echo ""

targets=("${@:-}")
if [ ${#targets[@]} -eq 0 ] || [ "${targets[0]}" = "--all" ]; then
  targets=("--semgrep" "--burp" "--kali" "--metasploit")
fi

for target in "${targets[@]}"; do
  case "$target" in
    --semgrep)    setup_semgrep    || true; echo "" ;;
    --burp)       setup_burp       || true; echo "" ;;
    --kali)       setup_kali       || true; echo "" ;;
    --metasploit) setup_metasploit || true; echo "" ;;
    *)            err "Opção desconhecida: $target"
                  echo "Uso: $0 [--all | --semgrep | --burp | --kali | --metasploit]"
                  exit 1 ;;
  esac
done

echo -e "${GREEN}[+] Setup concluído.${NC}"
echo ""
echo "Próximos passos:"
echo "  1. Configure as variáveis de ambiente necessárias (.env ou shell)"
echo "  2. Use .mcp.json com Claude Code/Desktop para conectar aos servers"
echo "  3. Ou inicie tudo com: docker compose -f docker-compose.mcp.yml up -d"
echo ""
