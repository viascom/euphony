import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';
import { codexAdapter } from './codex';
import { claudeCodeAdapter } from './claude-code';
import { geminiCliAdapter } from './gemini-cli';
import { copilotCliAdapter } from './copilot-cli';

export const adapters: SessionAdapter[] = [
  codexAdapter,
  claudeCodeAdapter,
  geminiCliAdapter,
  copilotCliAdapter
];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
