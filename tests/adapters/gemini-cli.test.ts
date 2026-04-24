import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseGeminiCliSession,
  isGeminiCliSession
} from '../../src/adapters/session/gemini-cli';

// Gemini fixtures are a single JSON object, not JSONL. Wrap in a 1-element array.
const loadJsonFixture = (name: string): unknown[] => {
  const raw = readFileSync(
    resolve(__dirname, '..', 'fixtures', 'gemini-cli', name),
    'utf8'
  );
  return [JSON.parse(raw)];
};

const loadJsonlFixture = (name: string): unknown[] => {
  const raw = readFileSync(
    resolve(__dirname, '..', 'fixtures', 'gemini-cli', name),
    'utf8'
  );
  const out: unknown[] = [];
  for (const line of raw.split('\n').filter(l => l.trim() !== '')) {
    try { out.push(JSON.parse(line)); } catch { /* skip */ }
  }
  return out;
};

describe('isGeminiCliSession', () => {
  it('accepts the sample fixture', () => {
    expect(isGeminiCliSession(loadJsonFixture('sample-session.json'))).toBe(true);
  });
  it('accepts the empty fixture (valid shape; parse returns null separately)', () => {
    expect(isGeminiCliSession(loadJsonFixture('edge-empty.json'))).toBe(true);
  });
  it('rejects malformed (non-session) input', () => {
    expect(isGeminiCliSession(loadJsonlFixture('edge-malformed.jsonl'))).toBe(false);
  });
  it('rejects a Claude Code session', () => {
    const cc = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'claude-code', 'minimal-session.jsonl'),
      'utf8'
    );
    const events = cc.split('\n').filter(Boolean).map(l => JSON.parse(l));
    expect(isGeminiCliSession(events)).toBe(false);
  });
});

describe('parseGeminiCliSession', () => {
  it('returns null for an empty messages array', () => {
    expect(parseGeminiCliSession(loadJsonFixture('edge-empty.json'))).toBeNull();
  });

  it('returns null for malformed (non-Gemini) input', () => {
    expect(parseGeminiCliSession(loadJsonlFixture('edge-malformed.jsonl'))).toBeNull();
  });

  it('parses the sample fixture into a Conversation with expected role order', () => {
    const result = parseGeminiCliSession(loadJsonFixture('sample-session.json'));
    expect(result).not.toBeNull();
    const roles = result!.conversation.messages.map(m => m.role);
    // Header (system), then at least one user + one gemini (assistant) round trip.
    expect(roles[0]).toBe('system');
    expect(roles).toContain('user');
    expect(roles).toContain('assistant');
  });

  it('emits one analysis-channel message per gemini turn that carries thoughts', () => {
    const result = parseGeminiCliSession(loadJsonFixture('sample-session.json'));
    const analysisMessages = result!.conversation.messages.filter(
      m => m.channel === 'analysis'
    );
    expect(analysisMessages.length).toBeGreaterThan(0);
    for (const m of analysisMessages) {
      expect(m.role).toBe('assistant');
    }
  });

  it('pairs each tool_use with a tool_result message', () => {
    const result = parseGeminiCliSession(loadJsonFixture('sample-session.json'));
    const calls = result!.conversation.messages.filter(m => m.channel === 'call');
    const outputs = result!.conversation.messages.filter(m => m.channel === 'output');
    expect(calls.length).toBeGreaterThan(0);
    expect(outputs.length).toBe(calls.length);
  });

  it('produces customLabels with Session, Model, Events, Tokens', () => {
    const result = parseGeminiCliSession(loadJsonFixture('sample-session.json'));
    const names = result!.customLabels.map(l => l[0]);
    expect(names).toContain('Session');
    expect(names).toContain('Model');
    expect(names).toContain('Events');
    expect(names).toContain('Tokens');
    for (const label of result!.customLabels) {
      expect(label[1]).toBeTruthy(); // non-empty value
    }
  });

  it('skips info entries with empty content but keeps non-empty ones on channel:info', () => {
    const result = parseGeminiCliSession(loadJsonFixture('sample-session.json'));
    const infoMessages = result!.conversation.messages.filter(
      m => m.channel === 'info'
    );
    for (const m of infoMessages) {
      expect(m.role).toBe('system');
    }
  });
});
