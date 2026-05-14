export declare global {
  namespace NodeJS {
    interface ProcessEnv {
      GITHUB_TOKEN: string;
      ANTHROPIC_API_KEY?: string;
      OPENAI_API_KEY?: string;
      PI_API_KEY?: string;
      GITHUB_APP_ID?: string;
      GITHUB_PRIVATE_KEY?: string;
      GITHUB_INSTALLATION_ID?: string;
      GITHUB_WEBHOOK_SECRET?: string;
      GITHUB_BOT_USERNAME?: string;
      GIT_AUTHOR_NAME?: string;
      GIT_AUTHOR_EMAIL?: string;
      GIT_COMMITTER_NAME?: string;
      GIT_COMMITTER_EMAIL?: string;
      SANDCASTLE_PROVIDER?: 'docker' | 'podman';
      SANDCASTLE_IMAGE_NAME?: string;
      SANDCASTLE_NETWORK?: string;
      SANDCASTLE_AGENT_PROVIDER?: 'claude_code' | 'codex' | 'opencode' | 'pi';
      SANDCASTLE_AGENT_MODEL?: string;
      SANDCASTLE_AGENT_EFFORT?: string;
      SANDCASTLE_IDLE_TIMEOUT_SECONDS?: string;
      SANDCASTLE_ENGINEER_MAX_ITERATIONS?: string;
      SANDCASTLE_REVIEWER_MAX_ITERATIONS?: string;
      SANDCASTLE_COPY_TO_WORKTREE?: string;
      SANDCASTLE_PASSTHROUGH_ENV?: string;
      SANDCASTLE_SANDBOX_READY_COMMANDS?: string;
    }
  }
}