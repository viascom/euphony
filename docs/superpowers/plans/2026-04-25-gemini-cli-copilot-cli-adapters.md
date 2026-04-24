# Gemini CLI & Copilot CLI Adapters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship two new session adapters — `gemini-cli` and `copilot-cli` — at Claude Code parity, in a single PR.

**Architecture:** Two new adapter files under `src/adapters/session/`, sharing a small per-tool formatting module extracted from the existing Claude Code adapter. Two new menu entries dispatch to them via the already-wired `sessionSourceId` state. Fixtures and inline-snapshot tests mirror the Claude Code test pattern. No framework contract change.

**Tech Stack:** TypeScript, Vite, Vitest, Lit (web components). All test commands run via `pnpm run test` (vitest). Target browser support is whatever the repo currently supports — nothing new.

**Spec:** `docs/superpowers/specs/2026-04-25-gemini-cli-copilot-cli-adapters-design.md`.

**Deviation from spec.** The spec described flipping "coming soon" `disabled` flags on pre-existing menu entries. Reality check against `src/components/app/app.ts:1866-1897` shows no such entries exist; the earlier rollback left the menu at Codex + Claude Code only. Task 8 therefore *adds* two new menu items rather than flipping a flag. No other spec deviation.

---

## File Structure

```
src/adapters/session/
  shared/
    tool-formatting.ts          NEW — exports buildUnifiedDiff, inferLanguageFromPath, formatToolCall
  claude-code.ts                MODIFIED — imports from shared/, removes the two local helpers
  gemini-cli.ts                 NEW — isGeminiCliSession, parseGeminiCliSession, geminiCliAdapter
  copilot-cli.ts                NEW — isCopilotCliSession, parseCopilotCliSession, copilotCliAdapter
  registry.ts                   MODIFIED — adds the two new adapters to the list
  index.ts                      MODIFIED — two new re-exports

src/components/app/
  app.ts                        MODIFIED — two new menu items + two new case handlers

tests/fixtures/
  gemini-cli/
    sample-session.json         NEW — redacted real session
    edge-empty.json             NEW
    edge-malformed.jsonl        NEW
  copilot-cli/
    sample-session.jsonl        NEW — redacted real events.jsonl
    edge-empty.jsonl            NEW
    edge-malformed.jsonl        NEW

tests/adapters/
  shared/
    tool-formatting.test.ts     NEW — unit tests for the extracted helpers
  claude-code.test.ts           UNCHANGED — snapshots must stay green after Task 1
  gemini-cli.test.ts            NEW
  copilot-cli.test.ts           NEW
  registry.test.ts              MODIFIED — two dispatch assertions + no-cross-match assertions

README.md                       MODIFIED — move the two rows from "planned" to "supported"
docs/sessions/sources.md        MODIFIED (if file exists) — add two short sections
```

**Boundaries:**
- `shared/tool-formatting.ts` owns per-tool code-block rendering. Pure functions, no I/O, no Harmony types.
- Each `<source>.ts` adapter owns: detection, ingest-shape normalization, entry → `Message[]` mapping, metadata, custom labels.
- `registry.ts` owns only the dispatcher. No behavior beyond "find adapter by id, call parse."
- Menu wiring is confined to `app.ts`.

---

## Task 1 — Extract shared per-tool helpers

**Why first:** Both new adapters need these; extracting them before writing adapter code avoids duplication.

**Files:**
- Create: `src/adapters/session/shared/tool-formatting.ts`
- Modify: `src/adapters/session/claude-code.ts` (remove local helpers, import from shared)
- Create: `tests/adapters/shared/tool-formatting.test.ts`

- [ ] **Step 1.1 — Write failing tests for the shared module**

Create `tests/adapters/shared/tool-formatting.test.ts`:

```ts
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
```

- [ ] **Step 1.2 — Run the tests; confirm they fail with "module not found"**

Run: `pnpm run test tests/adapters/shared/tool-formatting.test.ts`
Expected: failure because `src/adapters/session/shared/tool-formatting.ts` doesn't exist yet.

- [ ] **Step 1.3 — Create `src/adapters/session/shared/tool-formatting.ts`**

