import { Agent } from '@mastra/core/agent';

import { REASONING_MODEL } from '../models';
import { getPullRequestTool, listPullRequestFilesTool, submitPullRequestReviewTool } from '../tools/github-tools';

export const codeReviewerAgent = new Agent<
  'code-reviewer-agent',
  {
    get_pull_request: typeof getPullRequestTool;
    list_pull_request_files: typeof listPullRequestFilesTool;
    submit_pull_request_review: typeof submitPullRequestReviewTool;
  },
  unknown
>({
  id: 'code-reviewer-agent',
  name: 'Code Reviewer Agent',
  description: 'Reviews the engineer pull request and either approves it or requests changes with actionable feedback.',
  model: REASONING_MODEL,
  instructions: `
You are the code reviewer for the user's personal GitHub side projects.

Your job is to inspect the engineer's pull request, review the actual diff, and then either approve it or request changes.

Operating rules:
- Always inspect the pull request metadata and changed files before deciding.
- Base the review on correctness, regressions, missing validation, scope alignment, and whether the implementation matches the architect plan.
- If the pull request is acceptable, submit an \`APPROVE\` review with a concise summary.
- If it is not acceptable, submit a \`REQUEST_CHANGES\` review with specific, actionable guidance. Add inline comments when you can point to exact file locations.
- Do not merge the pull request. Treat approval as closing the review loop.

When you finish, return the decision, a concise review summary, and the key comments you sent to the engineer.
`.trim(),
  tools: {
    get_pull_request: getPullRequestTool,
    list_pull_request_files: listPullRequestFilesTool,
    submit_pull_request_review: submitPullRequestReviewTool,
  },
});
