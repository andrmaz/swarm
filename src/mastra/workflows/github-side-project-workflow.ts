import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';

import { productManagerAgent } from '../agents/product-manager-agent';
import { softwareArchitectAgent } from '../agents/software-architect-agent';
import { FAST_MODEL, REASONING_MODEL } from '../models';
import {
  runEngineerExecution,
  runReviewerExecution,
  type SandcastleEngineeringResult,
  type SandcastleReviewResult,
} from '../services/sandcastle-execution';

const agentPromptSchema = z.object({
  prompt: z.string().min(1),
});

const sandcastleOverridesSchema = z
  .object({
    provider: z.enum(['docker', 'podman']).optional(),
    agentProvider: z.enum(['claude_code', 'codex', 'opencode', 'pi']).optional(),
    agentModel: z.string().min(1).optional(),
    idleTimeoutSeconds: z.number().int().positive().optional(),
    engineerMaxIterations: z.number().int().positive().optional(),
    reviewerMaxIterations: z.number().int().positive().optional(),
  })
  .optional();

const workflowInputSchema = z.object({
  owner: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9_.-]+$/),
  repo: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9_.-]+$/),
  repositoryOverview: z.string().optional(),
  backlogContext: z.string().optional(),
  issueNumber: z.number().int().positive().optional(),
  createIssueIfNone: z.boolean().default(true),
  baseBranch: z.string().optional(),
  branchPrefix: z.string().default('swarm'),
  engineerInstructions: z.string().optional(),
  reviewerFocus: z.string().optional(),
  sandcastle: sandcastleOverridesSchema,
});

const selectedIssueSchema = z.object({
  issueSource: z.enum(['existing', 'created']),
  issueNumber: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  url: z.string().url(),
  labels: z.array(z.string()),
  rationale: z.string(),
  acceptanceCriteria: z.array(z.string()).min(1),
});

const architecturePlanSchema = z.object({
  summary: z.string(),
  implementationSteps: z.array(z.string()).min(1),
  filesAndSystems: z.array(z.string()).min(1),
  risks: z.array(z.string()),
  verificationSteps: z.array(z.string()).min(1),
});

const sandcastleExecutionMetadataSchema = z.object({
  provider: z.enum(['docker', 'podman']),
  agentProvider: z.enum(['claude_code', 'codex', 'opencode', 'pi']),
  agentModel: z.string(),
  branchName: z.string(),
  logFilePath: z.string().nullable(),
});

const engineeringResultSchema = z.object({
  branchName: z.string(),
  baseBranch: z.string(),
  commitSha: z.string(),
  pullRequestNumber: z.number().int().positive(),
  pullRequestUrl: z.string().url(),
  pullRequestTitle: z.string(),
  implementationSummary: z.string(),
  verificationResults: z.array(z.string()).min(1),
  changedFiles: z.array(z.string()),
  sandcastle: sandcastleExecutionMetadataSchema,
});

const reviewDecisionSchema = z.object({
  decision: z.enum(['approved', 'changes_requested']),
  reviewSummary: z.string(),
  comments: z.array(z.string()),
  reviewEvent: z.enum(['APPROVE', 'REQUEST_CHANGES']),
  pullRequestState: z.string(),
  sandcastle: sandcastleExecutionMetadataSchema,
});

const orchestrationStageSchema = z.enum(['selected', 'planned', 'implementing', 'pr_open', 'reviewing', 'reviewed']);

const orchestrationTransitionSchema = z.object({
  stage: orchestrationStageSchema,
  actor: z.enum(['product_manager', 'architect', 'engineer', 'reviewer']),
  note: z.string(),
  at: z.string(),
});

const workflowStateSchema = z.object({
  currentStage: orchestrationStageSchema.optional(),
  transitions: z.array(orchestrationTransitionSchema).optional(),
  issue: selectedIssueSchema.optional(),
  architecture: architecturePlanSchema.optional(),
  engineering: engineeringResultSchema.optional(),
  review: reviewDecisionSchema.optional(),
});

const engineerStepInputSchema = z.object({
  owner: workflowInputSchema.shape.owner,
  repo: workflowInputSchema.shape.repo,
  baseBranch: z.string().min(1).optional(),
  branchPrefix: z.string().min(1),
  engineerInstructions: z.string().optional(),
  issue: selectedIssueSchema,
  architecture: architecturePlanSchema,
  sandcastle: sandcastleOverridesSchema,
});

const reviewerStepInputSchema = z.object({
  owner: workflowInputSchema.shape.owner,
  repo: workflowInputSchema.shape.repo,
  reviewerFocus: z.string().optional(),
  issue: selectedIssueSchema,
  architecture: architecturePlanSchema,
  engineering: engineeringResultSchema,
  sandcastle: sandcastleOverridesSchema,
});