```ts
export const buildUnifiedDiff = (
  filePath: string,
  oldText: string,
  newText: string
): string => {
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

export const inferLanguageFromPath = (path: string): string => {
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

export interface FormattedToolCall {
  language: string;
  text: string;
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

const BASH_NAMES = new Set([
  'bash',
  'Bash',
  'run_shell_command',
  'execute_bash'
]);
const EDIT_NAMES = new Set([
  'edit',
  'Edit',
  'replace',
  'str_replace'
]);
const WRITE_NAMES = new Set([
  'write',
  'Write',
  'write_file',
  'create_file'
]);

export const formatToolCall = (
  toolName: string,
  args: Record<string, unknown>
): FormattedToolCall => {
  if (BASH_NAMES.has(toolName)) {
    const cmd = args.command;
    if (typeof cmd === 'string') return { language: 'bash', text: cmd };
    return { language: 'json', text: JSON.stringify(args, null, 2) };
  }
  if (EDIT_NAMES.has(toolName)) {
    return {
      language: 'diff',
      text: buildUnifiedDiff(
        asString(args.file_path),
        asString(args.old_string),
        asString(args.new_string)
      )
    };
  }
  if (WRITE_NAMES.has(toolName)) {
    return {
      language: inferLanguageFromPath(asString(args.file_path)),
      text: asString(args.content)
    };
  }
  return { language: 'json', text: JSON.stringify(args, null, 2) };
};
```

- [ ] **Step 1.4 — Run the new tests; confirm they pass**

Run: `pnpm run test tests/adapters/shared/tool-formatting.test.ts`
Expected: all pass.

- [ ] **Step 1.5 — Migrate `claude-code.ts` to import the shared helpers**

Open `src/adapters/session/claude-code.ts`. Replace the two local helper definitions (`buildUnifiedDiff` at line 40-51 and `inferLanguageFromPath` at line 55-66) with:

```ts
import {
  buildUnifiedDiff,
  inferLanguageFromPath
} from './shared/tool-formatting';
```

(Add the import near the existing imports at the top; delete the two `const` declarations.)

Leave the file-local `asString` helper in place — the remaining Edit/Write tool-rendering code in `claude-code.ts` still calls it. Only the two helpers listed above move.

- [ ] **Step 1.6 — Run the full test suite; confirm Claude Code snapshots still match**

Run: `pnpm run test`
Expected: all tests pass, including all `claude-code.test.ts` cases unchanged. If a Claude Code snapshot fails, the relocation altered behavior — revert and debug.

- [ ] **Step 1.7 — Commit**

```bash
git add src/adapters/session/shared/tool-formatting.ts \
        src/adapters/session/claude-code.ts \
        tests/adapters/shared/tool-formatting.test.ts
git commit -m "refactor(adapters): extract shared tool-call formatter

Moves buildUnifiedDiff + inferLanguageFromPath out of claude-code.ts
and adds formatToolCall() used by the upcoming Gemini/Copilot adapters.
No behavior change for Claude Code; existing snapshots unchanged."
```

---

## Task 2 — Gemini CLI fixtures

**Files:**
- Create: `tests/fixtures/gemini-cli/sample-session.json`
- Create: `tests/fixtures/gemini-cli/edge-empty.json`
- Create: `tests/fixtures/gemini-cli/edge-malformed.jsonl`

- [ ] **Step 2.1 — Copy the raw session from `~/.gemini/tmp/aew-test/chats/session-*.json` into the fixture path**

Run the exact command (there is one session file there):

```bash
cp ~/.gemini/tmp/aew-test/chats/session-2026-04-24T09-33-e7ae4b12.json \
   tests/fixtures/gemini-cli/sample-session.json
```

- [ ] **Step 2.2 — Redact the fixture in-place**

Open `tests/fixtures/gemini-cli/sample-session.json` and apply these replacements. After each pass, re-read the file to confirm nothing was missed.

1. **Paths.** Replace every occurrence of `/Users/itsmefox/Projects/aew-test` with `/workspace/sample-codebase`. Also replace bare `sample-codebase` inside tool `args.dir_path`, `args.file_path`, tool `description`, and any tool `output` substrings (they already use `sample-codebase` — no change needed for those). Check for any other absolute path that contains a username; redact the `itsmefox` segment to `user`.
2. **Git/project metadata.** If `projectHash`, `branch`, `headCommit`, or any installation/user id fields are present, keep `projectHash` as-is (hash is non-identifying) and replace any `branch` that isn't `main` with `main`. Truncate any `headCommit` to a stable 7-char dummy like `abc1234`.
3. **File content in tool outputs.** Look at each `toolCalls[i].result[0].functionResponse.response.output` and `resultDisplay`. If the output echoes real file bodies from the `aew-test` workshop codebase (e.g. `package.json`, source files), keep them — the workshop codebase is public sample data. If you find anything that looks project-private (personal notes, tokens, email addresses), replace with `[redacted]`.
4. **Usernames in thoughts/content.** Search for `itsmefox`, any real name, and any personal-looking identifier in `content` / `thoughts[].description`. Replace with `user`.
5. **`installationId`, session identifiers, and UUIDs.** Keep UUIDs as-is (random, non-identifying). If `installationId` exists at the top level, replace with a dummy like `00000000-0000-0000-0000-000000000000`.

