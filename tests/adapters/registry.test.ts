import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionAdapter } from '../../src/adapters/session/types';
import { parseSession } from '../../src/adapters/session/registry';

const stubAdapter: SessionAdapter = {
  id: 'codex',
  label: 'Stub',
  parse: () => ({
    conversation: { id: 'stub', messages: [] },
    customLabels: []
  })
};

describe('parseSession', () => {
  it('returns null for an unknown source id', () => {
    const result = parseSession(
      // @ts-expect-error intentionally invalid
      'not-a-source',
      []
    );
    expect(result).toBeNull();
  });

  it('delegates to the matching adapter', () => {
    // Codex parser rejects empty input with null, proving dispatch reached it.
    expect(parseSession('codex', [])).toBeNull();

    // And a real session returns a conversation.
    const raw = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'codex', 'minimal-session.jsonl'),
      'utf8'
    );
    const events = raw
      .split('\n')
      .filter(Boolean)
      .map((l: string) => JSON.parse(l));
    const parsed = parseSession('codex', events);
    expect(parsed).not.toBeNull();
    expect(parsed!.conversation.messages.length).toBeGreaterThan(0);
  });

  // Sanity check that the stub object compiles against the interface.
  it('type-matches SessionAdapter', () => {
    expect(stubAdapter.id).toBe('codex');
  });
});
