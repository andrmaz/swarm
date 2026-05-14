# Project layout

## `src/mastra` tree

| Folder                 | Purpose                                                                     |
| ---------------------- | --------------------------------------------------------------------------- |
| `src/mastra`           | Entry point for Mastra-related code and configuration.                      |
| `src/mastra/agents`    | Agent definitions: behavior, goals, tools.                                  |
| `src/mastra/workflows` | Multi-step workflows orchestrating agents and tools.                        |
| `src/mastra/tools`     | Reusable tools agents can call.                                             |
| `src/mastra/mcp`       | _(Optional)_ Custom MCP servers to expose tools externally.                 |
| `src/mastra/scorers`   | _(Optional)_ Scorers for evaluating agent performance over time.            |
| `src/mastra/public`    | _(Optional)_ Copied into `.build/output` at build time for runtime serving. |

## Top-level project files (Mastra-related)

| File                  | Purpose                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `src/mastra/index.ts` | Central Mastra configuration and registration.                                                     |
| `.env.example`        | Environment variable template; copy to `.env` for local secrets (see [boundaries](boundaries.md)). |
| `package.json`        | Dependencies and npm scripts.                                                                      |
| `tsconfig.json`       | TypeScript compiler options, path aliases, build output.                                           |
