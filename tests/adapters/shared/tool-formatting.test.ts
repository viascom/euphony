import { describe, expect, it } from 'vitest';
import {
  buildUnifiedDiff,
  inferLanguageFromPath,
  formatToolCall
} from '../../../src/adapters/session/shared/tool-formatting';

describe('buildUnifiedDiff', () => {
  it('renders a minimal unified diff', () => {
    const out = buildUnifiedDiff('src/app.ts', 'old\n', 'new\n');
    expect(out).toContain('--- a/src/app.ts');
    expect(out).toContain('+++ b/src/app.ts');
    expect(out).toMatch(/-old/);
    expect(out).toMatch(/\+new/);
  });

  it('falls back to "file" when path is empty', () => {
    const out = buildUnifiedDiff('', 'a', 'b');
    expect(out).toContain('--- a/file');
  });
});

describe('inferLanguageFromPath', () => {
  it.each([
    ['foo.ts', 'typescript'],
    ['x.tsx', 'typescript'],
    ['y.py', 'python'],
    ['z.md', 'markdown'],
    ['no-extension', 'text'],
    ['weird.xyz', 'text']
  ])('maps %s → %s', (path, lang) => {
    expect(inferLanguageFromPath(path)).toBe(lang);
  });
});

describe('formatToolCall', () => {
  it('matches bash tool names to a bash code block from args.command', () => {
    const r = formatToolCall('run_shell_command', { command: 'ls -la' });
    expect(r).toEqual({ language: 'bash', text: 'ls -la' });
  });

  it('matches Bash (capitalized) as well', () => {
    expect(formatToolCall('Bash', { command: 'pwd' })).toEqual({
      language: 'bash',
      text: 'pwd'
    });
  });

  it('falls back to JSON when bash-like tool lacks a command string', () => {
    const r = formatToolCall('bash', { other: 1 });
    expect(r.language).toBe('json');
    expect(JSON.parse(r.text)).toEqual({ other: 1 });
  });

  it('renders edit/replace tools as a unified diff', () => {
    const r = formatToolCall('replace', {
      file_path: 'a.ts',
      old_string: 'x',
      new_string: 'y'
    });
    expect(r.language).toBe('diff');
    expect(r.text).toContain('--- a/a.ts');
    expect(r.text).toContain('-x');
    expect(r.text).toContain('+y');
  });

  it('renders write/write_file tools with inferred language', () => {
    const r = formatToolCall('write_file', {
      file_path: 'x.py',
      content: 'print(1)\n'
    });
    expect(r).toEqual({ language: 'python', text: 'print(1)\n' });
  });

  it('JSON-fallbacks unknown tools', () => {
    const r = formatToolCall('mystery_tool', { a: 1, b: [2] });
    expect(r.language).toBe('json');
    expect(JSON.parse(r.text)).toEqual({ a: 1, b: [2] });
  });
});
