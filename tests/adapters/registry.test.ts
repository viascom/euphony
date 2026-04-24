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

  it.todo('delegates to the matching adapter (enabled in Task 5 once codex is registered)');

  // Sanity check that the stub object compiles against the interface.
  it('type-matches SessionAdapter', () => {
    expect(stubAdapter.id).toBe('codex');
  });
});
