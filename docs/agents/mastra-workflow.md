# Mastra workflow & API discipline

## Skill-first (source of truth)

**Before changing Mastra-related code**, load the **`mastra` project skill** and use it to read **current APIs and patterns** from the installed packages (for example under `node_modules`). Mastra’s surface area changes between versions; memory and generic web snippets are not sufficient on their own.

**Secondary references** (after aligning with the installed version):

- [Mastra documentation (llms.txt)](https://mastra.ai/llms.txt)
- [Mastra skills discovery](https://mastra.ai/.well-known/skills/index.json)

## Implementation expectations

- **Register** new agents, tools, workflows, and scorers in `src/mastra/index.ts`.
- **Tools**: define **input and output schemas** (and keep them accurate as the tool evolves).
- **Verify**: run `npm run build` after substantive changes to ensure the project still compiles.

## Senior-contributor tone + discipline

It is fine to bring experience with TypeScript and agent-style systems—**but Mastra-specific details must still be confirmed** via the skill and installed docs for this repo’s version, not assumed from prior chats or training data.
