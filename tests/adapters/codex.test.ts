import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCodexSession } from '../../src/adapters/session/codex';

const loadFixture = (name: string): unknown[] => {
  const raw = readFileSync(
    resolve(__dirname, '..', 'fixtures', 'codex', name),
    'utf8'
  );
  const lines = raw.split('\n').filter(l => l.trim() !== '');
  const events: unknown[] = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line));
    } catch (_e) {
      // skip malformed lines, mirroring production parse behavior
    }
  }
  return events;
};

const summarize = (result: ReturnType<typeof parseCodexSession>) => {
  if (!result) return null;
  return {
    id: result.conversation.id,
    labels: result.customLabels.map(l => [l[0], l[1]]),
    messages: result.conversation.messages.map(m => ({
      role: m.role,
      channel: m.channel ?? null,
      recipient: m.recipient ?? null,
      name: m.name ?? null,
      preview:
        typeof m.content === 'string'
          ? m.content.slice(0, 60)
          : 'text' in m.content[0]
            ? String(m.content[0].text ?? '').slice(0, 60)
            : 'instructions' in m.content[0]
              ? String(m.content[0].instructions ?? '').slice(0, 60)
              : JSON.stringify(m.content[0]).slice(0, 60)
    }))
  };
};

describe('parseCodexSession — baseline snapshots', () => {
  it('parses the minimal fixture', () => {
    const result = parseCodexSession(loadFixture('minimal-session.jsonl'));
    expect(summarize(result)).toMatchSnapshot();
  });

  it('parses the rich fixture', () => {
    const result = parseCodexSession(loadFixture('rich-session.jsonl'));
    expect(summarize(result)).toMatchSnapshot();
  });

  it('returns null for an empty fixture', () => {
    const result = parseCodexSession(loadFixture('edge-empty.jsonl'));
    expect(result).toBeNull();
  });

  it('skips malformed lines and parses what it can', () => {
    const result = parseCodexSession(loadFixture('edge-malformed.jsonl'));
    expect(result).not.toBeNull();
    expect(result!.conversation.messages.length).toBeGreaterThan(0);
  });
});
