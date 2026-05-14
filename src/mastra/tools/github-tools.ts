import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  commitWorkspaceChanges,
  createPullRequest,
  getPullRequest,
  getRepositoryMetadata,
  githubRequest,
  isValidGitRef,
  listPullRequestFiles,
  prepareRepositoryWorkspace,
  submitPullRequestReview,
} from '../services/github-automation';

const repoOwnerSchema = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9_.-]+$/, 'owner may only contain letters, numbers, dot, underscore, or dash');

const repoNameSchema = z
  .string()
  .min(1)
  .regex(/^[A-Za-z0-9_.-]+$/, 'repo may only contain letters, numbers, dot, underscore, or dash');

const branchNameSchema = z
  .string()
  .min(1)
  .refine(isValidGitRef, 'branchName must be a valid git ref name');

const relativeRepoPathSchema = z.string().min(1);

const reviewCommentSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: z.enum(['LEFT', 'RIGHT']).default('RIGHT'),
  body: z.string().min(1),
});

export const listOpenGithubIssuesTool = createTool({
  id: 'list_open_github_issues',
  description:
    'List open GitHub issues for a repository so the product manager can pick the next task to work on.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    limit: z.number().int().positive().max(25).default(10),
  }),
  outputSchema: z.object({
    repositoryUrl: z.string().url(),
    defaultBranch: z.string(),
    issues: z.array(
      z.object({
        number: z.number().int().positive(),
        title: z.string(),
        body: z.string(),
        url: z.string().url(),
        labels: z.array(z.string()),
        updatedAt: z.string(),
      }),
    ),
  }),
  execute: async ({ owner, repo, limit }) => {
    const [repository, issues] = await Promise.all([
      getRepositoryMetadata(owner, repo),
      githubRequest<
        Array<{
          number: number;
          title: string;
          body: string | null;
          html_url: string;
          updated_at: string;
          labels: Array<{ name?: string }>;
          pull_request?: unknown;
        }>
      >(`/repos/${owner}/${repo}/issues`, {}, { state: 'open', sort: 'updated', direction: 'desc', per_page: limit }),
    ]);

    return {
      repositoryUrl: repository.repositoryUrl,
      defaultBranch: repository.defaultBranch,
      issues: issues
        .filter(issue => !issue.pull_request)
        .map(issue => ({
          number: issue.number,
          title: issue.title,
          body: issue.body ?? '',
          url: issue.html_url,
          labels: issue.labels.map(label => label.name).filter((name): name is string => Boolean(name)),
          updatedAt: issue.updated_at,
        })),
    };
  },
});

export const getGithubIssueTool = createTool({
  id: 'get_github_issue',
  description: 'Fetch the details for a specific GitHub issue.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    issueNumber: z.number().int().positive(),
  }),
  outputSchema: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string(),
    state: z.string(),
    url: z.string().url(),
    labels: z.array(z.string()),
  }),
  execute: async ({ owner, repo, issueNumber }) => {
    const issue = await githubRequest<{
      number: number;
      title: string;
      body: string | null;
      state: string;
      html_url: string;
      labels: Array<{ name?: string }>;
    }>(`/repos/${owner}/${repo}/issues/${issueNumber}`);

    return {
      number: issue.number,
      title: issue.title,
      body: issue.body ?? '',
      state: issue.state,
      url: issue.html_url,
      labels: issue.labels.map(label => label.name).filter((name): name is string => Boolean(name)),
    };
  },
});

export const createGithubIssueTool = createTool({
  id: 'create_github_issue',
  description: 'Create a new GitHub issue when the product manager identifies missing backlog work.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    title: z.string().min(1),
    body: z.string().min(1),
    labels: z.array(z.string().min(1)).default([]),
  }),
  outputSchema: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string(),
    url: z.string().url(),
    labels: z.array(z.string()),
  }),
  execute: async ({ owner, repo, title, body, labels }) => {
    const issue = await githubRequest<{
      number: number;
      title: string;
      body: string | null;
      html_url: string;
      labels: Array<{ name?: string }>;
    }>(`/repos/${owner}/${repo}/issues`, {
      method: 'POST',
      body: JSON.stringify({
        title,
        body,
        labels,
      }),
      headers: {
        'Content-Type': 'application/json',
      },
    });

    return {
      number: issue.number,
      title: issue.title,
      body: issue.body ?? '',
      url: issue.html_url,
      labels: issue.labels.map(label => label.name).filter((name): name is string => Boolean(name)),
    };
  },
});