Run a final grep to confirm no leaks remain:

```bash
grep -En "itsmefox|/Users/|Projects/aew" tests/fixtures/gemini-cli/sample-session.json
```

Expected: no matches. If there are matches, redact them.

- [ ] **Step 2.3 — Create `tests/fixtures/gemini-cli/edge-empty.json`**

```json
{
  "sessionId": "empty-00000000",
  "projectHash": "00",
  "startTime": "2026-04-25T00:00:00.000Z",
  "messages": []
}
```

- [ ] **Step 2.4 — Create `tests/fixtures/gemini-cli/edge-malformed.jsonl`**

This file is intentionally NOT a valid Gemini session — it's JSONL of unrelated shapes. The adapter's detector must reject it.

```
{"foo": "bar"}
not-json-at-all
{"sessionId": "x", "messages": [{"type": "unknown"}]}
```

- [ ] **Step 2.5 — Commit**

```bash
git add tests/fixtures/gemini-cli/
git commit -m "test(gemini-cli): add redacted session fixtures"
```

---

## Task 3 — Copilot CLI fixtures

**Files:**
- Create: `tests/fixtures/copilot-cli/sample-session.jsonl`
- Create: `tests/fixtures/copilot-cli/edge-empty.jsonl`
- Create: `tests/fixtures/copilot-cli/edge-malformed.jsonl`

- [ ] **Step 3.1 — Copy the real events.jsonl**

```bash
cp ~/.copilot/session-state/75bca1b6-d4dc-486b-87bc-35c47d170ad9/events.jsonl \
   tests/fixtures/copilot-cli/sample-session.jsonl
```

- [ ] **Step 3.2 — Redact the fixture**

Open `tests/fixtures/copilot-cli/sample-session.jsonl` and apply:

1. **Paths.** Replace `/Users/itsmefox/Projects/aew-test` with `/workspace/sample-codebase` everywhere. Replace any other `/Users/itsmefox/...` paths.
2. **Git metadata.** In `session.start.data.context`: leave `cwd` as `/workspace/sample-codebase/...`. If `branch` is something other than `main`, replace with `main`. Truncate `headCommit` to 7 chars, e.g. `abc1234`.
3. **Authentication info message.** Find `session.info` events where `data.message` contains "Signed in successfully as …"; replace the username with `user`.
4. **Tool output contents.** Same policy as Gemini — keep public workshop codebase content, redact anything project-private to `[redacted]`.
5. **User prompt text.** If the user prompt in any `user.message.data.content` or `hook.start.data.input.prompt` contains anything personal, leave it only if it's generic ("analyse the sample code base"); redact otherwise.
6. **`interactionId`, event `id` / `parentId`.** Keep as-is.

Final grep:

```bash
grep -En "itsmefox|Projects/aew|/Users/" tests/fixtures/copilot-cli/sample-session.jsonl
```

Expected: no matches.

- [ ] **Step 3.3 — Create `tests/fixtures/copilot-cli/edge-empty.jsonl`**

```
{"type":"session.start","data":{"sessionId":"empty-cop","version":1,"producer":"copilot-agent","copilotVersion":"1.0.0","startTime":"2026-04-25T00:00:00.000Z","context":{"cwd":"/workspace","gitRoot":"/workspace","branch":"main","headCommit":"abc1234"}},"id":"e1","timestamp":"2026-04-25T00:00:00.000Z"}
```

(One line. No `user.message`, no `assistant.message`. Parser should treat this as valid detection but produce only a header.)

- [ ] **Step 3.4 — Create `tests/fixtures/copilot-cli/edge-malformed.jsonl`**

```
not-json
{"random": "object"}
{"type":"session.start","data":{"sessionId":"m","version":1,"producer":"copilot-agent","copilotVersion":"1.0.0","startTime":"2026-04-25T00:00:00.000Z","context":{"cwd":"/w","gitRoot":"/w","branch":"main","headCommit":"abc1234"}},"id":"e1","timestamp":"2026-04-25T00:00:00.000Z"}
{"broken
{"type":"user.message","data":{"content":"hi"},"id":"e2","timestamp":"2026-04-25T00:00:01.000Z"}
```

(Mix: garbage, unrelated-shape object, valid session.start, truncated JSON, valid user.message. Parser should normalize and emit only the two valid entries.)

- [ ] **Step 3.5 — Commit**

```bash
git add tests/fixtures/copilot-cli/
git commit -m "test(copilot-cli): add redacted session fixtures"
```

---

## Task 4 — Gemini CLI adapter

**Files:**
- Create: `src/adapters/session/gemini-cli.ts`
- Create: `tests/adapters/gemini-cli.test.ts`

