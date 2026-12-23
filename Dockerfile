# syntax=docker/dockerfile:1
# Multi-stage production build for Frontier Studio MCP

FROM node:20-alpine AS builder

WORKDIR /app

# Install build dependencies
COPY package*.json tsconfig.json ./
RUN npm ci

# Copy source code and compile TypeScript
COPY src ./src
RUN npm run build

# Production runtime stage
FROM node:20-alpine AS runner

WORKDIR /app

# Install system dependencies (FFmpeg for cutting room & acoustic matching, wget for healthcheck)
RUN apk add --no-cache ffmpeg wget

ENV NODE_ENV=production
ENV MCP_TRANSPORT=sse
ENV PORT=3000
ENV HOST=0.0.0.0
ENV STUDIO_ROOT=/data/studio

# Install production dependencies only
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled artifacts and Web Studio UI
COPY --from=builder /app/dist ./dist
COPY web ./web
COPY data ./data
COPY scripts ./scripts

# Create persistent storage folder and set ownership to unprivileged node user
RUN mkdir -p /data/studio && chown -R node:node /app /data

USER node

EXPOSE 3000

# GET, not --spider: the server answers GET /health only, so a HEAD probe 404s.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/server.js"]
