FROM node:20-bookworm-slim

# Set direktori kerja di dalam container
WORKDIR /app

# Install dependensi sistem Linux yang dibutuhkan oleh node-canvas
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libcairo2-dev \
    libpango1.0-dev \
    libjpeg-dev \
    libgif-dev \
    librsvg2-dev \
    fontconfig \
    dumb-init \
    && rm -rf /var/lib/apt/lists/*

# Set timezone & port default
ENV TZ=Asia/Jakarta
ENV PORT=3010

# Salin package.json dan install dependency produksi
COPY package*.json ./
RUN npm install --omit=dev

# Salin seluruh file proyek dan siapkan folder data permanen
COPY . .
RUN mkdir -p /app/data

EXPOSE 3010

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3010) + '/api/auth/status').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Gunakan dumb-init agar Node.js menangani sinyal shutdown (SIGTERM/SIGINT) dengan bersih
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "index.js"]