- [ ] **Step 4.1 — Write the failing test file**

Create `tests/adapters/gemini-cli.test.ts`:

```ts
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
```

- [ ] **Step 4.2 — Run the tests; confirm they fail with "module not found"**

Run: `pnpm run test tests/adapters/gemini-cli.test.ts`
Expected: failure because `src/adapters/session/gemini-cli.ts` doesn't exist.

- [ ] **Step 4.3 — Create `src/adapters/session/gemini-cli.ts`**

```ts
import { config } from '../../config/config';
import type { Message } from '../../types/harmony-types';
import { Role } from '../../types/harmony-types';
import { formatToolCall } from './shared/tool-formatting';
import type { SessionAdapter, SessionParseResult } from './types';

interface GeminiSession {
  sessionId?: string;
  projectHash?: string;
  startTime?: string;
  lastUpdated?: string;
  messages?: unknown[];
}

interface GeminiEntry {
  id?: string;
  type?: string;
  timestamp?: string;
  content?: unknown;
  thoughts?: Array<{ subject?: string; description?: string; timestamp?: string }>;
  tokens?: {
    input?: number;
    output?: number;
    cached?: number;
    thoughts?: number;
    tool?: number;
    total?: number;
  };
  model?: string;
  toolCalls?: Array<{
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
    result?: unknown;
    status?: string;
    resultDisplay?: unknown;
    description?: string;
    displayName?: string;
  }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const unwrapSession = (raw: unknown[]): GeminiSession | null => {
  if (raw.length !== 1) return null;
  const obj = raw[0];
  if (!isRecord(obj)) return null;
  return obj as GeminiSession;
};

const KNOWN_TYPES = new Set(['info', 'user', 'gemini']);

export const isGeminiCliSession = (raw: unknown[]): boolean => {
  const session = unwrapSession(raw);
  if (!session) return false;
  if (typeof session.sessionId !== 'string') return false;
  if (!Array.isArray(session.messages)) return false;
  if (session.messages.length === 0) return true; // empty but valid shape
  let typed = 0;
  let objectCount = 0;
  for (const m of session.messages) {
    if (!isRecord(m)) continue;
    objectCount += 1;
    if (typeof m.type === 'string' && KNOWN_TYPES.has(m.type)) typed += 1;
  }
  if (objectCount === 0) return false;
  return typed / objectCount >= 0.6;
};

const extractUserText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (isRecord(block) && typeof block.text === 'string') parts.push(block.text);
    }
    return parts.join('');
  }
  return '';
};

const renderThoughts = (thoughts: GeminiEntry['thoughts']): string => {
  if (!thoughts || thoughts.length === 0) return '';
  return thoughts
    .map(t => {
      const subject = t.subject?.trim() ?? '';
      const desc = t.description?.trim() ?? '';
      return subject.length > 0 ? `**${subject}**\n${desc}` : desc;
    })
    .filter(s => s.length > 0)
    .join('\n\n');
};

const extractToolOutput = (tc: NonNullable<GeminiEntry['toolCalls']>[number]): string => {
  const result = tc.result;
  if (Array.isArray(result) && result.length > 0) {
    const first = result[0];
    if (
      isRecord(first) &&
      isRecord(first.functionResponse) &&
      isRecord((first.functionResponse as Record<string, unknown>).response)
    ) {
      const response = (first.functionResponse as Record<string, unknown>).response as Record<string, unknown>;
      if (typeof response.output === 'string') return response.output;
    }
  }
  if (typeof tc.resultDisplay === 'string') return tc.resultDisplay;
  if (isRecord(tc.resultDisplay) && typeof tc.resultDisplay.summary === 'string') {
    return tc.resultDisplay.summary;
  }
  if (result !== undefined) {
    try { return JSON.stringify(result, null, 2); } catch { /* fall through */ }
  }
  return '[empty output]';
};

export const parseGeminiCliSession = (
  raw: unknown[]
): SessionParseResult | null => {
  const session = unwrapSession(raw);
  if (!session) return null;
  if (!isGeminiCliSession(raw)) return null;
  const entries = (session.messages ?? []) as GeminiEntry[];
  if (entries.length === 0) return null;

  const sessionId = session.sessionId ?? `gemini-cli-${Date.now()}`;
  const messages: Message[] = [];
  let totalTokens = 0;

  // Find the first gemini entry that carries a model for the header.
  const firstModel = entries.find(
    e => isRecord(e) && e.type === 'gemini' && typeof e.model === 'string'
  )?.model;

  // Header
  const headerLines: string[] = ['gemini-cli session'];
  headerLines.push(`id: ${sessionId}`);
  if (session.projectHash) headerLines.push(`project: ${session.projectHash}`);
  if (session.startTime) headerLines.push(`started: ${session.startTime}`);
  if (firstModel) headerLines.push(`model: ${firstModel}`);
  messages.push({
    id: `${sessionId}-header`,
    role: Role.System,
    name: 'gemini-cli',
    content: [{ text: headerLines.join('\n') }],
    metadata: {
      gemini_cli_entry_type: 'session_header',
      gemini_cli_session: {
        sessionId: session.sessionId,
        projectHash: session.projectHash,
        startTime: session.startTime,
        lastUpdated: session.lastUpdated
      }
    }
  });

  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry.type !== 'string') continue;
    const entryId = typeof entry.id === 'string' ? entry.id : `${messages.length}`;

    if (entry.type === 'info') {
      const text = typeof entry.content === 'string' ? entry.content : '';
      if (text.trim().length === 0) continue;
      messages.push({
        id: `${sessionId}-${entryId}-info`,
        role: Role.System,
        name: 'gemini-cli',
        channel: 'info',
        content: [{ text }],
        metadata: {
          gemini_cli_entry_type: 'info',
          gemini_cli_entry_id: entry.id
        }
      });
      continue;
    }

    if (entry.type === 'user') {
      const text = extractUserText(entry.content).trim();
      if (text.length === 0) continue;
      messages.push({
        id: `${sessionId}-${entryId}`,
        role: Role.User,
        content: [{ text }],
        metadata: {
          gemini_cli_entry_type: 'user',
          gemini_cli_entry_id: entry.id
        }
      });
      continue;
    }

    if (entry.type === 'gemini') {
      // Thoughts → analysis
      const thoughtsText = renderThoughts(entry.thoughts);
      if (thoughtsText.length > 0) {
        messages.push({
          id: `${sessionId}-${entryId}-thinking`,
          role: Role.Assistant,
          channel: 'analysis',
          content: [{ text: thoughtsText }],
          metadata: {
            gemini_cli_entry_type: 'gemini',
            gemini_cli_block_type: 'thoughts',
            gemini_cli_entry_id: entry.id,
            gemini_cli_thoughts: entry.thoughts
          }
        });
      }

      // Text
      if (typeof entry.content === 'string' && entry.content.trim().length > 0) {
        messages.push({
          id: `${sessionId}-${entryId}-text`,
          role: Role.Assistant,
          content: [{ text: entry.content }],
          metadata: {
            gemini_cli_entry_type: 'gemini',
            gemini_cli_block_type: 'text',
            gemini_cli_entry_id: entry.id
          }
        });
      }

      // Tool calls
      if (Array.isArray(entry.toolCalls)) {
        for (const tc of entry.toolCalls) {
          const toolName = typeof tc.name === 'string' ? tc.name : 'tool';
          const tcId = typeof tc.id === 'string' ? tc.id : `${entryId}-tc`;
          const args = isRecord(tc.args) ? tc.args : {};
          const { language, text } = formatToolCall(toolName, args);

          messages.push({
            id: `${sessionId}-${tcId}-call`,
            role: Role.Tool,
            name: toolName,
            recipient: toolName,
            channel: 'call',
            content: [{ content_type: 'code', text, language }],
            metadata: {
              gemini_cli_entry_type: 'gemini',
              gemini_cli_block_type: 'tool_use',
              gemini_cli_entry_id: entry.id,
              gemini_cli_tool_call_id: tc.id
            }
          });

          const outputText = extractToolOutput(tc);
          messages.push({
            id: `${sessionId}-${tcId}-output`,
            role: Role.Tool,
            name: toolName,
            recipient: toolName,
            channel: 'output',
            content: [{ content_type: 'code', text: outputText, language: 'text' }],
            metadata: {
              gemini_cli_entry_type: 'gemini',
              gemini_cli_block_type: 'tool_result',
              gemini_cli_entry_id: entry.id,
              gemini_cli_tool_call_id: tc.id,
              gemini_cli_tool_status: tc.status
            }
          });
        }
      }

      if (entry.tokens && typeof entry.tokens.total === 'number') {
        totalTokens += entry.tokens.total;
      }
    }
  }

  const customLabels: string[][] = [
    ['Session', sessionId.slice(0, 8), sessionId, config.colors['blue-700']],
    ['Events', String(entries.length), 'Gemini message count', config.colors['green-700']]
  ];
  if (firstModel) {
    customLabels.push([
      'Model',
      firstModel,
      'First observed gemini model',
      config.colors['purple-700']
    ]);
  }
  if (totalTokens > 0) {
    customLabels.push([
      'Tokens',
      String(totalTokens),
      'Sum of tokens.total across gemini entries',
      config.colors['orange-700']
    ]);
  }

  return {
    conversation: {
      id: sessionId,
      messages,
      metadata: {
        gemini_cli_entry_counts: { events: entries.length },
        'euphony-custom-labels': customLabels
      }
    },
    customLabels
  };
};

export const geminiCliAdapter: SessionAdapter = {
  id: 'gemini-cli',
  label: 'Gemini CLI session',
  canHandle: isGeminiCliSession,
  parse: parseGeminiCliSession
};
```

