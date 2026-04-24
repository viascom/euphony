import { config } from '../../config/config';
import type { Conversation, Message } from '../../types/harmony-types';
import { Role } from '../../types/harmony-types';
import type { SessionAdapter, SessionParseResult } from './types';

interface CCEntry {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  cwd?: string;
  version?: string;
  gitBranch?: string;
  timestamp?: string;
  isSidechain?: boolean;
  leafUuid?: string;
  summary?: string;
  message?: {
    role?: string;
    model?: string;
    content?: unknown;
    usage?: { input_tokens?: number; output_tokens?: number };
    stop_reason?: string;
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

const normalizeEntries = (raw: unknown[]): CCEntry[] => {
  const entries: CCEntry[] = [];
  for (const item of raw) {
    if (isRecord(item) && typeof item.type === 'string') {
      entries.push(item as CCEntry);
    }
  }
  return entries;
};

export const isClaudeCodeSessionJSONL = (raw: unknown[]): boolean => {
  const entries = normalizeEntries(raw);
  if (entries.length === 0) return false;
  // Distinctive marker set: claude-code entries carry uuid + sessionId, or
  // are summary entries with a leafUuid.
  const hits = entries.filter(
    e =>
      ((e.type === 'user' || e.type === 'assistant') &&
        typeof e.uuid === 'string' &&
        typeof e.sessionId === 'string') ||
      (e.type === 'summary' && typeof e.leafUuid === 'string')
  ).length;
  return hits / entries.length >= 0.6;
};

export const parseClaudeCodeSession = (
  raw: unknown[]
): SessionParseResult | null => {
  const entries = normalizeEntries(raw);
  if (entries.length === 0) return null;
  if (!isClaudeCodeSessionJSONL(raw)) return null;

  const messages: Message[] = [];
  const firstNonSummary = entries.find(e => e.type !== 'summary');
  const sessionId = firstNonSummary?.sessionId ?? `claude-code-${Date.now()}`;

  // Summary entries
  const summaries = entries.filter(e => e.type === 'summary');
  if (summaries.length > 0) {
    const summaryText =
      `Session summary:\n` +
      summaries.map(s => `- ${s.summary ?? '(empty)'}`).join('\n') +
      (summaries.length > 1
        ? `\n(File contains ${summaries.length} branches; displaying all entries in file order.)`
        : '');
    messages.push({
      id: `${sessionId}-summary`,
      role: Role.System,
      name: 'claude-code',
      content: [{ text: summaryText }],
      metadata: {
        claude_code_entry_type: 'summary',
        claude_code_summaries: summaries
      }
    });
  }

  // Session header
  if (firstNonSummary) {
    const headerLines: string[] = ['claude-code session'];
    if (firstNonSummary.sessionId)
      headerLines.push(`id: ${firstNonSummary.sessionId}`);
    if (firstNonSummary.cwd) headerLines.push(`cwd: ${firstNonSummary.cwd}`);
    if (firstNonSummary.gitBranch)
      headerLines.push(`git: ${firstNonSummary.gitBranch}`);
    if (firstNonSummary.version)
      headerLines.push(`cli_version: ${firstNonSummary.version}`);
    const firstAssistantModel = entries.find(
      e => e.type === 'assistant' && e.message?.model
    )?.message?.model;
    if (firstAssistantModel) headerLines.push(`model: ${firstAssistantModel}`);

    messages.push({
      id: `${sessionId}-header`,
      role: Role.System,
      name: 'claude-code',
      content: [{ text: headerLines.join('\n') }],
      metadata: {
        claude_code_entry_type: 'session_header',
        claude_code_entry: firstNonSummary
      }
    });
  }

  // User + assistant entries (future tasks extend tool_use / thinking / tool_result)
  for (const entry of entries) {
    if (entry.type === 'user' && typeof entry.message?.content === 'string') {
      messages.push({
        id: `${sessionId}-${entry.uuid ?? messages.length}`,
        role: Role.User,
        content: [{ text: entry.message.content }],
        metadata: {
          claude_code_entry_type: 'user',
          claude_code_uuid: entry.uuid,
          claude_code_parent_uuid: entry.parentUuid
        }
      });
    } else if (entry.type === 'assistant' && Array.isArray(entry.message?.content)) {
      for (const block of entry.message!.content as Record<string, unknown>[]) {
        if (block.type === 'text' && typeof block.text === 'string') {
          messages.push({
            id: `${sessionId}-${entry.uuid ?? messages.length}-text`,
            role: Role.Assistant,
            content: [{ text: block.text }],
            metadata: {
              claude_code_entry_type: 'assistant',
              claude_code_uuid: entry.uuid,
              claude_code_parent_uuid: entry.parentUuid
            }
          });
        }
        if (block.type === 'thinking' && typeof block.thinking === 'string') {
          messages.push({
            id: `${sessionId}-${entry.uuid ?? messages.length}-thinking`,
            role: Role.Assistant,
            content: [{ text: block.thinking }],
            channel: 'analysis',
            metadata: {
              claude_code_entry_type: 'assistant',
              claude_code_block_type: 'thinking',
              claude_code_uuid: entry.uuid,
              claude_code_parent_uuid: entry.parentUuid
            }
          });
        }
      }
    }
  }

  const customLabels: string[][] = [
    ['Session', sessionId.slice(0, 8), sessionId, config.colors['blue-700']],
    ['Events', String(entries.length), 'JSONL line count', config.colors['green-700']]
  ];

  return {
    conversation: {
      id: sessionId,
      messages,
      metadata: {
        claude_code_entry_counts: { events: entries.length },
        'euphony-custom-labels': customLabels
      }
    },
    customLabels
  };
};

export const claudeCodeAdapter: SessionAdapter = {
  id: 'claude-code',
  label: 'Claude Code session',
  canHandle: isClaudeCodeSessionJSONL,
  parse: parseClaudeCodeSession
};
