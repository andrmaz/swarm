import { execFile } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GITHUB_API_BASE_URL = 'https://api.github.com';
const WORKSPACE_ROOT = resolve(process.cwd(), 'workspace');
const REPOSITORY_ROOT = 'repos';

export interface RepositoryMetadata {
  defaultBranch: string;
  repositoryUrl: string;
  description: string | null;
  name: string;
  fullName: string;
}

export interface RepositoryWorkspace {
  repoPath: string;
  absoluteRepoPath: string;
  repositoryUrl: string;
  defaultBranch: string;
}

export interface PreparedRepositoryWorkspace extends RepositoryWorkspace {
  baseBranch: string;
  workingBranch: string;
}

export interface CommitWorkspaceResult {
  branchName: string;
  commitSha: string;
  changedFiles: string[];
}

export interface PullRequestResult {
  number: number;
  url: string;
  branchName: string;
  baseBranch: string;
  commitSha: string;
  title: string;
}

export interface PullRequestMetadata {
  number: number;
  title: string;
  body: string;
  state: string;
  draft: boolean;
  url: string;
  headBranch: string;
  baseBranch: string;
  mergeable: boolean | null;
}

export interface PullRequestFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch: string | null;
}

export interface PullRequestReviewResult {
  reviewId: number;
  state: string;
  url: string | null;
}

export interface ReviewCommentInput {
  path: string;
  line: number;
  side?: 'LEFT' | 'RIGHT';
  body: string;
}

export function isValidGitRef(ref: string) {
  return !(
    ref.startsWith('/') ||
    ref.endsWith('/') ||
    ref.endsWith('.') ||
    ref.includes('..') ||
    ref.includes('@{') ||
    ref.includes('//') ||
    /[\u0000-\u001f\u007f\s~^:?*\\]/.test(ref)
  );
}

export function getGitHubToken() {
  const token = process.env.GITHUB_TOKEN;

  if (!token) {
    throw new Error('GITHUB_TOKEN is required for GitHub issue, repository, and pull request automation.');
  }

  return token;
}

