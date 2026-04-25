import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseCopilotCliSession,
  isCopilotCliSession
} from '../../src/adapters/session/copilot-cli';

const loadFixture = (name: string): unknown[] => {
  const raw = readFileSync(
    resolve(__dirname, '..', 'fixtures', 'copilot-cli', name),
    'utf8'
  );
  const out: unknown[] = [];
  for (const line of raw.split('\n').filter(l => l.trim() !== '')) {
    try { out.push(JSON.parse(line)); } catch { /* skip */ }
  }
  return out;
};

describe('isCopilotCliSession', () => {
  it('accepts the sample fixture', () => {
    expect(isCopilotCliSession(loadFixture('sample-session.jsonl'))).toBe(true);
  });
  it('accepts the edge-empty fixture (single session.start)', () => {
    expect(isCopilotCliSession(loadFixture('edge-empty.jsonl'))).toBe(true);
  });
  it('rejects a Claude Code session', () => {
    const cc = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'claude-code', 'minimal-session.jsonl'),
      'utf8'
    );
    const events = cc.split('\n').filter(Boolean).map(l => JSON.parse(l));
    expect(isCopilotCliSession(events)).toBe(false);
  });
  it('rejects a Gemini CLI session', () => {
    const g = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'gemini-cli', 'sample-session.json'),
      'utf8'
    );
    expect(isCopilotCliSession([JSON.parse(g)])).toBe(false);
  });
});

describe('parseCopilotCliSession', () => {
  it('returns null for empty normalized input', () => {
    expect(parseCopilotCliSession([])).toBeNull();
  });

  it('produces a header-only conversation from edge-empty', () => {
    const result = parseCopilotCliSession(loadFixture('edge-empty.jsonl'));
    expect(result).not.toBeNull();
    const roles = result!.conversation.messages.map(m => m.role);
    expect(roles).toEqual(['system']);
  });

  it('parses the sample fixture with user + assistant + tool-call round trips', () => {
    const result = parseCopilotCliSession(loadFixture('sample-session.jsonl'));
    expect(result).not.toBeNull();
    const roles = result!.conversation.messages.map(m => m.role);
    expect(roles[0]).toBe('system');
    expect(roles).toContain('user');
    expect(roles).toContain('assistant');
    // tool role shows up for both calls and outputs
    expect(roles.filter(r => r === 'tool').length).toBeGreaterThan(0);
  });

  it('pairs each tool call message with one output message by toolCallId', () => {
    const result = parseCopilotCliSession(loadFixture('sample-session.jsonl'));
    const calls = result!.conversation.messages.filter(m => m.channel === 'call');
    const outputs = result!.conversation.messages.filter(m => m.channel === 'output');
    expect(calls.length).toBeGreaterThan(0);
    expect(outputs.length).toBe(calls.length);

    const callIds = new Set(
      calls.map(c => c.metadata?.copilot_cli_tool_call_id).filter(Boolean)
    );
    const outputIds = new Set(
      outputs.map(o => o.metadata?.copilot_cli_tool_call_id).filter(Boolean)
    );
    expect(callIds.size).toBe(calls.length); // every call has a unique toolCallId
    expect(outputIds).toEqual(callIds);       // outputs cover the same set
  });

  it('records dropped known/unknown counts on the conversation metadata', () => {
    const result = parseCopilotCliSession(loadFixture('sample-session.jsonl'));
    expect(result!.conversation.metadata?.copilot_cli_dropped_known).toBeGreaterThan(0);
    expect(result!.conversation.metadata?.copilot_cli_dropped_unknown).toBe(0);
  });

  it('flags failed tool results with copilot_cli_error metadata', () => {
    const events = [
      {
        type: 'session.start',
        data: {
          sessionId: 'err-test',
          producer: 'copilot-agent',
          copilotVersion: '1.0.0',
          context: { cwd: '/w', branch: 'main' }
        },
        id: 'e1',
        timestamp: '2026-04-25T00:00:00.000Z'
      },
      {
        type: 'assistant.message',
        data: {
          content: 'calling',
          toolRequests: [
            { toolCallId: 'tc1', name: 'glob', arguments: { pattern: '*' } }
          ]
        },
        id: 'e2',
        timestamp: '2026-04-25T00:00:01.000Z'
      },
      {
        type: 'tool.execution_complete',
        data: { toolCallId: 'tc1', success: false, result: 'boom' },
        id: 'e3',
        timestamp: '2026-04-25T00:00:02.000Z'
      }
    ];
    const result = parseCopilotCliSession(events);
    const output = result!.conversation.messages.find(
      m => m.channel === 'output' && m.metadata?.copilot_cli_tool_call_id === 'tc1'
    );
    expect(output).toBeTruthy();
    expect(output!.metadata?.copilot_cli_error).toBe(true);
  });

  it('produces customLabels with Session, Model, CLI, Events', () => {
    const result = parseCopilotCliSession(loadFixture('sample-session.jsonl'));
    const names = result!.customLabels.map(l => l[0]);
    expect(names).toContain('Session');
    expect(names).toContain('Model');
    expect(names).toContain('CLI');
    expect(names).toContain('Events');
    for (const label of result!.customLabels) {
      expect(label[1]).toBeTruthy();
    }
  });

  it('skips malformed lines in edge-malformed and keeps valid ones', () => {
    const result = parseCopilotCliSession(loadFixture('edge-malformed.jsonl'));
    // Two valid events (session.start + user.message); expect a header + a user message.
    expect(result).not.toBeNull();
    const roles = result!.conversation.messages.map(m => m.role);
    expect(roles).toEqual(['system', 'user']);
  });
});
