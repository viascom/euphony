import { config } from '../../config/config';
import type { Message } from '../../types/harmony-types';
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

const buildUnifiedDiff = (filePath: string, oldText: string, newText: string): string => {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  const display = filePath || 'file';
  const header =
    `--- a/${display}\n+++ b/${display}\n` +
    `@@ -1,${oldLines.length} +1,${newLines.length} @@\n`;
  const body =
    oldLines.map(l => `-${l}`).join('\n') + '\n' +
    newLines.map(l => `+${l}`).join('\n');
  return header + body;
};

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

const inferLanguageFromPath = (path: string): string => {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return 'text';
  const ext = path.slice(dot + 1).toLowerCase();
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
    md: 'markdown', json: 'json', yml: 'yaml', yaml: 'yaml',
    html: 'html', css: 'css', sh: 'bash', bash: 'bash', sql: 'sql'
  };
  return map[ext] ?? 'text';
};

export const isClaudeCodeSessionJSONL = (raw: unknown[]): boolean => {
  const entries = normalizeEntries(raw);
  if (entries.length === 0) return false;
  // Distinctive marker: any record carrying a string `sessionId` (the field is
  // pervasive across every Claude Code entry type — user/assistant/attachment/
  // permission-mode/system/last-prompt/custom-title/agent-name — and is not
  // used by the Codex format), or a `summary` entry with a `leafUuid`.
  const hits = entries.filter(
    e =>
      typeof e.sessionId === 'string' ||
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

  const toolUseIdToName = new Map<string, string>();
  const messages: Message[] = [];
  const firstNonSummary = entries.find(e => e.type !== 'summary');
  const sessionId = firstNonSummary?.sessionId ?? `claude-code-${Date.now()}`;

  // Summary entries
  const summaries = entries.filter(e => e.type === 'summary');
  if (summaries.length > 0) {
    const summaryText =
      'Session summary:\n' +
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
    if (entry.type === 'user') {
      const content = entry.message?.content;
      if (typeof content === 'string') {
        if (content.trim() === '') continue;   // skip silent empty per spec
        messages.push({
          id: `${sessionId}-${entry.uuid ?? messages.length}`,
          role: Role.User,
          content: [{ text: content }],
          metadata: {
            claude_code_entry_type: 'user',
            claude_code_uuid: entry.uuid,
            claude_code_parent_uuid: entry.parentUuid
          }
        });
        continue;
      }
      if (Array.isArray(content)) {
        for (const block of content as Record<string, unknown>[]) {
          if (block.type !== 'tool_result') continue;
          const useId = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
          const toolName = toolUseIdToName.get(useId) ?? 'tool';
          const bodyRaw = block.content;
          const outputText =
            typeof bodyRaw === 'string'
              ? bodyRaw
              : Array.isArray(bodyRaw)
                ? bodyRaw.map(b => (isRecord(b) && typeof b.text === 'string' ? b.text : '[non-text block]')).join('\n')
                : '[empty output]';
          messages.push({
            id: `${sessionId}-${useId || entry.uuid}-output`,
            role: Role.Tool,
            name: toolName,
            recipient: toolName,
            channel: 'output',
            content: [{ content_type: 'code', text: outputText, language: 'text' }],
            metadata: {
              claude_code_entry_type: 'user',
              claude_code_block_type: 'tool_result',
              claude_code_tool_use_id: useId,
              claude_code_is_error: Boolean(block.is_error),
              claude_code_uuid: entry.uuid,
              claude_code_parent_uuid: entry.parentUuid
            }
          });
        }
        continue;
      }
      // unknown content shape — skip silently
    } else if (entry.type === 'assistant' && Array.isArray(entry.message?.content)) {
      for (const block of entry.message.content as Record<string, unknown>[]) {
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
        if (block.type === 'thinking') {
          const plaintext =
            typeof block.thinking === 'string' ? block.thinking : '';
          const signature =
            typeof block.signature === 'string' ? block.signature : '';
          const sigPreview =
            signature.length > 100 ? `${signature.slice(0, 100)}…` : signature;
          const text =
            plaintext.length > 0
              ? plaintext
              : signature.length > 0
                ? `signature: ${sigPreview}`
                : '(thinking redacted)';
          messages.push({
            id: `${sessionId}-${entry.uuid ?? messages.length}-thinking`,
            role: Role.Assistant,
            content: [{ text }],
            channel: 'analysis',
            metadata: {
              claude_code_entry_type: 'assistant',
              claude_code_block_type: 'thinking',
              claude_code_thinking_redacted: plaintext.length === 0,
              claude_code_thinking_signature: signature || undefined,
              claude_code_uuid: entry.uuid,
              claude_code_parent_uuid: entry.parentUuid
            }
          });
        }
        if (block.type === 'redacted_thinking') {
          const data = typeof block.data === 'string' ? block.data : '';
          const dataPreview =
            data.length > 100 ? `${data.slice(0, 100)}…` : data;
          messages.push({
            id: `${sessionId}-${entry.uuid ?? messages.length}-thinking`,
            role: Role.Assistant,
            content: [
              {
                text:
                  data.length > 0
                    ? `redacted_thinking: ${dataPreview}`
                    : '(thinking redacted)'
              }
            ],
            channel: 'analysis',
            metadata: {
              claude_code_entry_type: 'assistant',
              claude_code_block_type: 'redacted_thinking',
              claude_code_thinking_redacted: true,
              claude_code_thinking_data: data || undefined,
              claude_code_uuid: entry.uuid,
              claude_code_parent_uuid: entry.parentUuid
            }
          });
        }
        if (block.type === 'tool_use' && typeof block.name === 'string') {
          const toolName = block.name;
          const input = (block.input ?? {}) as Record<string, unknown>;
          const blockId = typeof block.id === 'string' ? block.id : `${entry.uuid}-tu`;

          toolUseIdToName.set(blockId, toolName);

          let codeText: string;
          let language: string;
          if (toolName === 'Bash' && typeof input.command === 'string') {
            codeText = input.command;
            language = 'bash';
          } else if (toolName === 'Edit') {
            codeText = buildUnifiedDiff(
              asString(input.file_path),
              asString(input.old_string),
              asString(input.new_string)
            );
            language = 'diff';
          } else if (toolName === 'Write') {
            codeText = asString(input.content);
            language = inferLanguageFromPath(asString(input.file_path));
          } else {
            codeText = JSON.stringify(input, null, 2);
            language = 'json';
          }

          messages.push({
            id: `${sessionId}-${blockId}-call`,
            role: Role.Tool,
            name: toolName,
            recipient: toolName,
            channel: 'call',
            content: [{ content_type: 'code', text: codeText, language }],
            metadata: {
              claude_code_entry_type: 'assistant',
              claude_code_block_type: 'tool_use',
              claude_code_tool: toolName,
              claude_code_tool_use_id: blockId,
              claude_code_uuid: entry.uuid
            }
          });
        }
      }
    }
  }

  let totalTokens = 0;
  for (const e of entries) {
    if (e.type === 'assistant' && e.message?.usage) {
      totalTokens +=
        (e.message.usage.input_tokens ?? 0) +
        (e.message.usage.output_tokens ?? 0);
    }
  }

  const customLabels: string[][] = [
    ['Session', sessionId.slice(0, 8), sessionId, config.colors['blue-700']],
    ['Events', String(entries.length), 'JSONL line count', config.colors['green-700']]
  ];
  const firstAssistantModel2 = entries.find(
    e => e.type === 'assistant' && e.message?.model
  )?.message?.model;
  if (firstAssistantModel2) {
    customLabels.push(['Model', firstAssistantModel2, 'First observed assistant model', config.colors['purple-700']]);
  }
  if (firstNonSummary?.version) {
    customLabels.push(['CLI', firstNonSummary.version, 'Claude Code CLI version', config.colors['gray-700']]);
  }
  if (totalTokens > 0) {
    customLabels.push([
      'Tokens', String(totalTokens),
      'Sum of input+output tokens across assistant entries',
      config.colors['orange-700']
    ]);
  }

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