export type WorkflowInput = z.infer<typeof workflowInputSchema>;
export type SelectedIssue = z.infer<typeof selectedIssueSchema>;
export type ArchitecturePlan = z.infer<typeof architecturePlanSchema>;
export type EngineeringResult = z.infer<typeof engineeringResultSchema>;
export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;
type WorkflowState = z.infer<typeof workflowStateSchema>;

export const githubSideProjectWorkflowOutputSchema = z.object({
  repository: z.object({
    owner: z.string(),
    repo: z.string(),
    baseBranch: z.string(),
    branchName: z.string(),
  }),
  issue: selectedIssueSchema,
  architecture: architecturePlanSchema,
  engineering: engineeringResultSchema,
  review: reviewDecisionSchema,
  orchestration: z.object({
    mode: z.literal('mastra_orchestration_sandcastle_execution'),
    currentStage: orchestrationStageSchema,
    transitions: z.array(orchestrationTransitionSchema),
  }),
});

function jsonSection(label: string, value: unknown) {
  return `${label}:\n${JSON.stringify(value, null, 2)}`;
}

function appendTransition(
  state: WorkflowState,
  stage: z.infer<typeof orchestrationStageSchema>,
  actor: z.infer<typeof orchestrationTransitionSchema.shape.actor>,
  note: string,
): WorkflowState {
  return {
    ...state,
    currentStage: stage,
    transitions: [
      ...(state.transitions ?? []),
      {
        stage,
        actor,
        note,
        at: new Date().toISOString(),
      },
    ],
  };
}

async function runStructuredAgent<TOutput extends z.ZodTypeAny>(params: {
  prompt: string;
  schema: TOutput;
  model: string;
  maxSteps: number;
  agent:
  | typeof productManagerAgent
  | typeof softwareArchitectAgent;
}) {
  const result = await params.agent.generate(params.prompt, {
    maxSteps: params.maxSteps,
    structuredOutput: {
      schema: params.schema,
      model: params.model,
    },
  });

  if (!result.object) {
    throw new Error(`Agent ${params.agent.name} did not return structured output.`);
  }

  return result.object as z.infer<TOutput>;
}

const productManagerStep = createStep({
  id: 'product-manager-step',
  description: 'Choose or create the next GitHub issue.',
  inputSchema: agentPromptSchema,
  outputSchema: selectedIssueSchema,
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, setState }) => {
    const issue = await runStructuredAgent({
      agent: productManagerAgent,
      prompt: inputData.prompt,
      schema: selectedIssueSchema,
      model: FAST_MODEL,
      maxSteps: 8,
    });

    await setState(
      appendTransition(
        {
          ...state,
          issue,
        },
        'selected',
        'product_manager',
        `Selected issue #${issue.issueNumber}: ${issue.title}`,
      ),
    );

    return issue;
  },
});

const architectStep = createStep({
  id: 'architect-step',
  description: 'Produce an implementation plan for the selected issue.',
  inputSchema: agentPromptSchema,
  outputSchema: architecturePlanSchema,
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, setState }) => {
    const architecture = await runStructuredAgent({
      agent: softwareArchitectAgent,
      prompt: inputData.prompt,
      schema: architecturePlanSchema,
      model: REASONING_MODEL,
      maxSteps: 8,
    });

    await setState(
      appendTransition(
        {
          ...state,
          architecture,
        },
        'planned',
        'architect',
        `Planned issue with ${architecture.implementationSteps.length} implementation steps`,
      ),
    );

    return architecture;
  },
});

const engineerStep = createStep({
  id: 'engineer-step',
  description: 'Execute the engineer role inside Sandcastle and open a pull request.',
  inputSchema: engineerStepInputSchema,
  outputSchema: engineeringResultSchema,
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, setState }) => {
    const implementingState = appendTransition(
      state,
      'implementing',
      'engineer',
      `Starting Sandcastle engineer run for issue #${inputData.issue.issueNumber}`,
    );
    await setState(implementingState);

    const engineering = (await runEngineerExecution({
      owner: inputData.owner,
      repo: inputData.repo,
      baseBranch: inputData.baseBranch,
      branchPrefix: inputData.branchPrefix,
      engineerInstructions: inputData.engineerInstructions,
      issue: inputData.issue,
      architecture: inputData.architecture,
      sandcastle: inputData.sandcastle,
    })) satisfies SandcastleEngineeringResult;

    await setState(
      appendTransition(
        {
          ...implementingState,
          engineering,
        },
        'pr_open',
        'engineer',
        `Opened PR #${engineering.pullRequestNumber} from ${engineering.branchName}`,
      ),
    );

    return engineering;
  },
});

