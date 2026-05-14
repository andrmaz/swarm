
import { Mastra } from '@mastra/core/mastra';
import { MastraCompositeStore } from '@mastra/core/storage';
import { DuckDBStore } from '@mastra/duckdb';
import { LibSQLStore } from '@mastra/libsql';
import { PinoLogger } from '@mastra/loggers';
import { CloudExporter, DefaultExporter, Observability, SensitiveDataFilter } from '@mastra/observability';

import { codeReviewerAgent } from './agents/code-reviewer-agent';
import { orchestratorAgent } from './agents/orchestrator-agent';
import { productManagerAgent } from './agents/product-manager-agent';
import { softwareArchitectAgent } from './agents/software-architect-agent';
import { softwareEngineerAgent } from './agents/software-engineer-agent';
import { githubAutomationTools } from './tools/github-tools';
import { githubSideProjectWorkflow } from './workflows/github-side-project-workflow';

export const mastra = new Mastra({
  agents: {
    orchestratorAgent,
    productManagerAgent,
    softwareArchitectAgent,
    softwareEngineerAgent,
    codeReviewerAgent,
  },
  workflows: {
    githubSideProjectWorkflow,
  },
  tools: githubAutomationTools,
  storage: new MastraCompositeStore({
    id: 'composite-storage',
    default: new LibSQLStore({
      id: 'mastra-storage',
      url: 'file:./mastra.db',
    }),
    domains: {
      observability: await new DuckDBStore().getStore('observability'),
    },
  }),
  logger: new PinoLogger({
    name: 'Mastra',
    level: 'info',
  }),
  observability: new Observability({
    configs: {
      default: {
        serviceName: 'mastra',
        exporters: [
          new DefaultExporter(), // Persists traces to storage for Mastra Studio
          new CloudExporter(), // Sends observability data to hosted Mastra Studio (if MASTRA_CLOUD_ACCESS_TOKEN is set)
        ],
        spanOutputProcessors: [
          new SensitiveDataFilter(), // Redacts sensitive data like passwords, tokens, keys
        ],
      },
    },
  }),
});
