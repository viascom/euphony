import { config } from '../../config/config';
import type { Message } from '../../types/harmony-types';
import { Role } from '../../types/harmony-types';
import { formatToolCall } from './shared/tool-formatting';
import type { SessionAdapter, SessionParseResult } from './types';

interface CopilotEvent {
  type?: string;
  id?: string;
  parentId?: string;
  timestamp?: string;
  data?: Record<string, unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const TOP_NAMESPACES = new Set([
  'session',
  'assistant',
  'user',
  'tool',
  'hook',
  'system'
]);

const normalizeEvents = (raw: unknown[]): CopilotEvent[] => {
  const out: CopilotEvent[] = [];
  for (const item of raw) {
    if (isRecord(item) && typeof item.type === 'string') {
      out.push(item as CopilotEvent);
    }
  }
  return out;
};

export const isCopilotCliSession = (raw: unknown[]): boolean => {
  const events = normalizeEvents(raw);
  if (events.length === 0) return false;
  // Strong marker: session.start with producer copilot-agent.
  for (const e of events) {
    if (
      e.type === 'session.start' &&
      isRecord(e.data) &&
      e.data.producer === 'copilot-agent'
    ) {
      return true;
    }
  }
  // Soft signal: majority of events carry id + timestamp + known top namespace.
  let hits = 0;
  for (const e of events) {
    const ns = (e.type ?? '').split('.')[0];
    if (
      typeof e.id === 'string' &&
      typeof e.timestamp === 'string' &&
      TOP_NAMESPACES.has(ns)
    ) {
      hits += 1;
    }
  }
  return hits / events.length >= 0.6;
};

const LIFECYCLE_DROPPED = new Set([
  'assistant.turn_start',
  'assistant.turn_end',
  'hook.start',
  'hook.end'
]);

const HEADER_FOLDED = new Set([
  'session.start',
  'session.model_change',
  'system.message'
]);

const RENDERED = new Set([
  'session.info',
  'user.message',
  'assistant.message',
  'tool.execution_start',
  'tool.execution_complete'
]);

interface CopilotHeader {
  sessionId: string;
  cwd?: string;
  branch?: string;
  commit?: string;
  copilotVersion?: string;
  firstModel?: string;
}

const extractHeader = (events: CopilotEvent[]): CopilotHeader => {
  const start = events.find(e => e.type === 'session.start');
  const sessionId =
    (isRecord(start?.data) && typeof start!.data!.sessionId === 'string'
      ? (start!.data!.sessionId as string)
      : undefined) ??
    events.find(e => isRecord(e.data) && typeof e.data!.sessionId === 'string')
      ?.data?.sessionId as string | undefined ??
    `copilot-cli-${Date.now()}`;

  const ctx = isRecord(start?.data) && isRecord(start!.data!.context)
    ? (start!.data!.context as Record<string, unknown>)
    : {};

  const cwd = typeof ctx.cwd === 'string' ? ctx.cwd : undefined;
  const branch = typeof ctx.branch === 'string' ? ctx.branch : undefined;
  const rawCommit = typeof ctx.headCommit === 'string' ? ctx.headCommit : undefined;
  const commit = rawCommit ? rawCommit.slice(0, 7) : undefined;
  const copilotVersion =
    isRecord(start?.data) && typeof start!.data!.copilotVersion === 'string'
      ? (start!.data!.copilotVersion as string)
      : undefined;

  const modelChange = events.find(e => e.type === 'session.model_change');
  const modelFromChange =
    isRecord(modelChange?.data) && typeof modelChange!.data!.newModel === 'string'
      ? (modelChange!.data!.newModel as string)
      : undefined;
  const modelFromAssistant = events.find(
    e =>
      e.type === 'assistant.message' &&
      isRecord(e.data) &&
      typeof e.data.model === 'string'
  )?.data?.model as string | undefined;
  const firstModel = modelFromChange ?? modelFromAssistant;

  return { sessionId, cwd, branch, commit, copilotVersion, firstModel };
};

const toolOutputText = (data: Record<string, unknown>): string => {
  if (typeof data.output === 'string' && data.output.length > 0) return data.output;
  if (typeof data.result === 'string' && data.result.length > 0) return data.result;
  if (isRecord(data.result)) {
    const inner = data.result;
    if (typeof inner.content === 'string' && inner.content.length > 0) return inner.content;
  }
  if (data.result !== undefined) {
    try { return JSON.stringify(data.result, null, 2); } catch { /* fall */ }
  }
  try { return JSON.stringify(data, null, 2); } catch { /* fall */ }
  return '[empty output]';
};

export const parseCopilotCliSession = (
  raw: unknown[]
): SessionParseResult | null => {
  const events = normalizeEvents(raw);
  if (events.length === 0) return null;
  if (!isCopilotCliSession(raw)) return null;

  const header = extractHeader(events);
  const messages: Message[] = [];
  const toolNames = new Map<string, string>();
  let droppedKnown = 0;
  let droppedUnknown = 0;

  // Header message
  const headerLines: string[] = ['copilot-cli session'];
  headerLines.push(`id: ${header.sessionId}`);
  if (header.cwd) headerLines.push(`cwd: ${header.cwd}`);
  if (header.branch) headerLines.push(`git: ${header.branch}`);
  if (header.commit) headerLines.push(`commit: ${header.commit}`);
  if (header.copilotVersion) headerLines.push(`cli: copilot-agent ${header.copilotVersion}`);
  if (header.firstModel) headerLines.push(`model: ${header.firstModel}`);
  messages.push({
    id: `${header.sessionId}-header`,
    role: Role.System,
    name: 'copilot-cli',
    content: [{ text: headerLines.join('\n') }],
    metadata: {
      copilot_cli_event_type: 'session_header',
      copilot_cli_header: header
    }
  });

  for (const event of events) {
    const type = event.type!;
    const data = isRecord(event.data) ? event.data : {};

    if (HEADER_FOLDED.has(type)) continue;

    if (LIFECYCLE_DROPPED.has(type)) {
      droppedKnown += 1;
      continue;
    }

    if (!RENDERED.has(type)) {
      droppedUnknown += 1;
      continue;
    }

    if (type === 'session.info') {
      const text = typeof data.message === 'string' ? data.message : '';
      if (text.trim().length === 0) continue;
      messages.push({
        id: `${header.sessionId}-${event.id}-info`,
        role: Role.System,
        name: 'copilot-cli',
        channel: 'info',
        content: [{ text }],
        metadata: {
          copilot_cli_event_type: type,
          copilot_cli_event_id: event.id,
          copilot_cli_parent_id: event.parentId,
          copilot_cli_info_type: data.infoType
        }
      });
      continue;
    }

    if (type === 'user.message') {
      const text = typeof data.content === 'string' ? data.content : '';
      if (text.trim().length === 0) continue;
      messages.push({
        id: `${header.sessionId}-${event.id}`,
        role: Role.User,
        content: [{ text }],
        metadata: {
          copilot_cli_event_type: type,
          copilot_cli_event_id: event.id,
          copilot_cli_parent_id: event.parentId,
          copilot_cli_transformed_content: data.transformedContent
        }
      });
      continue;
    }

    if (type === 'assistant.message') {
      const text = typeof data.content === 'string' ? data.content : '';
      if (text.trim().length > 0) {
        messages.push({
          id: `${header.sessionId}-${event.id}-text`,
          role: Role.Assistant,
          content: [{ text }],
          metadata: {
            copilot_cli_event_type: type,
            copilot_cli_event_id: event.id,
            copilot_cli_parent_id: event.parentId,
            copilot_cli_message_id: data.messageId
          }
        });
      }
      const toolRequests = Array.isArray(data.toolRequests) ? data.toolRequests : [];
      for (const req of toolRequests) {
        if (!isRecord(req)) continue;
        const toolCallId = typeof req.toolCallId === 'string' ? req.toolCallId : undefined;
        const toolName = typeof req.name === 'string' ? req.name : 'tool';
        if (toolCallId) toolNames.set(toolCallId, toolName);
        const args = isRecord(req.arguments) ? req.arguments : {};
        const { language, text: codeText } = formatToolCall(toolName, args);
        messages.push({
          id: `${header.sessionId}-${toolCallId ?? event.id}-call`,
          role: Role.Tool,
          name: toolName,
          recipient: toolName,
          channel: 'call',
          content: [{ content_type: 'code', text: codeText, language }],
          metadata: {
            copilot_cli_event_type: type,
            copilot_cli_event_id: event.id,
            copilot_cli_parent_id: event.parentId,
            copilot_cli_tool_call_id: toolCallId
          }
        });
      }
      continue;
    }

    if (type === 'tool.execution_start') {
      const toolCallId = typeof data.toolCallId === 'string' ? data.toolCallId : undefined;
      const toolName = typeof data.toolName === 'string' ? data.toolName : undefined;
      if (toolCallId && toolName && !toolNames.has(toolCallId)) {
        toolNames.set(toolCallId, toolName);
        const args = isRecord(data.arguments) ? data.arguments : {};
        const { language, text: codeText } = formatToolCall(toolName, args);
        messages.push({
          id: `${header.sessionId}-${toolCallId}-call`,
          role: Role.Tool,
          name: toolName,
          recipient: toolName,
          channel: 'call',
          content: [{ content_type: 'code', text: codeText, language }],
          metadata: {
            copilot_cli_event_type: type,
            copilot_cli_event_id: event.id,
            copilot_cli_parent_id: event.parentId,
            copilot_cli_tool_call_id: toolCallId
          }
        });
      }
      continue;
    }

    if (type === 'tool.execution_complete') {
      const toolCallId = typeof data.toolCallId === 'string' ? data.toolCallId : undefined;
      const toolName =
        (toolCallId && toolNames.get(toolCallId)) ||
        (typeof data.toolName === 'string' ? data.toolName : 'tool');
      const text = toolOutputText(data);
      const isError =
        (data.status !== undefined && data.status !== 'success') ||
        Boolean(data.error) ||
        data.success === false;
      messages.push({
        id: `${header.sessionId}-${toolCallId ?? event.id}-output`,
        role: Role.Tool,
        name: toolName,
        recipient: toolName,
        channel: 'output',
        content: [{ content_type: 'code', text, language: 'text' }],
        metadata: {
          copilot_cli_event_type: type,
          copilot_cli_event_id: event.id,
          copilot_cli_parent_id: event.parentId,
          copilot_cli_tool_call_id: toolCallId,
          copilot_cli_error: isError
        }
      });
      continue;
    }
  }

  const customLabels: string[][] = [
    [
      'Session',
      header.sessionId.slice(0, 8),
      header.sessionId,
      config.colors['blue-700']
    ],
    [
      'Events',
      String(events.length),
      'Normalized event count (malformed JSON lines dropped)',
      config.colors['green-700']
    ]
  ];
  if (header.firstModel) {
    customLabels.push([
      'Model',
      header.firstModel,
      'First observed model',
      config.colors['purple-700']
    ]);
  }
  if (header.copilotVersion) {
    customLabels.push([
      'CLI',
      header.copilotVersion,
      'copilot-agent version',
      config.colors['gray-700']
    ]);
  }

  return {
    conversation: {
      id: header.sessionId,
      messages,
      metadata: {
        copilot_cli_event_counts: { events: events.length },
        copilot_cli_dropped_known: droppedKnown,
        copilot_cli_dropped_unknown: droppedUnknown,
        'euphony-custom-labels': customLabels
      }
    },
    customLabels
  };
};

export const copilotCliAdapter: SessionAdapter = {
  id: 'copilot-cli',
  label: 'Copilot CLI session',
  canHandle: isCopilotCliSession,
  parse: parseCopilotCliSession
};
