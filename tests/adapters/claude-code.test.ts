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
});
