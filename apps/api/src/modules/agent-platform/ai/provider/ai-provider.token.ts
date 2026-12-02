/**
 * DI token for the active AI provider. The orchestrator depends on this token
 * (typed as `AiProvider`), never on a concrete class — switching providers
 * (DeepSeek → OpenAI/Gemini/Anthropic) is a one-line change in the module.
 */
export const AI_PROVIDER = 'AGENT_PLATFORM_AI_PROVIDER';

/** DI token for who reads photos and PDFs (`VisionAi`, or null when switched off): see selectVisionProvider. */
export const AI_VISION = 'AGENT_PLATFORM_AI_VISION';