function githubHeaders(accept = 'application/vnd.github+json') {
  return {
    Accept: accept,
    Authorization: `Bearer ${getGitHubToken()}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'swarm-mastra-github-tools',
  };
}

export async function githubRequest<T>(
  path: string,
  options: RequestInit = {},
  query?: Record<string, string | number | boolean | undefined>,
): Promise<T> {
  const url = new URL(path, GITHUB_API_BASE_URL);

  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      ...githubHeaders(),
      ...(options.headers ?? {}),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`GitHub API request failed (${response.status} ${response.statusText}): ${errorText}`);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export async function runCommand(
  command: string,
  args: string[],
  cwd: string,
  env?: Record<string, string | undefined>,
) {
  try {
    return await execFileAsync(command, args, {
      cwd,
      env: { ...process.env, ...env },
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const cause = error as Error & { stdout?: string; stderr?: string };
    const stdout = cause.stdout?.trim();
    const stderr = cause.stderr?.trim();
    const details = [stdout, stderr].filter(Boolean).join('\n');

    throw new Error(`${command} ${args.join(' ')} failed.${details ? `\n${details}` : ''}`);
  }
}

export function toWorkspaceRelativeRepoPath(owner: string, repo: string, branchName?: string) {
  const repoPath = join(REPOSITORY_ROOT, owner, repo);

  if (!branchName) {
    return repoPath;
  }

  const branchSlug =
    branchName
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'default';

  return join(repoPath, branchSlug);
}

export function toAbsoluteWorkspacePath(relativePath: string) {
  const absolutePath = resolve(WORKSPACE_ROOT, relativePath);
  const workspacePrefix = `${WORKSPACE_ROOT}${sep}`;

  if (absolutePath !== WORKSPACE_ROOT && !absolutePath.startsWith(workspacePrefix)) {
    throw new Error(`Workspace path must stay inside ${WORKSPACE_ROOT}`);
  }

  return absolutePath;
}

async function pathExists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function getRepositoryMetadata(owner: string, repo: string): Promise<RepositoryMetadata> {
  const repository = await githubRequest<{
    default_branch: string;
    html_url: string;
    description: string | null;
    name: string;
    full_name: string;
  }>(`/repos/${owner}/${repo}`);

  return {
    defaultBranch: repository.default_branch,
    repositoryUrl: repository.html_url,
    description: repository.description,
    name: repository.name,
    fullName: repository.full_name,
  };
}

export function authenticatedGitRemote(owner: string, repo: string) {
  return `https://x-access-token:${getGitHubToken()}@github.com/${owner}/${repo}.git`;
}

async function assertWorkspaceClean(absoluteRepoPath: string, repoPath: string) {
  const status = await runCommand('git', ['status', '--porcelain'], absoluteRepoPath);

  if (status.stdout.trim()) {
    throw new Error(
      `Repository workspace ${repoPath} has uncommitted changes. Clean it or use a separate workspace before retrying.`,
    );
  }
}

export async function ensureRepositoryWorkspace(owner: string, repo: string): Promise<RepositoryWorkspace> {
  const repository = await getRepositoryMetadata(owner, repo);
  const repoPath = toWorkspaceRelativeRepoPath(owner, repo);
  const absoluteRepoPath = toAbsoluteWorkspacePath(repoPath);
  const absoluteParentPath = resolve(absoluteRepoPath, '..');

  await mkdir(absoluteParentPath, { recursive: true });

  if (!(await pathExists(join(absoluteRepoPath, '.git')))) {
    await runCommand('git', ['clone', authenticatedGitRemote(owner, repo), absoluteRepoPath], process.cwd());
  }

  await runCommand('git', ['remote', 'set-url', 'origin', authenticatedGitRemote(owner, repo)], absoluteRepoPath);
  await runCommand('git', ['fetch', 'origin', '--prune'], absoluteRepoPath);

  return {
    repoPath,
    absoluteRepoPath,
    repositoryUrl: repository.repositoryUrl,
    defaultBranch: repository.defaultBranch,
  };
}

export async function prepareRepositoryWorkspace(params: {
  owner: string;
  repo: string;
  branchName?: string;
  baseBranch?: string;
}): Promise<PreparedRepositoryWorkspace> {
  const repository = await getRepositoryMetadata(params.owner, params.repo);
  const resolvedBaseBranch = params.baseBranch ?? repository.defaultBranch;
  const workingBranch = params.branchName ?? resolvedBaseBranch;
  const repoPath = toWorkspaceRelativeRepoPath(params.owner, params.repo, params.branchName);
  const absoluteRepoPath = toAbsoluteWorkspacePath(repoPath);
  const absoluteParentPath = resolve(absoluteRepoPath, '..');

  await mkdir(absoluteParentPath, { recursive: true });

  if (!(await pathExists(join(absoluteRepoPath, '.git')))) {
    await runCommand(
      'git',
      ['clone', authenticatedGitRemote(params.owner, params.repo), absoluteRepoPath],
      process.cwd(),
    );
  } else {
    await assertWorkspaceClean(absoluteRepoPath, repoPath);
  }

  await runCommand('git', ['remote', 'set-url', 'origin', authenticatedGitRemote(params.owner, params.repo)], absoluteRepoPath);
  await runCommand('git', ['fetch', 'origin', '--prune'], absoluteRepoPath);
  await runCommand('git', ['checkout', resolvedBaseBranch], absoluteRepoPath);
  await runCommand('git', ['reset', '--hard', `origin/${resolvedBaseBranch}`], absoluteRepoPath);

  if (workingBranch !== resolvedBaseBranch) {
    await runCommand('git', ['checkout', '-B', workingBranch, `origin/${resolvedBaseBranch}`], absoluteRepoPath);
  }

  return {
    repoPath,
    absoluteRepoPath,
    defaultBranch: repository.defaultBranch,
    baseBranch: resolvedBaseBranch,
    workingBranch,
    repositoryUrl: repository.repositoryUrl,
  };
}

export async function checkoutRemoteBranch(params: {
  owner: string;
  repo: string;
  branchName: string;
  localBranchName?: string;
}) {
  const workspace = await ensureRepositoryWorkspace(params.owner, params.repo);
  await assertWorkspaceClean(workspace.absoluteRepoPath, workspace.repoPath);

  const localBranchName = params.localBranchName ?? params.branchName;
  await runCommand(
    'git',
    ['checkout', '-B', localBranchName, `origin/${params.branchName}`],
    workspace.absoluteRepoPath,
  );

  return {
    ...workspace,
    checkedOutBranch: localBranchName,
    sourceBranch: params.branchName,
  };
}

export async function checkoutExistingLocalBranch(repoPath: string, branchName: string) {
  const absoluteRepoPath = toAbsoluteWorkspacePath(repoPath);
  await assertWorkspaceClean(absoluteRepoPath, repoPath);
  await runCommand('git', ['checkout', branchName], absoluteRepoPath);
}

export async function listChangedFilesBetweenRefs(params: {
  repoPath: string;
  baseRef: string;
  headRef: string;
}) {
  const absoluteRepoPath = toAbsoluteWorkspacePath(params.repoPath);
  const result = await runCommand(
    'git',
    ['diff', '--name-only', `${params.baseRef}...${params.headRef}`],
    absoluteRepoPath,
  );

  return result.stdout
    .split('\n')
    .map(file => file.trim())
    .filter(Boolean);
}

export async function getCommitShaForRef(repoPath: string, ref = 'HEAD') {
  const absoluteRepoPath = toAbsoluteWorkspacePath(repoPath);
  const result = await runCommand('git', ['rev-parse', ref], absoluteRepoPath);
  return result.stdout.trim();
}

export async function commitWorkspaceChanges(params: {
  repoPath: string;
  message: string;
}): Promise<CommitWorkspaceResult> {
  const absoluteRepoPath = toAbsoluteWorkspacePath(params.repoPath);
  const status = await runCommand('git', ['status', '--porcelain'], absoluteRepoPath);

  if (!status.stdout.trim()) {
    throw new Error(`No file changes were found in ${params.repoPath}.`);
  }

  await runCommand('git', ['add', '-A'], absoluteRepoPath);
  await runCommand('git', ['commit', '-m', params.message], absoluteRepoPath, {
    GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? 'Swarm Bot',
    GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? 'swarm-bot@users.noreply.github.com',
    GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? process.env.GIT_AUTHOR_NAME ?? 'Swarm Bot',
    GIT_COMMITTER_EMAIL:
      process.env.GIT_COMMITTER_EMAIL ?? process.env.GIT_AUTHOR_EMAIL ?? 'swarm-bot@users.noreply.github.com',
  });

  const [branchNameResult, commitShaResult, changedFilesResult] = await Promise.all([
    runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], absoluteRepoPath),
    runCommand('git', ['rev-parse', 'HEAD'], absoluteRepoPath),
    runCommand('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'], absoluteRepoPath),
  ]);

  return {
    branchName: branchNameResult.stdout.trim(),
    commitSha: commitShaResult.stdout.trim(),
    changedFiles: changedFilesResult.stdout
      .split('\n')
      .map(file => file.trim())
      .filter(Boolean),
  };
}

