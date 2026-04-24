import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseClaudeCodeSession,
  isClaudeCodeSessionJSONL
} from '../../src/adapters/session/claude-code';

const loadFixture = (name: string): unknown[] => {
  const raw = readFileSync(
    resolve(__dirname, '..', 'fixtures', 'claude-code', name),
    'utf8'
  );
  const events: unknown[] = [];
  for (const line of raw.split('\n').filter(l => l.trim() !== '')) {
    try {
      events.push(JSON.parse(line));
    } catch (_e) {
      // skip malformed
    }
  }
  return events;
};

describe('isClaudeCodeSessionJSONL', () => {
  it('accepts the minimal fixture', () => {
    expect(isClaudeCodeSessionJSONL(loadFixture('minimal-session.jsonl'))).toBe(true);
  });
  it('rejects empty', () => {
    expect(isClaudeCodeSessionJSONL(loadFixture('edge-empty.jsonl'))).toBe(false);
  });
});

describe('parseClaudeCodeSession', () => {
  it('returns null for empty input', () => {
    expect(parseClaudeCodeSession(loadFixture('edge-empty.jsonl'))).toBeNull();
  });

  it('parses the minimal fixture into a Conversation', () => {
    const result = parseClaudeCodeSession(loadFixture('minimal-session.jsonl'));
    expect(result).not.toBeNull();
    expect(result!.conversation.messages.map(m => m.role)).toEqual([
      'system',     // summary
      'system',     // session header
      'user',       // "Hi Claude"
      'assistant'   // "Hello! How can I help?"
    ]);
  });

  it('maps thinking blocks to the analysis channel', () => {
    const result = parseClaudeCodeSession(loadFixture('thinking-session.jsonl'));
    expect(result).not.toBeNull();
    const thinking = result!.conversation.messages.find(m => m.channel === 'analysis');
    expect(thinking).toBeTruthy();
    expect(thinking!.role).toBe('assistant');
  });

  it('renders Bash tool_use as a bash code block with channel=call', () => {
    const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
    expect(result).not.toBeNull();
    const bash = result!.conversation.messages.find(
      m => m.recipient === 'Bash' && m.channel === 'call'
    );
    expect(bash).toBeTruthy();
    expect(bash!.role).toBe('tool');
    const c = bash!.content as Array<Record<string, unknown>>;
    expect(c[0].content_type).toBe('code');
    expect(c[0].language).toBe('bash');
    expect(c[0].text).toBe('ls');
  });

  it('renders Edit tool_use as a unified diff', () => {
    const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
    const edit = result!.conversation.messages.find(
      m => m.recipient === 'Edit' && m.channel === 'call'
    );
    expect(edit).toBeTruthy();
    const c = edit!.content as Array<Record<string, unknown>>;
    expect(c[0].language).toBe('diff');
    expect(String(c[0].text)).toContain('--- a/');
    expect(String(c[0].text)).toContain('+Hello World');
    expect(String(c[0].text)).toContain('-Hello');
  });

  it('renders Write tool_use as code with inferred language', () => {
    const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
    const write = result!.conversation.messages.find(
      m => m.recipient === 'Write' && m.channel === 'call'
    );
    expect(write).toBeTruthy();
    const c = write!.content as Array<Record<string, unknown>>;
    expect(c[0].language).toBe('markdown');
    expect(c[0].text).toBe('# Notes\n\nhello');
  });

  it('falls back to JSON for unknown tools (Grep)', () => {
    const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
    const grep = result!.conversation.messages.find(
      m => m.recipient === 'Grep' && m.channel === 'call'
    );
    expect(grep).toBeTruthy();
    const c = grep!.content as Array<Record<string, unknown>>;
    expect(c[0].language).toBe('json');
  });

  it('renders tool_result blocks as Role.Tool on channel=output', () => {
    const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
    const outputs = result!.conversation.messages.filter(m => m.channel === 'output');
    expect(outputs.length).toBeGreaterThanOrEqual(4);
    // First output corresponds to the Bash call — recipient should be resolved
    expect(outputs[0].recipient).toBe('Bash');
    expect(outputs[0].role).toBe('tool');
  });

  it('sums usage across assistant entries into a Tokens label', () => {
    const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
    const tokensLabel = result!.customLabels.find(l => l[0] === 'Tokens');
    expect(tokensLabel).toBeTruthy();
    // fixture has one assistant entry with usage (12 + 4 = 16)
    expect(Number(tokensLabel![1])).toBe(16);
  });

  it('skips malformed lines and parses what it can', () => {
    const result = parseClaudeCodeSession(loadFixture('edge-malformed.jsonl'));
    expect(result).not.toBeNull();
    expect(result!.conversation.messages.length).toBeGreaterThan(0);
  });
});
