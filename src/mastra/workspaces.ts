import { Workspace, LocalFilesystem, LocalSandbox } from '@mastra/core/workspace'

export const workspace = new Workspace({
    filesystem: new LocalFilesystem({
        basePath: './workspace',
    }),
    sandbox: new LocalSandbox({
        workingDirectory: './workspace',
    }),
    skills: ['skills'],
})