export async function createPullRequest(params: {
  owner: string;
  repo: string;
  repoPath: string;
  baseBranch?: string;
  title: string;
  body: string;
  draft?: boolean;
}): Promise<PullRequestResult> {
  const absoluteRepoPath = toAbsoluteWorkspacePath(params.repoPath);
  const repository = await getRepositoryMetadata(params.owner, params.repo);
  const resolvedBaseBranch = params.baseBranch ?? repository.defaultBranch;

  const [branchNameResult, commitShaResult] = await Promise.all([
    runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], absoluteRepoPath),
    runCommand('git', ['rev-parse', 'HEAD'], absoluteRepoPath),
  ]);

  const branchName = branchNameResult.stdout.trim();
  const commitSha = commitShaResult.stdout.trim();

  await runCommand('git', ['push', '-u', 'origin', branchName], absoluteRepoPath);

  const existingPullRequests = await githubRequest<
    Array<{
      number: number;
      html_url: string;
      title: string;
      base: { ref: string };
      head: { ref: string };
    }>
  >(`/repos/${params.owner}/${params.repo}/pulls`, {}, { state: 'open', head: `${params.owner}:${branchName}`, per_page: 5 });

  if (existingPullRequests.length > 0) {
    const existing = existingPullRequests[0];
    return {
      number: existing.number,
      url: existing.html_url,
      branchName: existing.head.ref,
      baseBranch: existing.base.ref,
      commitSha,
      title: existing.title,
    };
  }

  const pullRequest = await githubRequest<{
    number: number;
    html_url: string;
    title: string;
    base: { ref: string };
    head: { ref: string };
  }>(`/repos/${params.owner}/${params.repo}/pulls`, {
    method: 'POST',
    body: JSON.stringify({
      title: params.title,
      body: params.body,
      head: branchName,
      base: resolvedBaseBranch,
      draft: params.draft ?? false,
    }),
    headers: {
      'Content-Type': 'application/json',
    },
  });

  return {
    number: pullRequest.number,
    url: pullRequest.html_url,
    branchName: pullRequest.head.ref,
    baseBranch: pullRequest.base.ref,
    commitSha,
    title: pullRequest.title,
  };
}

