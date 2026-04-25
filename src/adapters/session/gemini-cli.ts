import { config } from '../../config/config';
import type { Message } from '../../types/harmony-types';
import { Role } from '../../types/harmony-types';
import { formatToolCall } from './shared/tool-formatting';
import type { SessionAdapter, SessionParseResult } from './types';

interface GeminiSession {
  sessionId?: string;
  projectHash?: string;
  startTime?: string;
  lastUpdated?: string;
  messages?: unknown[];
}

interface GeminiEntry {
  id?: string;
  type?: string;
  timestamp?: string;
  content?: unknown;
  thoughts?: Array<{ subject?: string; description?: string; timestamp?: string }>;
  tokens?: {
    input?: number;
    output?: number;
    cached?: number;
    thoughts?: number;
    tool?: number;
    total?: number;
  };
  model?: string;
  toolCalls?: Array<{
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
    result?: unknown;
    status?: string;
    resultDisplay?: unknown;
    description?: string;
    displayName?: string;
  }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const unwrapSession = (raw: unknown[]): GeminiSession | null => {
  if (raw.length !== 1) return null;
  const obj = raw[0];
  if (!isRecord(obj)) return null;
  return obj as GeminiSession;
};

const KNOWN_TYPES = new Set(['info', 'user', 'gemini']);

export const isGeminiCliSession = (raw: unknown[]): boolean => {
  const session = unwrapSession(raw);
  if (!session) return false;
  if (typeof session.sessionId !== 'string') return false;
  if (!Array.isArray(session.messages)) return false;
  if (session.messages.length === 0) return true; // empty but valid shape
  let typed = 0;
  let objectCount = 0;
  for (const m of session.messages) {
    if (!isRecord(m)) continue;
    objectCount += 1;
    if (typeof m.type === 'string' && KNOWN_TYPES.has(m.type)) typed += 1;
  }
  if (objectCount === 0) return false;
  return typed / objectCount >= 0.6;
};

const extractUserText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (isRecord(block) && typeof block.text === 'string') parts.push(block.text);
    }
    return parts.join('');
  }
  return '';
};

const renderThoughts = (thoughts: GeminiEntry['thoughts']): string => {
  if (!thoughts || thoughts.length === 0) return '';
  return thoughts
    .map(t => {
      const subject = t.subject?.trim() ?? '';
      const desc = t.description?.trim() ?? '';
      return subject.length > 0 ? `**${subject}**\n${desc}` : desc;
    })
    .filter(s => s.length > 0)
    .join('\n\n');
};

const extractToolOutput = (tc: NonNullable<GeminiEntry['toolCalls']>[number]): string => {
  const result = tc.result;
  if (Array.isArray(result) && result.length > 0) {
    const first = result[0];
    if (
      isRecord(first) &&
      isRecord(first.functionResponse) &&
      isRecord((first.functionResponse as Record<string, unknown>).response)
    ) {
      const response = (first.functionResponse as Record<string, unknown>).response as Record<string, unknown>;
      if (typeof response.output === 'string') return response.output;
    }
  }
  if (typeof tc.resultDisplay === 'string' && tc.resultDisplay.length > 0) return tc.resultDisplay;
  if (isRecord(tc.resultDisplay) && typeof tc.resultDisplay.summary === 'string') {
    return tc.resultDisplay.summary;
  }
  if (result !== undefined) {
    try { return JSON.stringify(result, null, 2); } catch { /* fall through */ }
  }
  return '[empty output]';
};