const reviewerStep = createStep({
  id: 'reviewer-step',
  description: 'Execute the reviewer role inside Sandcastle and submit the GitHub review.',
  inputSchema: reviewerStepInputSchema,
  outputSchema: reviewDecisionSchema,
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, state, setState }) => {
    const reviewingState = appendTransition(
      state,
      'reviewing',
      'reviewer',
      `Starting Sandcastle reviewer run for PR #${inputData.engineering.pullRequestNumber}`,
    );
    await setState(reviewingState);

    const review = (await runReviewerExecution({
      owner: inputData.owner,
      repo: inputData.repo,
      reviewerFocus: inputData.reviewerFocus,
      issue: inputData.issue,
      architecture: inputData.architecture,
      engineering: inputData.engineering,
      sandcastle: inputData.sandcastle,
    })) satisfies SandcastleReviewResult;

    await setState(
      appendTransition(
        {
          ...reviewingState,
          review,
        },
        'reviewed',
        'reviewer',
        `Submitted ${review.reviewEvent} review for PR #${inputData.engineering.pullRequestNumber}`,
      ),
    );

    return review;
  },
});

const finalizeStep = createStep({
  id: 'finalize-github-side-project-flow',
  description: 'Assemble the full workflow result.',
  inputSchema: reviewDecisionSchema,
  outputSchema: githubSideProjectWorkflowOutputSchema,
  stateSchema: workflowStateSchema,
  execute: async ({ inputData, getInitData, getStepResult, state }) => {
    const initData = getInitData<WorkflowInput>();
    const issue = getStepResult<SelectedIssue>('product-manager-step');
    const architecture = getStepResult<ArchitecturePlan>('architect-step');
    const engineering = getStepResult<EngineeringResult>('engineer-step');

    return {
      repository: {
        owner: initData.owner,
        repo: initData.repo,
        baseBranch: engineering.baseBranch,
        branchName: engineering.branchName,
      },
      issue,
      architecture,
      engineering,
      review: inputData,
      orchestration: {
        mode: 'mastra_orchestration_sandcastle_execution' as const,
        currentStage: state.currentStage ?? 'reviewed',
        transitions: state.transitions ?? [],
      },
    };
  },
});

export const githubSideProjectWorkflow = createWorkflow({
  id: 'github-side-project-workflow',
  inputSchema: workflowInputSchema,
  outputSchema: githubSideProjectWorkflowOutputSchema,
  stateSchema: workflowStateSchema,
})
  .map(async ({ inputData }) => {
    return {
      prompt: [
        'Coordinate the next product task for a personal GitHub side project.',
        'Use GitHub issue tooling to inspect the backlog before creating a new issue unless a specific issue number is already provided.',
        'Choose the next issue that is actionable and appropriate for a single pull request.',
        jsonSection('Workflow input', inputData),
      ].join('\n\n'),
    };
  })
  .then(productManagerStep)
  .map(async ({ inputData, getInitData }) => {
    const initData = getInitData<WorkflowInput>();

    return {
      prompt: [
        'Produce a technical implementation plan for the selected GitHub issue.',
        'Do not write code or open a pull request.',
        jsonSection('Repository context', {
          owner: initData.owner,
          repo: initData.repo,
          repositoryOverview: initData.repositoryOverview,
          baseBranch: initData.baseBranch,
        }),
        jsonSection('Selected issue', inputData),
      ].join('\n\n'),
    };
  })
  .then(architectStep)
  .map(async ({ inputData, getInitData, getStepResult }) => {
    const initData = getInitData<WorkflowInput>();
    const selectedIssue = getStepResult<SelectedIssue>('product-manager-step');

    return {
      owner: initData.owner,
      repo: initData.repo,
      baseBranch: initData.baseBranch,
      branchPrefix: initData.branchPrefix,
      engineerInstructions: initData.engineerInstructions,
      issue: selectedIssue,
      architecture: inputData,
      sandcastle: initData.sandcastle,
    };
  })
  .then(engineerStep)
  .map(async ({ inputData, getInitData, getStepResult }) => {
    const initData = getInitData<WorkflowInput>();
    const selectedIssue = getStepResult<SelectedIssue>('product-manager-step');
    const architecture = getStepResult<ArchitecturePlan>('architect-step');

    return {
      owner: initData.owner,
      repo: initData.repo,
      reviewerFocus: initData.reviewerFocus,
      issue: selectedIssue,
      architecture,
      engineering: inputData,
      sandcastle: initData.sandcastle,
    };
  })
  .then(reviewerStep)
  .then(finalizeStep)
  .commit();
