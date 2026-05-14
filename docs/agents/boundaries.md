# Boundaries & secrets

## Do

- Prefer **environment variables** for keys and environment-specific configuration.
- Treat **`.env` as local-only** material; keep templates and documentation in `.env.example` (or similar) instead of real secrets.

## Do not

- **Commit** `.env` files, API keys, tokens, or other secrets.
- **Hardcode** API keys or other secrets in source code.
- **Edit** `node_modules` or Mastra’s **database files** directly—use supported configuration, migrations, or documented data paths instead.

For Mastra-specific “how to wire things correctly,” follow [Mastra workflow & API discipline](mastra-workflow.md).
