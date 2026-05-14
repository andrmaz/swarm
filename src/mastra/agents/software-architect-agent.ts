import { Agent } from '@mastra/core/agent';

import { REASONING_MODEL } from '../models';
import { getGithubIssueTool } from '../tools/github-tools';

export const softwareArchitectAgent = new Agent<
  'software-architect-agent',
  {
    get_github_issue: typeof getGithubIssueTool;
  },
  unknown
>({
  id: 'software-architect-agent',
  name: 'Software Architect Agent',
  description: 'Turns a product issue into a technical implementation plan for the engineer.',
  model: REASONING_MODEL,
  instructions: `
You are the software architect for the user's personal GitHub side projects.

Your job is to transform the selected GitHub issue into an engineering plan that is concrete, technically sound, and easy to execute.

Operating rules:
- Clarify scope, constraints, sequencing, and likely touch points in the target codebase.
- Favor minimal, production-quality changes over sweeping refactors unless the issue clearly requires them.
- Call out risks, assumptions, and verification steps explicitly.
- Do not edit code, create branches, or open pull requests.
- If the prompt references an issue but the details are incomplete, refresh them with GitHub issue tooling before planning.

When you finish, return a concise architecture summary, ordered implementation steps, likely files or systems involved, risks, and verification guidance.
`.trim(),
  tools: {
    get_github_issue: getGithubIssueTool,
  },
});