export const prepareRepositoryWorkspaceTool = createTool({
  id: 'prepare_repository_workspace',
  description:
    'Clone or refresh a GitHub repository into the local workspace and prepare a clean working branch for the engineer.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    branchName: branchNameSchema.optional(),
    baseBranch: branchNameSchema.optional(),
  }),
  outputSchema: z.object({
    repoPath: z.string(),
    defaultBranch: z.string(),
    baseBranch: z.string(),
    workingBranch: z.string(),
    repositoryUrl: z.string().url(),
  }),
  execute: async ({ owner, repo, branchName, baseBranch }) => {
    const workspace = await prepareRepositoryWorkspace({ owner, repo, branchName, baseBranch });
    return {
      repoPath: workspace.repoPath,
      defaultBranch: workspace.defaultBranch,
      baseBranch: workspace.baseBranch,
      workingBranch: workspace.workingBranch,
      repositoryUrl: workspace.repositoryUrl,
    };
  },
});

export const commitWorkspaceChangesTool = createTool({
  id: 'commit_workspace_changes',
  description: 'Stage all changes in a prepared repository workspace and create a git commit for the engineer.',
  strict: true,
  inputSchema: z.object({
    repoPath: relativeRepoPathSchema,
    message: z.string().min(1),
  }),
  outputSchema: z.object({
    branchName: z.string(),
    commitSha: z.string(),
    changedFiles: z.array(z.string()),
  }),
  execute: async ({ repoPath, message }) => {
    return await commitWorkspaceChanges({ repoPath, message });
  },
});

export const createPullRequestTool = createTool({
  id: 'create_pull_request',
  description: 'Push the engineer branch and open a GitHub pull request for the completed implementation.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    repoPath: relativeRepoPathSchema,
    baseBranch: branchNameSchema.optional(),
    title: z.string().min(1),
    body: z.string().min(1),
    draft: z.boolean().default(false),
  }),
  outputSchema: z.object({
    number: z.number().int().positive(),
    url: z.string().url(),
    branchName: z.string(),
    baseBranch: z.string(),
    commitSha: z.string(),
    title: z.string(),
  }),
  execute: async ({ owner, repo, repoPath, baseBranch, title, body, draft }) => {
    return await createPullRequest({
      owner,
      repo,
      repoPath,
      baseBranch,
      title,
      body,
      draft,
    });
  },
});

export const getPullRequestTool = createTool({
  id: 'get_pull_request',
  description: 'Fetch pull request metadata for the reviewer before making a review decision.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    pullRequestNumber: z.number().int().positive(),
  }),
  outputSchema: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string(),
    state: z.string(),
    draft: z.boolean(),
    url: z.string().url(),
    headBranch: z.string(),
    baseBranch: z.string(),
    mergeable: z.union([z.boolean(), z.null()]),
  }),
  execute: async ({ owner, repo, pullRequestNumber }) => {
    return await getPullRequest({ owner, repo, pullRequestNumber });
  },
});

export const listPullRequestFilesTool = createTool({
  id: 'list_pull_request_files',
  description: 'List the changed files and diff hunks for a pull request so the reviewer can inspect the code changes.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    pullRequestNumber: z.number().int().positive(),
    limit: z.number().int().positive().max(100).default(100),
    patchCharactersPerFile: z.number().int().positive().max(20000).default(4000),
  }),
  outputSchema: z.object({
    files: z.array(
      z.object({
        filename: z.string(),
        status: z.string(),
        additions: z.number().int().nonnegative(),
        deletions: z.number().int().nonnegative(),
        changes: z.number().int().nonnegative(),
        patch: z.string().nullable(),
      }),
    ),
  }),
  execute: async ({ owner, repo, pullRequestNumber, limit, patchCharactersPerFile }) => {
    return {
      files: await listPullRequestFiles({ owner, repo, pullRequestNumber, limit, patchCharactersPerFile }),
    };
  },
});

export const submitPullRequestReviewTool = createTool({
  id: 'submit_pull_request_review',
  description:
    'Submit a GitHub pull request review decision with a summary body and optional inline comments for requested changes.',
  strict: true,
  inputSchema: z.object({
    owner: repoOwnerSchema,
    repo: repoNameSchema,
    pullRequestNumber: z.number().int().positive(),
    event: z.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']),
    body: z.string().min(1),
    comments: z.array(reviewCommentSchema).default([]),
  }),
  outputSchema: z.object({
    reviewId: z.number().int().positive(),
    state: z.string(),
    url: z.string().url().nullable(),
  }),
  execute: async ({ owner, repo, pullRequestNumber, event, body, comments }) => {
    return await submitPullRequestReview({
      owner,
      repo,
      pullRequestNumber,
      event,
      body,
      comments,
    });
  },
});

export const githubAutomationTools = {
  list_open_github_issues: listOpenGithubIssuesTool,
  get_github_issue: getGithubIssueTool,
  create_github_issue: createGithubIssueTool,
  prepare_repository_workspace: prepareRepositoryWorkspaceTool,
  commit_workspace_changes: commitWorkspaceChangesTool,
  create_pull_request: createPullRequestTool,
  get_pull_request: getPullRequestTool,
  list_pull_request_files: listPullRequestFilesTool,
  submit_pull_request_review: submitPullRequestReviewTool,
};
