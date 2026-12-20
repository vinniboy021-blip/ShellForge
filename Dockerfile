FROM node:22-slim

# Instala ferramentas opcionais de listener (nc, socat) e openssl para TLS
RUN apt-get update && apt-get install -y --no-install-recommends \
    netcat-openbsd \
    socat \
    openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copia apenas os arquivos necessários para runtime (sem devDependencies)
COPY package.json ./
COPY server.js msfrpc.js data.json ./
COPY bin/ ./bin/
COPY public/ ./public/

# Cria usuário não-root para rodar o servidor
RUN addgroup --system --gid 1001 shellforge \
  && adduser --system --uid 1001 --ingroup shellforge shellforge \
  && chown -R shellforge:shellforge /app

USER shellforge

# Porta padrão
EXPOSE 5678

# Variáveis de ambiente configuráveis
ENV SF_PORT=5678 \
    SF_HOST=0.0.0.0

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+process.env.SF_PORT+'/api/ping', r => process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["node", "bin/revshell-cli.js"]
CMD ["--host", "0.0.0.0", "--no-open"]