- [ ] **Step 4.4 — Run the Gemini test file; confirm all cases pass**

Run: `pnpm run test tests/adapters/gemini-cli.test.ts`
Expected: all pass. The real sample carries `tokens.total` on each `gemini` entry, so the `Tokens` label must appear in `customLabels`.

- [ ] **Step 4.5 — Run the full test suite; confirm no regressions**

Run: `pnpm run test`
Expected: all pass (Claude Code snapshots, Codex, registry, shared, and new Gemini).

- [ ] **Step 4.6 — Commit**

```bash
git add src/adapters/session/gemini-cli.ts \
        tests/adapters/gemini-cli.test.ts
git commit -m "feat(gemini-cli): add session adapter

Parses ~/.gemini/tmp/*/chats/*.json session files. Flattens gemini
entries into text + thoughts (analysis channel) + per-tool-call/result
pairs. Reuses the shared tool formatter."
```

---

## Task 5 — Copilot CLI adapter

**Files:**
- Create: `src/adapters/session/copilot-cli.ts`
- Create: `tests/adapters/copilot-cli.test.ts`

- [ ] **Step 5.1 — Write the failing test file**

Create `tests/adapters/copilot-cli.test.ts`:

```ts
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
  });

  it('records dropped known/unknown counts on the conversation metadata', () => {
    const result = parseCopilotCliSession(loadFixture('sample-session.jsonl'));
    expect(result!.conversation.metadata?.copilot_cli_dropped_known).toBeGreaterThan(0);
    expect(result!.conversation.metadata?.copilot_cli_dropped_unknown).toBe(0);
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
```

