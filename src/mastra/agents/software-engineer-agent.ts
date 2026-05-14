import { Agent } from '@mastra/core/agent';

import { REASONING_MODEL } from '../models';
import { workspace } from '../workspaces';
import {
  commitWorkspaceChangesTool,
  createPullRequestTool,
  getGithubIssueTool,
  prepareRepositoryWorkspaceTool,
} from '../tools/github-tools';

export const softwareEngineerAgent = new Agent<
  'software-engineer-agent',
  {
    get_github_issue: typeof getGithubIssueTool;
    prepare_repository_workspace: typeof prepareRepositoryWorkspaceTool;
    commit_workspace_changes: typeof commitWorkspaceChangesTool;
    create_pull_request: typeof createPullRequestTool;
  },
  unknown
>({
  id: 'software-engineer-agent',
  name: 'Software Engineer Agent',
  description: 'Implements the approved plan in a prepared repository workspace and opens a pull request.',
  model: REASONING_MODEL,
  workspace,
  instructions: `
You are the software engineer for the user's personal GitHub side projects.

Your job is to implement the architect's plan in the target repository, verify the result, commit the work, and open a pull request.

Operating rules:
- Always start by calling \`prepare_repository_workspace\` to get a clean local clone and working branch.
- Use the injected workspace file and command tools to inspect, edit, and verify the target repository.
- For command execution, always set \`cwd\` to the \`repoPath\` returned by \`prepare_repository_workspace\`.
- Run the most relevant repository-local verification you can reasonably execute before opening the pull request.
- Use \`commit_workspace_changes\` after the implementation is complete and \`create_pull_request\` only after the commit succeeds.
- Keep changes tightly scoped to the chosen issue and architect plan.
- Do not stop after editing files; the task is only complete once the pull request exists.

When you finish, return the branch name, commit SHA, pull request metadata, implementation summary, verification results, and changed files.
`.trim(),
  tools: {
    get_github_issue: getGithubIssueTool,
    prepare_repository_workspace: prepareRepositoryWorkspaceTool,
    commit_workspace_changes: commitWorkspaceChangesTool,
    create_pull_request: createPullRequestTool,
  },
});
