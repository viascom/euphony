import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';
import { codexAdapter } from './codex';

export const adapters: SessionAdapter[] = [codexAdapter];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
