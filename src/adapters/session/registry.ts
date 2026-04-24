import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';

export const adapters: SessionAdapter[] = [];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
