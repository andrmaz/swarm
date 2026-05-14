import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { Output, claudeCode, codex, opencode, pi, run as sandcastleRun } from '@ai-hero/sandcastle';
import { docker } from '@ai-hero/sandcastle/sandboxes/docker';
import { podman } from '@ai-hero/sandcastle/sandboxes/podman';
import { z } from 'zod';

import type { SelectedIssue, ArchitecturePlan, ReviewDecision } from '../workflows/github-side-project-workflow';
import {
  checkoutExistingLocalBranch,
  checkoutRemoteBranch,
  createPullRequest,
  getCommitShaForRef,
  getPullRequest,
  getRepositoryMetadata,
  listChangedFilesBetweenRefs,
  listPullRequestFiles,
  submitPullRequestReview,
  type ReviewCommentInput,
} from './github-automation';

const sandcastleProviderSchema = z.enum(['docker', 'podman']);
const sandcastleAgentProviderSchema = z.enum(['claude_code', 'codex', 'opencode', 'pi']);

const engineerStructuredOutputSchema = z.object({
  implementationSummary: z.string().min(1),
  verificationResults: z.array(z.string().min(1)).min(1),
  commitMessage: z.string().min(1),
  pullRequestTitle: z.string().min(1),
  pullRequestBody: z.string().min(1),
});

const reviewerInlineCommentSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: z.enum(['LEFT', 'RIGHT']).default('RIGHT'),
  body: z.string().min(1),
});

const reviewerStructuredOutputSchema = z.object({
  decision: z.enum(['approved', 'changes_requested']),
  reviewSummary: z.string().min(1),
  reviewBody: z.string().min(1),
  comments: z.array(z.string().min(1)).default([]),
  inlineComments: z.array(reviewerInlineCommentSchema).default([]),
});

const knownPassthroughEnvNames = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'PI_API_KEY', 'GITHUB_TOKEN'] as const;

type EngineerStructuredOutput = z.infer<typeof engineerStructuredOutputSchema>;
type ReviewerStructuredOutput = z.infer<typeof reviewerStructuredOutputSchema>;
type SandcastleProviderName = z.infer<typeof sandcastleProviderSchema>;
type SandcastleAgentProviderName = z.infer<typeof sandcastleAgentProviderSchema>;

export interface SandcastleExecutionMetadata {
  provider: SandcastleProviderName;
  agentProvider: SandcastleAgentProviderName;
  agentModel: string;
  branchName: string;
  logFilePath: string | null;
}

export interface SandcastleEngineeringResult {
  branchName: string;
  baseBranch: string;
  commitSha: string;
  pullRequestNumber: number;
  pullRequestUrl: string;
  pullRequestTitle: string;
  implementationSummary: string;
  verificationResults: string[];
  changedFiles: string[];
  sandcastle: SandcastleExecutionMetadata;
}

export interface SandcastleReviewResult extends ReviewDecision {
  sandcastle: SandcastleExecutionMetadata;
}

export interface EngineerExecutionOptions {
  owner: string;
  repo: string;
  baseBranch?: string;
  branchPrefix: string;
  engineerInstructions?: string;
  issue: SelectedIssue;
  architecture: ArchitecturePlan;
  sandcastle?: Partial<SandcastleRuntimeOverrides>;
}

export interface ReviewerExecutionOptions {
  owner: string;
  repo: string;
  reviewerFocus?: string;
  issue: SelectedIssue;
  architecture: ArchitecturePlan;
  engineering: SandcastleEngineeringResult;
  sandcastle?: Partial<SandcastleRuntimeOverrides>;
}

interface SandcastleRuntimeOverrides {
  provider: SandcastleProviderName;
  agentProvider: SandcastleAgentProviderName;
  agentModel: string;
  idleTimeoutSeconds: number;
  engineerMaxIterations: number;
  reviewerMaxIterations: number;
}

interface ResolvedSandcastleConfig extends SandcastleRuntimeOverrides {
  imageName?: string;
  network?: string;
  copyToWorktree: string[];
  passthroughEnvNames: string[];
  sandboxReadyCommands: string[];
  agentEffort?: string;
}

function jsonSection(label: string, value: unknown) {
  return `${label}:\n${JSON.stringify(value, null, 2)}`;
}