- [ ] **Step 5.2 — Run the Copilot tests; confirm they fail with "module not found"**

Run: `pnpm run test tests/adapters/copilot-cli.test.ts`
Expected: failure.

- [ ] **Step 5.3 — Create `src/adapters/session/copilot-cli.ts`**

```ts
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
  if (typeof data.output === 'string') return data.output;
  if (typeof data.result === 'string') return data.result;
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
        data.status !== undefined && data.status !== 'success' ? true : Boolean(data.error);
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
```

- [ ] **Step 5.4 — Run Copilot tests; confirm all pass**

Run: `pnpm run test tests/adapters/copilot-cli.test.ts`
Expected: all pass. Note: the "dropped known > 0" assertion depends on the sample fixture containing at least one `hook.start`/`hook.end`/`turn_start`/`turn_end` event — the real `events.jsonl` had 15+2+7+7 of these, so the assertion is safe.

- [ ] **Step 5.5 — Run the full test suite**

Run: `pnpm run test`
Expected: all pass.

- [ ] **Step 5.6 — Commit**

```bash
git add src/adapters/session/copilot-cli.ts \
        tests/adapters/copilot-cli.test.ts
git commit -m "feat(copilot-cli): add session adapter

Parses ~/.copilot/session-state/*/events.jsonl event streams. Pairs
assistant.message tool requests with tool.execution_complete results by
toolCallId. Counts dropped lifecycle + unknown events in metadata."
```

---

## Task 6 — Register both adapters

**Files:**
- Modify: `src/adapters/session/registry.ts`
- Modify: `src/adapters/session/index.ts`
- Modify: `tests/adapters/registry.test.ts`

- [ ] **Step 6.1 — Extend the registry**

Open `src/adapters/session/registry.ts`. Current content:

```ts
import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';
import { codexAdapter } from './codex';
import { claudeCodeAdapter } from './claude-code';

export const adapters: SessionAdapter[] = [codexAdapter, claudeCodeAdapter];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
```

Replace with:

```ts
import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';
import { codexAdapter } from './codex';
import { claudeCodeAdapter } from './claude-code';
import { geminiCliAdapter } from './gemini-cli';
import { copilotCliAdapter } from './copilot-cli';

export const adapters: SessionAdapter[] = [
  codexAdapter,
  claudeCodeAdapter,
  geminiCliAdapter,
  copilotCliAdapter
];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
```

- [ ] **Step 6.2 — Extend `index.ts` re-exports**

Open `src/adapters/session/index.ts`. Current content:

```ts
export * from './types';
export * from './registry';
export * from './codex';
export * from './claude-code';
```

Replace with:

