FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    DATA_DIR=/app/data

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node server.js postgres-store.js store-crypto.js encrypt-store.js restore-store.js migrate-to-postgres.js rotate-postgres-key.js index.html landing.html landing.js styles.css startup.js dashboard-greeting.js app.js catalog-restore.js manifest.webmanifest sunwise-icon.svg service-worker.js robots.txt ./
COPY --chown=node:node sizing-core.js catalog-specs.js quote-review.js account-settings.js workspace-features.js survey-engineering.js agent-survey-review.js peak-sun-hours.json ./
COPY --chown=node:node shared/ ./shared/
COPY --chown=node:node server/ ./server/
RUN mkdir -p /app/data && chown node:node /app/data

USER node
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "server.js"]