function sanitizeSegment(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function parseList(value?: string) {
  return (value ?? '')
    .split(/[,\n]/)
    .map(item => item.trim())
    .filter(Boolean);
}

function parseInteger(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Expected a positive integer but received "${value}".`);
  }

  return parsed;
}

function resolveSandcastleConfig(overrides?: Partial<SandcastleRuntimeOverrides>): ResolvedSandcastleConfig {
  const provider = sandcastleProviderSchema.parse(overrides?.provider ?? process.env.SANDCASTLE_PROVIDER ?? 'docker');
  const agentProvider = sandcastleAgentProviderSchema.parse(
    overrides?.agentProvider ?? process.env.SANDCASTLE_AGENT_PROVIDER ?? 'claude_code',
  );

  return {
    provider,
    agentProvider,
    agentModel: overrides?.agentModel ?? process.env.SANDCASTLE_AGENT_MODEL ?? 'claude-opus-4-6',
    idleTimeoutSeconds: overrides?.idleTimeoutSeconds ?? parseInteger(process.env.SANDCASTLE_IDLE_TIMEOUT_SECONDS, 600),
    engineerMaxIterations:
      overrides?.engineerMaxIterations ?? parseInteger(process.env.SANDCASTLE_ENGINEER_MAX_ITERATIONS, 6),
    reviewerMaxIterations:
      overrides?.reviewerMaxIterations ?? parseInteger(process.env.SANDCASTLE_REVIEWER_MAX_ITERATIONS, 2),
    imageName: process.env.SANDCASTLE_IMAGE_NAME || undefined,
    network: process.env.SANDCASTLE_NETWORK || undefined,
    copyToWorktree: parseList(process.env.SANDCASTLE_COPY_TO_WORKTREE),
    passthroughEnvNames: [...new Set([...knownPassthroughEnvNames, ...parseList(process.env.SANDCASTLE_PASSTHROUGH_ENV)])],
    sandboxReadyCommands: parseList(process.env.SANDCASTLE_SANDBOX_READY_COMMANDS),
    agentEffort: process.env.SANDCASTLE_AGENT_EFFORT || undefined,
  };
}

function buildPassthroughEnv(config: ResolvedSandcastleConfig) {
  const env: Record<string, string> = {};

  for (const name of config.passthroughEnvNames) {
    const value = process.env[name];
    if (value) {
      env[name] = value;
    }
  }

  return env;
}

function buildAgent(config: ResolvedSandcastleConfig) {
  const env = buildPassthroughEnv(config);

  switch (config.agentProvider) {
    case 'claude_code':
      return claudeCode(config.agentModel, {
        env,
        effort:
          config.agentEffort && ['low', 'medium', 'high', 'max'].includes(config.agentEffort)
            ? (config.agentEffort as 'low' | 'medium' | 'high' | 'max')
            : undefined,
      });
    case 'codex':
      return codex(config.agentModel, {
        env,
        effort:
          config.agentEffort && ['low', 'medium', 'high', 'xhigh'].includes(config.agentEffort)
            ? (config.agentEffort as 'low' | 'medium' | 'high' | 'xhigh')
            : undefined,
      });
    case 'opencode':
      return opencode(config.agentModel, {
        env,
        variant: config.agentEffort,
      });
    case 'pi':
      return pi(config.agentModel, {
        env,
      });
  }
}

function buildSandbox(config: ResolvedSandcastleConfig) {
  const sharedOptions = {
    imageName: config.imageName,
    network: config.network,
    env: buildPassthroughEnv(config),
  };

  return config.provider === 'docker' ? docker(sharedOptions) : podman(sharedOptions);
}

function buildHooks(config: ResolvedSandcastleConfig) {
  if (config.sandboxReadyCommands.length === 0) {
    return undefined;
  }

  return {
    sandbox: {
      onSandboxReady: config.sandboxReadyCommands.map(command => ({ command })),
    },
  };
}

function buildBranchName(prefix: string, issue: SelectedIssue) {
  const safePrefix = sanitizeSegment(prefix) || 'swarm';
  const safeTitle = sanitizeSegment(issue.title) || 'task';
  return `${safePrefix}/issue-${issue.issueNumber}-${safeTitle}`.slice(0, 120);
}

function buildReviewBranchName(engineering: SandcastleEngineeringResult) {
  const safeBranch = sanitizeSegment(engineering.branchName) || 'pr';
  return `review/${safeBranch}`.slice(0, 120);
}

function buildLogPath(absoluteRepoPath: string, role: 'engineer' | 'reviewer', branchName: string) {
  const safeBranch = sanitizeSegment(branchName) || role;
  return join(absoluteRepoPath, '.sandcastle', 'logs', `swarm-${role}-${safeBranch}.log`);
}

function buildEngineerPrompt(params: {
  issue: SelectedIssue;
  architecture: ArchitecturePlan;
  branchName: string;
  baseBranch: string;
  engineerInstructions?: string;
}) {
  return [
    'You are the engineer role in a hybrid Mastra + Sandcastle delivery system.',
    'Work only in the current git branch and local repository inside the sandbox.',
    'Implement the selected issue according to the architecture plan.',
    'Run the most relevant verification you can in this repository and summarize the outcome.',
    'Create at least one git commit for the completed implementation before you finish.',
    'Do not open a pull request from inside the sandbox; the host orchestrator will do that after your run completes.',
    params.engineerInstructions ? `Additional engineer instructions:\n${params.engineerInstructions}` : null,
    jsonSection('Selected issue', params.issue),
    jsonSection('Architecture plan', params.architecture),
    jsonSection('Execution context', {
      baseBranch: params.baseBranch,
      targetBranch: params.branchName,
    }),
    [
      'Return your final structured handoff exactly once in this XML block:',
      '<engineer_result>',
      JSON.stringify(
        {
          implementationSummary: 'Concise summary of what changed.',
          verificationResults: ['Command and result 1', 'Command and result 2'],
          commitMessage: 'feat: meaningful commit message',
          pullRequestTitle: 'Meaningful pull request title',
          pullRequestBody: 'A review-ready pull request body with summary and verification notes.',
        },
        null,
        2,
      ),
      '</engineer_result>',
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function buildReviewerPrompt(params: {
  issue: SelectedIssue;
  architecture: ArchitecturePlan;
  engineering: SandcastleEngineeringResult;
  reviewerFocus?: string;
  pullRequest: {
    number: number;
    title: string;
    body: string;
    baseBranch: string;
    headBranch: string;
    url: string;
  };
  files: Array<{
    filename: string;
    status: string;
    additions: number;
    deletions: number;
    changes: number;
    patch: string | null;
  }>;
}) {
  return [
    'You are the reviewer role in a hybrid Mastra + Sandcastle delivery system.',
    'Inspect the checked-out pull request branch locally before deciding.',
    'Do not modify code, do not commit, and do not open or merge pull requests.',
    'Approve only if the implementation matches the issue and architecture plan and looks production-ready.',
    'If you request changes, make the feedback concrete and actionable.',
    'Only include inline comments when you are confident about the exact diff line numbers.',
    params.reviewerFocus ? `Additional reviewer focus:\n${params.reviewerFocus}` : null,
    jsonSection('Selected issue', params.issue),
    jsonSection('Architecture plan', params.architecture),
    jsonSection('Engineer handoff', params.engineering),
    jsonSection('Pull request', params.pullRequest),
    jsonSection('Pull request files', params.files),
    [
      'Return your final structured handoff exactly once in this XML block:',
      '<review_result>',
      JSON.stringify(
        {
          decision: 'approved',
          reviewSummary: 'Short review outcome.',
          reviewBody: 'The full review body to submit on GitHub.',
          comments: ['Key review point 1', 'Key review point 2'],
          inlineComments: [
            {
              path: 'src/example.ts',
              line: 12,
              side: 'RIGHT',
              body: 'Only include when line numbers are exact.',
            },
          ],
        },
        null,
        2,
      ),
      '</review_result>',
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function runEngineerExecution(params: EngineerExecutionOptions): Promise<SandcastleEngineeringResult> {
  const config = resolveSandcastleConfig(params.sandcastle);
  const repository = await getRepositoryMetadata(params.owner, params.repo);
  const baseBranch = params.baseBranch ?? repository.defaultBranch;
  const repo = await checkoutRemoteBranch({
    owner: params.owner,
    repo: params.repo,
    branchName: baseBranch,
    localBranchName: baseBranch,
  });
  const branchName = buildBranchName(params.branchPrefix, params.issue);
  const logPath = buildLogPath(repo.absoluteRepoPath, 'engineer', branchName);

  await mkdir(join(repo.absoluteRepoPath, '.sandcastle', 'logs'), { recursive: true });

  const result = await sandcastleRun({
    agent: buildAgent(config),
    sandbox: buildSandbox(config),
    cwd: repo.absoluteRepoPath,
    branchStrategy: { type: 'branch', branch: branchName },
    prompt: buildEngineerPrompt({
      issue: params.issue,
      architecture: params.architecture,
      branchName,
      baseBranch,
      engineerInstructions: params.engineerInstructions,
    }),
    maxIterations: config.engineerMaxIterations,
    idleTimeoutSeconds: config.idleTimeoutSeconds,
    logging: { type: 'file', path: logPath },
    hooks: buildHooks(config),
    copyToWorktree: config.copyToWorktree.length > 0 ? config.copyToWorktree : undefined,
    output: Output.object({
      tag: 'engineer_result',
      schema: engineerStructuredOutputSchema,
    }),
  });

  if (result.commits.length === 0) {
    throw new Error('Sandcastle engineer run completed without creating a commit.');
  }

  if (result.preservedWorktreePath) {
    throw new Error(
      `Sandcastle engineer run left uncommitted changes in ${result.preservedWorktreePath}. Clean output is required before opening a pull request.`,
    );
  }

  await checkoutExistingLocalBranch(repo.repoPath, branchName);

  const [commitSha, changedFiles] = await Promise.all([
    getCommitShaForRef(repo.repoPath, branchName),
    listChangedFilesBetweenRefs({
      repoPath: repo.repoPath,
      baseRef: `origin/${baseBranch}`,
      headRef: branchName,
    }),
  ]);

  const pullRequest = await createPullRequest({
    owner: params.owner,
    repo: params.repo,
    repoPath: repo.repoPath,
    baseBranch,
    title: result.output.pullRequestTitle,
    body: result.output.pullRequestBody,
  });

  return {
    branchName,
    baseBranch,
    commitSha,
    pullRequestNumber: pullRequest.number,
    pullRequestUrl: pullRequest.url,
    pullRequestTitle: pullRequest.title,
    implementationSummary: result.output.implementationSummary,
    verificationResults: result.output.verificationResults,
    changedFiles,
    sandcastle: {
      provider: config.provider,
      agentProvider: config.agentProvider,
      agentModel: config.agentModel,
      branchName,
      logFilePath: result.logFilePath ?? logPath,
    },
  };
}

export async function runReviewerExecution(params: ReviewerExecutionOptions): Promise<SandcastleReviewResult> {
  const config = resolveSandcastleConfig(params.sandcastle);
  const pullRequest = await getPullRequest({
    owner: params.owner,
    repo: params.repo,
    pullRequestNumber: params.engineering.pullRequestNumber,
  });
  const repo = await checkoutRemoteBranch({
    owner: params.owner,
    repo: params.repo,
    branchName: pullRequest.headBranch,
    localBranchName: `sandcastle-review-source-${pullRequest.number}`,
  });
  const reviewBranchName = buildReviewBranchName(params.engineering);
  const logPath = buildLogPath(repo.absoluteRepoPath, 'reviewer', reviewBranchName);
  const files = await listPullRequestFiles({
    owner: params.owner,
    repo: params.repo,
    pullRequestNumber: pullRequest.number,
    limit: 100,
    patchCharactersPerFile: 4000,
  });

  await mkdir(join(repo.absoluteRepoPath, '.sandcastle', 'logs'), { recursive: true });

  const result = await sandcastleRun({
    agent: buildAgent(config),
    sandbox: buildSandbox(config),
    cwd: repo.absoluteRepoPath,
    branchStrategy: { type: 'branch', branch: reviewBranchName },
    prompt: buildReviewerPrompt({
      issue: params.issue,
      architecture: params.architecture,
      engineering: params.engineering,
      reviewerFocus: params.reviewerFocus,
      pullRequest: {
        number: pullRequest.number,
        title: pullRequest.title,
        body: pullRequest.body,
        baseBranch: pullRequest.baseBranch,
        headBranch: pullRequest.headBranch,
        url: pullRequest.url,
      },
      files,
    }),
    maxIterations: config.reviewerMaxIterations,
    idleTimeoutSeconds: config.idleTimeoutSeconds,
    logging: { type: 'file', path: logPath },
    hooks: buildHooks(config),
    copyToWorktree: config.copyToWorktree.length > 0 ? config.copyToWorktree : undefined,
    output: Output.object({
      tag: 'review_result',
      schema: reviewerStructuredOutputSchema,
    }),
  });

  if (result.commits.length > 0 || result.preservedWorktreePath) {
    throw new Error('Reviewer sandbox run modified code. Review runs must stay read-only.');
  }

  const reviewEvent = result.output.decision === 'approved' ? 'APPROVE' : 'REQUEST_CHANGES';
  await submitPullRequestReview({
    owner: params.owner,
    repo: params.repo,
    pullRequestNumber: pullRequest.number,
    event: reviewEvent,
    body: result.output.reviewBody,
    comments: result.output.inlineComments as ReviewCommentInput[],
  });

  const refreshedPullRequest = await getPullRequest({
    owner: params.owner,
    repo: params.repo,
    pullRequestNumber: pullRequest.number,
  });

  return {
    decision: result.output.decision,
    reviewSummary: result.output.reviewSummary,
    comments: result.output.comments,
    reviewEvent,
    pullRequestState: refreshedPullRequest.state,
    sandcastle: {
      provider: config.provider,
      agentProvider: config.agentProvider,
      agentModel: config.agentModel,
      branchName: reviewBranchName,
      logFilePath: result.logFilePath ?? logPath,
    },
  };
}