```ts
export * from './types';
export * from './registry';
export * from './codex';
export * from './claude-code';
export * from './gemini-cli';
export * from './copilot-cli';
```

- [ ] **Step 6.3 — Extend the registry dispatch test**

Open `tests/adapters/registry.test.ts`. Inside the `describe('parseSession', …)` block, add two new `it` blocks after the existing `it('delegates to the matching adapter', …)`:

```ts
  it('dispatches gemini-cli to the gemini adapter', () => {
    const raw = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'gemini-cli', 'sample-session.json'),
      'utf8'
    );
    const parsed = parseSession('gemini-cli', [JSON.parse(raw)]);
    expect(parsed).not.toBeNull();
    expect(parsed!.conversation.messages.length).toBeGreaterThan(0);
  });

  it('dispatches copilot-cli to the copilot adapter', () => {
    const raw = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'copilot-cli', 'sample-session.jsonl'),
      'utf8'
    );
    const events = raw
      .split('\n')
      .filter(Boolean)
      .map((l: string) => JSON.parse(l));
    const parsed = parseSession('copilot-cli', events);
    expect(parsed).not.toBeNull();
    expect(parsed!.conversation.messages.length).toBeGreaterThan(0);
  });
```

- [ ] **Step 6.4 — Run the full test suite**

Run: `pnpm run test`
Expected: all pass.

- [ ] **Step 6.5 — Commit**

```bash
git add src/adapters/session/registry.ts \
        src/adapters/session/index.ts \
        tests/adapters/registry.test.ts
git commit -m "feat(adapters): register gemini-cli + copilot-cli adapters"
```

---

## Task 7 — Detector cross-check tests

The adapter tests already cover "rejects the other format." This task verifies Claude Code's detector still rejects the new formats (a regression guard for the future auto-detect spec).

**Files:**
- Modify: `tests/adapters/claude-code.test.ts`

- [ ] **Step 7.1 — Add two cross-reject tests to claude-code.test.ts**

Inside the `describe('isClaudeCodeSessionJSONL', …)` block, append:

```ts
  it('rejects a Gemini CLI session', () => {
    const raw = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'gemini-cli', 'sample-session.json'),
      'utf8'
    );
    expect(isClaudeCodeSessionJSONL([JSON.parse(raw)])).toBe(false);
  });

  it('rejects a Copilot CLI session', () => {
    const raw = readFileSync(
      resolve(__dirname, '..', 'fixtures', 'copilot-cli', 'sample-session.jsonl'),
      'utf8'
    );
    const events = raw.split('\n').filter(Boolean).map(l => JSON.parse(l));
    expect(isClaudeCodeSessionJSONL(events)).toBe(false);
  });
```

(Check that `readFileSync` and `resolve` are already imported at the top of the file; if not, add them.)

- [ ] **Step 7.2 — Run the full test suite**

Run: `pnpm run test`
Expected: all pass.

- [ ] **Step 7.3 — Commit**

```bash
git add tests/adapters/claude-code.test.ts
git commit -m "test(claude-code): verify detector rejects gemini/copilot fixtures"
```

---

## Task 8 — Menu wiring

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 8.1 — Add case handlers for the two new menu items**

Open `src/components/app/app.ts`. Find the switch around line 627-641 that handles `'Load Codex session'` and `'Load Claude Code session'`. After the Claude Code case block, insert:

```ts
      case 'Load Gemini CLI session': {
        this.sessionSourceId = 'gemini-cli';
        this.localFileInputElement?.click();
        break;
      }
      case 'Load Copilot CLI session': {
        this.sessionSourceId = 'copilot-cli';
        this.localFileInputElement?.click();
        break;
      }
```

- [ ] **Step 8.2 — Add the two entries to the menu-items array**

Find the `nightjar-menu` `.menuItems=${[...]}` array around line 1866-1897. After the `'Load Claude Code session'` entry, insert:

```ts
                  {
                    name: 'Load Gemini CLI session',
                    icon: iconLaptop
                  },
                  {
                    name: 'Load Copilot CLI session',
                    icon: iconLaptop
                  },
```

- [ ] **Step 8.3 — Extend the `MenuItems` type union**

Find the `MenuItems` type declaration near line 78:

```ts
  | 'Load Codex session'
  | 'Load Claude Code session'
```

Add after:

```ts
  | 'Load Gemini CLI session'
  | 'Load Copilot CLI session'
```

- [ ] **Step 8.4 — Run the full test suite**

Run: `pnpm run test`
Expected: all pass.

- [ ] **Step 8.5 — Build to catch type errors**

Run: `pnpm run build`
Expected: build succeeds. If there's a TypeScript error about the `MenuItems` union in `menuItemClicked`, add the missing union member and retry.