export async function getPullRequest(params: {
  owner: string;
  repo: string;
  pullRequestNumber: number;
}): Promise<PullRequestMetadata> {
  const pullRequest = await githubRequest<{
    number: number;
    title: string;
    body: string | null;
    state: string;
    draft: boolean;
    html_url: string;
    head: { ref: string };
    base: { ref: string };
    mergeable: boolean | null;
  }>(`/repos/${params.owner}/${params.repo}/pulls/${params.pullRequestNumber}`);

  return {
    number: pullRequest.number,
    title: pullRequest.title,
    body: pullRequest.body ?? '',
    state: pullRequest.state,
    draft: pullRequest.draft,
    url: pullRequest.html_url,
    headBranch: pullRequest.head.ref,
    baseBranch: pullRequest.base.ref,
    mergeable: pullRequest.mergeable,
  };
}

export async function listPullRequestFiles(params: {
  owner: string;
  repo: string;
  pullRequestNumber: number;
  limit?: number;
  patchCharactersPerFile?: number;
}): Promise<PullRequestFile[]> {
  const files = await githubRequest<
    Array<{
      filename: string;
      status: string;
      additions: number;
      deletions: number;
      changes: number;
      patch?: string;
    }>
  >(`/repos/${params.owner}/${params.repo}/pulls/${params.pullRequestNumber}/files`, {}, {
    per_page: params.limit ?? 100,
  });

  return files.map(file => ({
    filename: file.filename,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    changes: file.changes,
    patch: file.patch ? file.patch.slice(0, params.patchCharactersPerFile ?? 4000) : null,
  }));
}

export async function submitPullRequestReview(params: {
  owner: string;
  repo: string;
  pullRequestNumber: number;
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
  body: string;
  comments?: ReviewCommentInput[];
}): Promise<PullRequestReviewResult> {
  const review = await githubRequest<{
    id: number;
    state: string;
    html_url: string | null;
  }>(`/repos/${params.owner}/${params.repo}/pulls/${params.pullRequestNumber}/reviews`, {
    method: 'POST',
    body: JSON.stringify({
      event: params.event,
      body: params.body,
      comments: params.comments && params.comments.length > 0 ? params.comments : undefined,
    }),
    headers: {
      'Content-Type': 'application/json',
    },
  });

  return {
    reviewId: review.id,
    state: review.state,
    url: review.html_url,
  };
}