export const parseGeminiCliSession = (
  raw: unknown[]
): SessionParseResult | null => {
  const session = unwrapSession(raw);
  if (!session) return null;
  if (!isGeminiCliSession(raw)) return null;
  const entries = (session.messages ?? []) as GeminiEntry[];
  if (entries.length === 0) return null;

  const sessionId = session.sessionId ?? `gemini-cli-${Date.now()}`;
  const messages: Message[] = [];
  let totalTokens = 0;

  // Find the first gemini entry that carries a model for the header.
  const firstModel = entries.find(
    e => isRecord(e) && e.type === 'gemini' && typeof e.model === 'string'
  )?.model;

  // Header
  const headerLines: string[] = ['gemini-cli session'];
  headerLines.push(`id: ${sessionId}`);
  if (session.projectHash) headerLines.push(`project: ${session.projectHash}`);
  if (session.startTime) headerLines.push(`started: ${session.startTime}`);
  if (firstModel) headerLines.push(`model: ${firstModel}`);
  messages.push({
    id: `${sessionId}-header`,
    role: Role.System,
    name: 'gemini-cli',
    content: [{ text: headerLines.join('\n') }],
    metadata: {
      gemini_cli_entry_type: 'session_header',
      gemini_cli_session: {
        sessionId: session.sessionId,
        projectHash: session.projectHash,
        startTime: session.startTime,
        lastUpdated: session.lastUpdated
      }
    }
  });

  for (const rawEntry of entries) {
    if (!isRecord(rawEntry) || typeof rawEntry.type !== 'string') continue;
    const entry = rawEntry as unknown as GeminiEntry;
    const entryId = typeof entry.id === 'string' ? entry.id : `${messages.length}`;

    if (entry.type === 'info') {
      const text = typeof entry.content === 'string' ? entry.content : '';
      if (text.trim().length === 0) continue;
      messages.push({
        id: `${sessionId}-${entryId}-info`,
        role: Role.System,
        name: 'gemini-cli',
        channel: 'info',
        content: [{ text }],
        metadata: {
          gemini_cli_entry_type: 'info',
          gemini_cli_entry_id: entry.id
        }
      });
      continue;
    }

    if (entry.type === 'user') {
      const text = extractUserText(entry.content).trim();
      if (text.length === 0) continue;
      messages.push({
        id: `${sessionId}-${entryId}`,
        role: Role.User,
        content: [{ text }],
        metadata: {
          gemini_cli_entry_type: 'user',
          gemini_cli_entry_id: entry.id
        }
      });
      continue;
    }

    if (entry.type === 'gemini') {
      // Thoughts → analysis
      const thoughtsText = renderThoughts(entry.thoughts);
      if (thoughtsText.length > 0) {
        messages.push({
          id: `${sessionId}-${entryId}-thinking`,
          role: Role.Assistant,
          channel: 'analysis',
          content: [{ text: thoughtsText }],
          metadata: {
            gemini_cli_entry_type: 'gemini',
            gemini_cli_block_type: 'thoughts',
            gemini_cli_entry_id: entry.id,
            gemini_cli_thoughts: entry.thoughts
          }
        });
      }

      // Text
      if (typeof entry.content === 'string' && entry.content.trim().length > 0) {
        messages.push({
          id: `${sessionId}-${entryId}-text`,
          role: Role.Assistant,
          content: [{ text: entry.content }],
          metadata: {
            gemini_cli_entry_type: 'gemini',
            gemini_cli_block_type: 'text',
            gemini_cli_entry_id: entry.id
          }
        });
      }

      // Tool calls
      if (Array.isArray(entry.toolCalls)) {
        for (const tc of entry.toolCalls) {
          const toolName = typeof tc.name === 'string' ? tc.name : 'tool';
          const tcId = typeof tc.id === 'string' ? tc.id : `${entryId}-tc`;
          const args = isRecord(tc.args) ? tc.args : {};
          const { language, text } = formatToolCall(toolName, args);

          messages.push({
            id: `${sessionId}-${tcId}-call`,
            role: Role.Tool,
            name: toolName,
            recipient: toolName,
            channel: 'call',
            content: [{ content_type: 'code', text, language }],
            metadata: {
              gemini_cli_entry_type: 'gemini',
              gemini_cli_block_type: 'tool_use',
              gemini_cli_entry_id: entry.id,
              gemini_cli_tool_call_id: tc.id
            }
          });

          const outputText = extractToolOutput(tc);
          messages.push({
            id: `${sessionId}-${tcId}-output`,
            role: Role.Tool,
            name: toolName,
            recipient: toolName,
            channel: 'output',
            content: [{ content_type: 'code', text: outputText, language: 'text' }],
            metadata: {
              gemini_cli_entry_type: 'gemini',
              gemini_cli_block_type: 'tool_result',
              gemini_cli_entry_id: entry.id,
              gemini_cli_tool_call_id: tc.id,
              gemini_cli_tool_status: tc.status
            }
          });
        }
      }

      if (entry.tokens && typeof entry.tokens.total === 'number') {
        totalTokens += entry.tokens.total;
      }
    }
  }

  const customLabels: string[][] = [
    ['Session', sessionId.slice(0, 8), sessionId, config.colors['blue-700']],
    ['Events', String(entries.length), 'Gemini message count', config.colors['green-700']]
  ];
  if (firstModel) {
    customLabels.push([
      'Model',
      firstModel,
      'First observed gemini model',
      config.colors['purple-700']
    ]);
  }
  if (totalTokens > 0) {
    customLabels.push([
      'Tokens',
      String(totalTokens),
      'Sum of tokens.total across gemini entries',
      config.colors['orange-700']
    ]);
  }

  return {
    conversation: {
      id: sessionId,
      messages,
      metadata: {
        gemini_cli_entry_counts: { events: entries.length },
        'euphony-custom-labels': customLabels
      }
    },
    customLabels
  };
};

export const geminiCliAdapter: SessionAdapter = {
  id: 'gemini-cli',
  label: 'Gemini CLI session',
  canHandle: isGeminiCliSession,
  parse: parseGeminiCliSession
};
