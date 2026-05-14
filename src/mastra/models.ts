import { createOpenRouter } from '@openrouter/ai-sdk-provider';

const openrouter = createOpenRouter({
    apiKey: process.env.OPENROUTER_API_KEY,
});

export const FAST_MODEL = openrouter('anthropic/claude-haiku-4.5');
export const REASONING_MODEL = openrouter('anthropic/claude-sonnet-4-5'); 