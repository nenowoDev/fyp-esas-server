# ── Stage 1: deps ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS deps

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

# ── Stage 2: runtime ───────────────────────────────────────────────────────────
FROM node:20-alpine AS runtime

WORKDIR /app

# Non-root user for security
RUN addgroup -S sdary && adduser -S sdary -G sdary

# Copy deps from stage 1
COPY --from=deps /app/node_modules ./node_modules

# Copy source
COPY src/ ./src/
COPY package.json ./

# The service account key is mounted at runtime via a Docker volume or secret,
# NOT baked into the image.
# Expected at: /run/secrets/firebase-service-account.json
# or mounted to wherever FIREBASE_SERVICE_ACCOUNT_PATH points in .env

RUN chown -R sdary:sdary /app
USER sdary

EXPOSE 3000

CMD ["node", "src/index.js"]
