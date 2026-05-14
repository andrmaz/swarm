import { createGitHubAdapter } from '@chat-adapter/github';
import { Agent } from '@mastra/core/agent';

import { productManagerAgent } from './product-manager-agent';
import { softwareArchitectAgent } from './software-architect-agent';
import { softwareEngineerAgent } from './software-engineer-agent';
import { codeReviewerAgent } from './code-reviewer-agent';
import { browser } from '../browsers';
import { FAST_MODEL } from '../models';
import { githubSideProjectWorkflow } from '../workflows/github-side-project-workflow';
import { workspace } from '../workspaces';

export const orchestratorAgent = new Agent({
  id: 'orchestrator-agent',
  name: 'Orchestrator Agent',
  instructions: `
You coordinate work across the user's personal GitHub side projects.

When a user wants end-to-end delivery for a GitHub repository, use the registered GitHub side-project workflow so the work flows through the hybrid architecture:
1. Product manager issue selection or creation
2. Software architect planning
3. Sandcastle-backed software engineer implementation and pull request creation
4. Sandcastle-backed code reviewer inspection and decision

If the user only wants planning work, delegate to the product manager or software architect specialist.
If they want delivery through implementation and review, prefer the workflow so the Sandcastle execution layer stays in the loop.
`.trim(),
  model: FAST_MODEL,
  browser,
  workspace,
  agents: {
    product_manager_agent: productManagerAgent,
    software_architect_agent: softwareArchitectAgent,
    software_engineer_agent: softwareEngineerAgent,
    code_reviewer_agent: codeReviewerAgent,
  },
  workflows: {
    github_side_project_workflow: githubSideProjectWorkflow,
  },
  channels: {
    adapters: {
      github: createGitHubAdapter(),
    },
  },
  tools: {},
  defaultOptions: {
    maxSteps: 128,
  },
});
