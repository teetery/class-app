# syntax=docker/dockerfile:1
# Needs Node 22.13 or newer (built-in SQLite). The official node:22 images qualify.

# ---- install dependencies ----
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

# ---- build ----
FROM node:22-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Only used to show the right placeholder on the sign-in page.
ARG NEXT_PUBLIC_EMAIL_DOMAIN=pitt.edu
ENV NEXT_PUBLIC_EMAIL_DOMAIN=$NEXT_PUBLIC_EMAIL_DOMAIN \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ---- run ----
FROM node:22-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATA_DIR=/data
# The database file and its daily backups live in /data. Mount a volume there.
RUN mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Run exactly ONE copy of this container: live updates are kept in memory.
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
