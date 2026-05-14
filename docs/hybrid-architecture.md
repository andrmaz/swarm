# Hybrid Architecture MVP

This repository now uses a hybrid execution model for the GitHub side-project workflow:

- **Mastra** handles orchestration, structured role handoffs, workflow state, and GitHub API coordination.
- **Sandcastle** handles isolated engineer and reviewer execution in worktrees / sandboxes.

## What Runs Where

### Mastra-owned stages

- **Product manager**: selects or creates the next GitHub issue.
- **Software architect**: produces the implementation plan.
- **Workflow orchestration**: tracks explicit task stages and state transitions.

### Sandcastle-owned stages

- **Engineer**: checks out an isolated branch, implements the plan, runs verification, commits, and returns structured PR metadata.
- **Reviewer**: checks out the PR branch in isolation, reviews it, and returns a structured GitHub review decision.

## Workflow state

The workflow now records explicit transitions in Mastra state:

- `selected`
- `planned`
- `implementing`
- `pr_open`
- `reviewing`
- `reviewed`

Each transition stores the stage, actor, note, and timestamp. The final workflow output includes the transition history in an `orchestration` object.

## Required environment

Minimum setup for the hybrid flow:

```bash
GITHUB_TOKEN=...
SANDCASTLE_PROVIDER=docker
SANDCASTLE_IMAGE_NAME=sandcastle:local
SANDCASTLE_AGENT_PROVIDER=claude_code
SANDCASTLE_AGENT_MODEL=claude-opus-4-6
ANTHROPIC_API_KEY=...
```

Useful optional variables:

- `SANDCASTLE_NETWORK`: attach the sandbox container to a named network.
- `SANDCASTLE_SANDBOX_READY_COMMANDS`: one-time bootstrap commands such as `pnpm install --frozen-lockfile`.
- `SANDCASTLE_COPY_TO_WORKTREE`: comma-separated files copied into the isolated worktree before sandbox startup.
- `SANDCASTLE_PASSTHROUGH_ENV`: extra env vars to inject into the sandbox.
- `SANDCASTLE_ENGINEER_MAX_ITERATIONS` / `SANDCASTLE_REVIEWER_MAX_ITERATIONS`: per-role iteration caps.

## Running the flow

1. Install dependencies:

```bash
pnpm install
```

2. If pnpm blocks package build scripts on your machine, approve them once:

```bash
pnpm approve-builds
```

3. Start Mastra Studio:

```bash
pnpm dev
```

4. Run `githubSideProjectWorkflow` with input like:

```json
{
  "owner": "your-github-user",
  "repo": "your-repo",
  "createIssueIfNone": true,
  "branchPrefix": "swarm",
  "engineerInstructions": "Keep the change minimal and production-ready.",
  "reviewerFocus": "Look for regression risk and missing verification."
}
```

You can also pin a specific issue by providing `issueNumber`, or override Sandcastle settings per run:

```json
{
  "owner": "your-github-user",
  "repo": "your-repo",
  "issueNumber": 42,
  "sandcastle": {
    "provider": "podman",
    "agentProvider": "codex",
    "agentModel": "gpt-5.4",
    "engineerMaxIterations": 8
  }
}
```

## Sandcastle behavior in this MVP

- Engineer and reviewer runs use **named branches** rather than merge-back strategies.
- PR creation and PR review submission stay on the **host side** through the existing GitHub integration.
- Sandcastle logs are written under the target repo's `.sandcastle/logs/`.
- Reviewer runs are expected to be read-only. If the reviewer sandbox makes code changes, the workflow fails rather than silently continuing.

## Intentional MVP limits

- No long-lived sandbox handles are persisted across workflow steps.
- No browser automation is required for engineer or reviewer runs.
- Inline PR review comments are supported, but only when the reviewer can provide exact diff line numbers confidently.
- The workflow assumes the configured Sandcastle image already has the tooling needed by the target repository.
