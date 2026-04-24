import type { Conversation } from '../../types/harmony-types';

export type SessionSourceId =
  | 'codex'
  | 'claude-code'
  | 'gemini-cli'
  | 'copilot-cli'
  | 'opencode'
  | 'cline';

export interface SessionParseResult {
  conversation: Conversation;
  customLabels: string[][];
}

export interface SessionAdapter {
  id: SessionSourceId;
  label: string;
  /**
   * Optional content-based detection. Unused in V1 (manual selection only);
   * the follow-on auto-detect spec will consume this without changing the
   * adapter contract.
   */
  canHandle?(raw: unknown[]): boolean;
  parse(raw: unknown[]): SessionParseResult | null;
}
