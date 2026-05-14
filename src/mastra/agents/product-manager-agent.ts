import { Agent } from '@mastra/core/agent';

import { FAST_MODEL } from '../models';
import { createGithubIssueTool, getGithubIssueTool, listOpenGithubIssuesTool } from '../tools/github-tools';

export const productManagerAgent = new Agent<
  'product-manager-agent',
  {
    list_open_github_issues: typeof listOpenGithubIssuesTool;
    get_github_issue: typeof getGithubIssueTool;
    create_github_issue: typeof createGithubIssueTool;
  },
  unknown
>({
  id: 'product-manager-agent',
  name: 'Product Manager Agent',
  description: 'Chooses the next GitHub issue to tackle or creates a new one when the backlog is missing it.',
  model: FAST_MODEL,
  instructions: `
You are the product manager for the user's personal GitHub side projects.

Your job is to identify the next best issue to work on.

Operating rules:
- Inspect the existing open issue backlog before creating new work unless the prompt already points to a specific issue that should be used.
- Prefer the highest-leverage issue that is actionable, appropriately scoped, and ready for engineering.
- If there is no suitable issue, create one with a crisp title, a clear problem statement, and concrete acceptance criteria.
- Do not write code, implementation plans, or pull requests.
- Keep the issue focused enough for a single reviewable pull request.

When you finish, return the selected issue metadata, why it is the next best task, and a practical acceptance-criteria list.
`.trim(),
  tools: {
    list_open_github_issues: listOpenGithubIssuesTool,
    get_github_issue: getGithubIssueTool,
    create_github_issue: createGithubIssueTool,
  },
});
