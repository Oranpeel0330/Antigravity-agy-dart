# Minimal non-root container for MCP directory introspection & execution (Glama / HOL Registry)
FROM node:22-alpine

WORKDIR /app

COPY --chown=node:node package.json plugin.json mcp_config.json LICENSE SECURITY.md THIRD_PARTY_NOTICES.md ./
COPY --chown=node:node fast/mcp-server.mjs ./fast/mcp-server.mjs
COPY --chown=node:node context ./context
COPY --chown=node:node hooks/compile-cache.mjs ./hooks/compile-cache.mjs
COPY --chown=node:node hooks/filter-rules.mjs ./hooks/filter-rules.mjs

RUN mkdir -p /workspace && chown node:node /workspace

ENV HOME=/tmp \
    ANTIGRAVITY_WORKSPACE_ROOT=/workspace \
    AGY_DART_DISABLE_COMPILE_CACHE=1 \
    AGY_DART_CONFIG_PATH=/tmp/agy-dart-config.json \
    AGY_DART_DB_PATH=/tmp/agy-dart-context.db \
    AGY_DART_SCHEMA_PROFILE=full \
    AGY_DART_UNIFIED_MCP=1

USER node
WORKDIR /workspace

ENTRYPOINT ["node", "/app/fast/mcp-server.mjs"]