- [ ] **Step 8.6 — Manual browser verification**

```bash
pnpm run dev
```

Then in the browser at http://localhost:3000:

1. **Golden path — Gemini.** Click the menu → `Load Gemini CLI session` → open `tests/fixtures/gemini-cli/sample-session.json`. Verify:
   - Session header renders with model + project hash + start time.
   - At least one tool call renders as a call/output pair (the ReadFolder/ReadFile calls from the sample).
   - At least one analysis-channel "thinking" block renders with the thought subject in bold.
   - The `Events` and `Tokens` custom labels appear in the UI.
2. **Golden path — Copilot.** Click menu → `Load Copilot CLI session` → open `tests/fixtures/copilot-cli/sample-session.jsonl`. Verify:
   - Session header renders with cwd + git branch + cli version + model.
   - The "analyse the sample code base" user prompt appears.
   - Tool call/output pairs render for `glob`/`report_intent`/etc.
   - `Session`, `Model`, `CLI`, `Events` labels all appear.
3. **Failure path.** Click `Load Gemini CLI session` and pick the Copilot `.jsonl` file (wrong format). Expected: the existing empty-state / null-parse handling takes over (no session view, app remains on previous screen). Do NOT add a new toast — out of scope.

Kill the dev server (Ctrl+C) when done.

- [ ] **Step 8.7 — Commit**

```bash
git add src/components/app/app.ts
git commit -m "feat(menu): add Gemini CLI + Copilot CLI load entries"
```

---

## Task 9 — Documentation

**Files:**
- Modify: `README.md`
- Modify: `docs/sessions/sources.md` (if it exists)

- [ ] **Step 9.1 — Update README "Supported Session Sources" table**

Open `README.md`. Find the table under `## Supported Session Sources`. Change the `Gemini CLI` and `Copilot CLI` rows from `planned` to `supported` and update the Notes column:

Before:
```
| Gemini CLI         | planned              | Coming in a future release.                          |
| Copilot CLI        | planned              | Coming in a future release.                          |
```

After:
```
| Gemini CLI         | supported            | Single-file JSON sessions from `~/.gemini/tmp/*/chats/`. |
| Copilot CLI        | supported            | Event-stream `.jsonl` from `~/.copilot/session-state/*/`. |
```

- [ ] **Step 9.2 — Update the load-menu bullet list**

In the same README, find the section starting `Pick a load action from the top-right menu`. Append two new bullets after the Claude Code one:

```
   - **Load Gemini CLI session** — open a Gemini CLI `.json` session file (from `~/.gemini/tmp/<project>/chats/`)
   - **Load Copilot CLI session** — open a Copilot CLI `.jsonl` event stream (from `~/.copilot/session-state/<uuid>/events.jsonl`)
```

- [ ] **Step 9.3 — Update the `<euphony-session>` example**

Find the existing example mentioning `<euphony-session source="claude-code" …>`. Add a one-line note:

```
Accepted `source` values: `codex`, `claude-code`, `gemini-cli`, `copilot-cli`.
```

- [ ] **Step 9.4 — Update `docs/sessions/sources.md` if present**

Check whether `docs/sessions/sources.md` exists:

```bash
ls docs/sessions/sources.md 2>/dev/null
```

If it exists, open it and add two short sections modeled on the existing Codex and Claude Code sections. Each should note:
- Where the file lives on disk
- File format (JSON vs JSONL)
- Distinctive detection marker
- Which block types are rendered / dropped

If the file does not exist, skip this step — do not create it in this PR.

- [ ] **Step 9.5 — Commit**

```bash
git add README.md
# Also add docs/sessions/sources.md if it was edited
git commit -m "docs: move Gemini CLI + Copilot CLI to supported"
```

---

## Final verification

- [ ] **Step F.1 — Full test run**

Run: `pnpm run test`
Expected: every test passes, including snapshots. Inline snapshots get written on first run of the new tests — review each one before the PR merges.

- [ ] **Step F.2 — Production build**

Run: `pnpm run build`
Expected: build succeeds with no TypeScript errors.

- [ ] **Step F.3 — Lint**

Run: `pnpm run lint` (if a lint script exists — check `package.json`; the repo's recent commits (`9aea4f0 style(app): clean up lint after URL-load removal`) suggest there is one).
If no lint script exists, skip. If it exists and fails, fix warnings before committing.

- [ ] **Step F.4 — Verify the branch is ready**

Run: `git log --oneline main..HEAD`
Expected: 9 commits in this order (one per task). Confirm each commit message matches the task it came from.

- [ ] **Step F.5 — Ready for PR**

The branch can now be pushed and a PR opened. The PR description should reference the spec file and link the redacted fixtures so reviewers can spot-check for leaks.
