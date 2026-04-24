# Multi-Source Session Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend Euphony to render session files from multiple agent CLIs via a pluggable adapter framework. V1 ships the framework, ports the existing Codex path onto it, and adds Claude Code as the first new adapter.

**Architecture:** A `SessionAdapter` registry in `src/adapters/session/` exposes a single `parseSession(sourceId, raw)` dispatcher. The app's Codex-specific routing (`DataType.CODEX`, `isCodexSessionJSONL`) is replaced by a format-agnostic `DataType.SESSION` path driven by a user-selected `sessionSourceId`. A new `<euphony-session>` element replaces the internal use of `<euphony-codex>`; the latter becomes a back-compat shim so the documented public API is unchanged.

**Tech Stack:** Lit 3 web components, TypeScript, Vite 7, vitest (new), pnpm.

**Spec:** `docs/superpowers/specs/2026-04-24-multi-source-session-viewer-design.md`

---

## File Structure

**New files:**
- `vitest.config.ts` — vitest config
- `src/adapters/session/types.ts` — `SessionAdapter`, `SessionSourceId`, `SessionParseResult`
- `src/adapters/session/registry.ts` — `adapters` array + `parseSession()` dispatcher
- `src/adapters/session/codex.ts` — moved + wrapped as `codexAdapter`
- `src/adapters/session/claude-code.ts` — `parseClaudeCodeSession` + `claudeCodeAdapter`
- `src/adapters/session/index.ts` — re-exports
- `src/components/session/session.ts` — `<euphony-session>` generic wrapper element
- `src/components/session/session.css` — styles (migrated copy of `codex.css`)
- `tests/adapters/registry.test.ts`
- `tests/adapters/codex.test.ts`
- `tests/adapters/claude-code.test.ts`
- `tests/fixtures/codex/minimal-session.jsonl`
- `tests/fixtures/codex/rich-session.jsonl`
- `tests/fixtures/codex/edge-empty.jsonl`
- `tests/fixtures/codex/edge-malformed.jsonl`
- `tests/fixtures/claude-code/minimal-session.jsonl`
- `tests/fixtures/claude-code/tool-use-session.jsonl`
- `tests/fixtures/claude-code/thinking-session.jsonl`
- `tests/fixtures/claude-code/edge-empty.jsonl`
- `tests/fixtures/claude-code/edge-malformed.jsonl`

**Modified files:**
- `package.json` — add vitest dev dep + `test` script
- `src/euphony.ts` — update export paths + new adapter exports + register `<euphony-session>`
- `src/components/app/app.ts` — rename `DataType.CODEX` → `SESSION`, rename `codexSessionData` → `sessionData`, add `sessionSourceId`, replace `isCodexSessionJSONL` routing with dispatcher, render `<euphony-session>`, parse `&source=` URL query param
- `src/components/app/local-data-worker.ts` — drop auto-detect; worker returns raw parsed lines and the app decides dispatch
- `src/components/codex/codex.ts` — **rewritten** as a back-compat shim for `<euphony-session source="codex">`
- `src/components/preference-window/preference-window.ts` — add "Session source" dropdown with persistence
- `src/utils/codex-session.ts` — **deleted** (moved to `src/adapters/session/codex.ts`)
- `README.md` — new `<euphony-session>` docs + roadmap note
- `.github/workflows/build.yml` — add `pnpm run test` step

**Note on source-selection UI:** The spec describes a "Session source" sub-menu. `nightjar-menu` is a flat list without submenu support. The plan implements the intent of the spec by placing the persistent source-selection dropdown in the existing `preference-window` component (which already has UI patterns for dropdowns and localStorage persistence). The top load menu keeps today's flat entries. Document the dropdown's location in the README.

---

## Task 1: Install vitest and add a smoke test

**Files:**
- Modify: `package.json`
- Create: `vitest.config.ts`
- Create: `tests/adapters/.gitkeep` (placeholder so the dir exists)
- Create: `tests/fixtures/.gitkeep`

- [ ] **Step 1: Add vitest as a dev dependency.**

```bash
pnpm add -D vitest@^3
```

- [ ] **Step 2: Add a `test` script to `package.json`.**

Edit `package.json` `scripts` section, add the line marked with ←:

```json
"scripts": {
  "dev": "vite --port 3000",
  "build": "tsc && vite build",
  "build:github": "tsc && VITE_EUPHONY_FRONTEND_ONLY=true vite build --mode github",
  "build:library": "tsc && vite build --mode library",
  "deploy:github": "pnpm run build:github && pnpm gh-pages -m \"Deploy $(git log '--format=format:%H' main -1)\" -d ./dist",
  "deploy": "pnpm run deploy:github",
  "preview": "vite preview",
  "test": "vitest run",             ←
  "test:watch": "vitest"            ←
}
```

- [ ] **Step 3: Create `vitest.config.ts`.**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globals: false
  }
});
```

- [ ] **Step 4: Create placeholder dirs so the test-runner doesn't error on an empty include glob.**

```bash
mkdir -p tests/adapters tests/fixtures/codex tests/fixtures/claude-code
touch tests/adapters/.gitkeep tests/fixtures/codex/.gitkeep tests/fixtures/claude-code/.gitkeep
```

- [ ] **Step 5: Add a throwaway smoke test `tests/adapters/smoke.test.ts` and run it.**

```ts
import { describe, expect, it } from 'vitest';

describe('smoke', () => {
  it('runs', () => {
    expect(1 + 1).toBe(2);
  });
});
```

Run: `pnpm run test`
Expected: 1 passing test.

- [ ] **Step 6: Delete the smoke test now that the runner is proven.**

```bash
rm tests/adapters/smoke.test.ts
```

- [ ] **Step 7: Commit.**

```bash
git add package.json pnpm-lock.yaml vitest.config.ts tests/
git commit -m "chore: add vitest + test script scaffolding"
```

---

## Task 2: Define the adapter contract (types.ts)

**Files:**
- Create: `src/adapters/session/types.ts`

- [ ] **Step 1: Create `src/adapters/session/types.ts`.**

```ts
import type { Conversation } from '../../types/harmony-types';

export type SessionSourceId =
  | 'codex'
  | 'claude-code'
  | 'gemini-cli'
  | 'copilot-cli'
  | 'opencode'
  | 'cline';

export interface SessionParseResult {
  conversation: Conversation;
  customLabels: string[][];
}

export interface SessionAdapter {
  id: SessionSourceId;
  label: string;
  /**
   * Optional content-based detection. Unused in V1 (manual selection only);
   * the follow-on auto-detect spec will consume this without changing the
   * adapter contract.
   */
  canHandle?(raw: unknown[]): boolean;
  parse(raw: unknown[]): SessionParseResult | null;
}
```

- [ ] **Step 2: Verify TypeScript compiles.**

Run: `pnpm run build`
Expected: build succeeds (emits types, no errors).

- [ ] **Step 3: Commit.**

```bash
git add src/adapters/session/types.ts
git commit -m "feat(adapters): define SessionAdapter contract"
```

---

## Task 3: Write the registry dispatcher + its tests

**Files:**
- Create: `tests/adapters/registry.test.ts`
- Create: `src/adapters/session/registry.ts`
- Create: `src/adapters/session/index.ts`

- [ ] **Step 1: Write the failing test `tests/adapters/registry.test.ts`.**

```ts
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
    // Use the exported adapters array to verify wiring end-to-end;
    // any registered adapter must return a non-null result for a valid input.
    // Codex is registered by default — delegate to it with empty input.
    const result = parseSession('codex', []);
    // Codex parser rejects empty input with null, which is the correct contract.
    expect(result).toBeNull();
  });

  // Sanity check that the stub object compiles against the interface.
  it('type-matches SessionAdapter', () => {
    expect(stubAdapter.id).toBe('codex');
  });
});
```

- [ ] **Step 2: Run the test — expect it to fail because `registry.ts` doesn't exist yet.**

Run: `pnpm run test`
Expected: FAIL with "Cannot find module '../../src/adapters/session/registry'".

- [ ] **Step 3: Create `src/adapters/session/registry.ts` with the minimal dispatcher and an empty adapter list.**

```ts
import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';

export const adapters: SessionAdapter[] = [];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
```

- [ ] **Step 4: Create `src/adapters/session/index.ts`.**

```ts
export * from './types';
export * from './registry';
```

- [ ] **Step 5: Run the test.**

Run: `pnpm run test`
Expected: the first test passes (unknown source returns null); the second test fails because `codex` is not yet registered.

- [ ] **Step 6: Comment out the second test with a TODO pointing to Task 5.**

Change the `'delegates to the matching adapter'` test body to:

```ts
it.todo('delegates to the matching adapter (enabled in Task 5 once codex is registered)');
```

- [ ] **Step 7: Run the test.**

Run: `pnpm run test`
Expected: 2 pass, 1 skipped (todo).

- [ ] **Step 8: Commit.**

```bash
git add src/adapters/session/registry.ts src/adapters/session/index.ts tests/adapters/registry.test.ts
git commit -m "feat(adapters): add parseSession dispatcher + tests"
```

---

## Task 4: Capture Codex baseline fixtures

**Files:**
- Create: `tests/fixtures/codex/minimal-session.jsonl`
- Create: `tests/fixtures/codex/rich-session.jsonl`
- Create: `tests/fixtures/codex/edge-empty.jsonl`
- Create: `tests/fixtures/codex/edge-malformed.jsonl`

- [ ] **Step 1: Download the public Codex sample session.**

```bash
curl -sSL https://huggingface.co/datasets/victor/codex-sample-session/resolve/main/codex-session-hi-2026-03-16.jsonl \
  -o tests/fixtures/codex/rich-session.jsonl
wc -l tests/fixtures/codex/rich-session.jsonl
```

Expected: ≥ 10 lines. If the file is unreachable, use the local Codex sample bundled in the project (search `public/` or `src/images/` for a `.jsonl` sample).

- [ ] **Step 2: Produce `minimal-session.jsonl` by hand-trimming the rich fixture.**

Create `tests/fixtures/codex/minimal-session.jsonl` containing exactly these five lines (taken from the rich fixture, or hand-constructed if the rich fixture lacks a clean cross-section). Use one event per line:

```jsonl
{"timestamp":"2026-03-16T12:00:00Z","type":"session_meta","payload":{"id":"test-session-1","timestamp":"2026-03-16T12:00:00Z","cwd":"/tmp/demo","originator":"codex_cli","cli_version":"0.1.0"}}
{"timestamp":"2026-03-16T12:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"Hello, Codex"}}
{"timestamp":"2026-03-16T12:00:02Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"text","text":"Hi there."}]}}
{"timestamp":"2026-03-16T12:00:03Z","type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"c1","arguments":"{\"cmd\":\"ls\"}"}}
{"timestamp":"2026-03-16T12:00:04Z","type":"response_item","payload":{"type":"function_call_output","call_id":"c1","output":"file.txt\n"}}
```

- [ ] **Step 3: Create `edge-empty.jsonl` as an empty file.**

```bash
: > tests/fixtures/codex/edge-empty.jsonl
```

- [ ] **Step 4: Create `edge-malformed.jsonl` with a mix of valid and garbage lines.**

```jsonl
not json at all
{"timestamp":"2026-03-16T12:00:00Z","type":"session_meta","payload":{"id":"malformed-session","timestamp":"2026-03-16T12:00:00Z"}}
{broken json
{"timestamp":"2026-03-16T12:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"hi"}}
```

- [ ] **Step 5: Verify the fixtures are readable line-by-line.**

```bash
for f in tests/fixtures/codex/*.jsonl; do
  echo "== $f =="
  wc -l "$f"
done
```

- [ ] **Step 6: Commit.**

```bash
git add tests/fixtures/codex/
git commit -m "test(codex): add baseline session fixtures"
```

---

## Task 5: Port `parseCodexSession` into the adapter framework + baseline snapshot tests

**Files:**
- Create: `src/adapters/session/codex.ts` (logic identical to today's `src/utils/codex-session.ts`, plus a `codexAdapter` export)
- Create: `tests/adapters/codex.test.ts`
- Modify: `src/adapters/session/registry.ts` (register `codexAdapter`)
- Modify: `src/adapters/session/index.ts` (re-export from `./codex`)
- Modify: `src/euphony.ts` (change path from `./utils/codex-session` to `./adapters/session/codex`)
- Modify: `src/components/app/app.ts` (update import path)
- Modify: `src/components/app/local-data-worker.ts` (update import path)
- Modify: `src/components/codex/codex.ts` (update import path)
- Delete: `src/utils/codex-session.ts`
- Modify: `tests/adapters/registry.test.ts` (un-todo the "delegates" test now that codex is registered)

- [ ] **Step 1: Copy `src/utils/codex-session.ts` to the new location.**

```bash
cp src/utils/codex-session.ts src/adapters/session/codex.ts
```

- [ ] **Step 2: Fix relative import paths in `src/adapters/session/codex.ts` — they must now go up two levels.**

Change line 1 and 2 from:

```ts
import { config } from '../config/config';
import type { Conversation, Message } from '../types/harmony-types';
import { Role } from '../types/harmony-types';
```

to:

```ts
import { config } from '../../config/config';
import type { Conversation, Message } from '../../types/harmony-types';
import { Role } from '../../types/harmony-types';
```

- [ ] **Step 3: Append the `codexAdapter` descriptor to `src/adapters/session/codex.ts`.**

Add after the existing `parseCodexSession` export (at the end of the file):

```ts
import type { SessionAdapter } from './types';

export const codexAdapter: SessionAdapter = {
  id: 'codex',
  label: 'Codex session',
  canHandle: isCodexSessionJSONL,
  parse: parseCodexSession
};
```

- [ ] **Step 4: Write the failing snapshot test `tests/adapters/codex.test.ts`.**

```ts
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
```

- [ ] **Step 5: Run the test. It fails because the new path isn't exported yet (or fixture has no events).**

Run: `pnpm run test -- tests/adapters/codex.test.ts`
Expected: at least the "minimal" / "rich" tests fail (no snapshot saved yet — vitest writes one on first run).

- [ ] **Step 6: Register the adapter and delete the old file.**

Edit `src/adapters/session/registry.ts`:

```ts
import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';
import { codexAdapter } from './codex';

export const adapters: SessionAdapter[] = [codexAdapter];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null => {
  const adapter = adapters.find(a => a.id === sourceId);
  return adapter ? adapter.parse(raw) : null;
};
```

Edit `src/adapters/session/index.ts`:

```ts
export * from './types';
export * from './registry';
export * from './codex';
```

- [ ] **Step 7: Update import paths in all call sites.**

`src/euphony.ts` — change line:

```ts
export * from './utils/codex-session';
```

to:

```ts
export * from './adapters/session';
```

`src/components/app/app.ts` line 19 — change:

```ts
import { isCodexSessionJSONL } from '../../utils/codex-session';
```

to:

```ts
import { isCodexSessionJSONL } from '../../adapters/session';
```

`src/components/app/local-data-worker.ts` line 2 — change:

```ts
import { isCodexSessionJSONL } from '../../utils/codex-session';
```

to:

```ts
import { isCodexSessionJSONL } from '../../adapters/session';
```

`src/components/codex/codex.ts` line 5 — change:

```ts
import { parseCodexSession } from '../../utils/codex-session';
```

to:

```ts
import { parseCodexSession } from '../../adapters/session';
```

Delete the old file:

```bash
rm src/utils/codex-session.ts
```

- [ ] **Step 8: Run `pnpm run build` to verify all references resolve.**

Run: `pnpm run build`
Expected: build succeeds, no unresolved imports.

- [ ] **Step 9: Run the tests. Vitest writes snapshots on first successful run; inspect them for sanity.**

Run: `pnpm run test`
Expected: all codex tests pass. Snapshot files created at `tests/adapters/__snapshots__/codex.test.ts.snap`.

Inspect the snapshot:

```bash
cat tests/adapters/__snapshots__/codex.test.ts.snap
```

The snapshot should show the expected role sequence: System (session summary), Developer (base instructions), User, Assistant, Tool (call), Tool (output) — with recipients `exec_command` and channels `call` / `output`.

- [ ] **Step 10: Un-todo the registry "delegates" test now that codex is registered.**

Add these ESM imports at the top of `tests/adapters/registry.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
```

Then replace the `it.todo(...)` block with:

```ts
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
```

Run: `pnpm run test`
Expected: all pass.

- [ ] **Step 11: Commit.**

```bash
git add src/adapters/session/ src/euphony.ts src/components/app/app.ts src/components/app/local-data-worker.ts src/components/codex/codex.ts tests/adapters/ tests/fixtures/
git rm src/utils/codex-session.ts
git commit -m "refactor(codex): port parser into adapter framework + baseline tests"
```

---

## Task 6: Rename DataType.CODEX → SESSION and app state

**Files:**
- Modify: `src/components/app/app.ts`
- Modify: `src/components/app/local-data-worker.ts`

- [ ] **Step 1: In `src/components/app/app.ts`, rename the enum.**

Line 74–78 — change:

```ts
enum DataType {
  CONVERSATION = 'conversation',
  CODEX = 'codex',
  JSON = 'json'
}
```

to:

```ts
import type { SessionSourceId } from '../../adapters/session';

enum DataType {
  CONVERSATION = 'conversation',
  SESSION = 'session',
  JSON = 'json'
}
```

- [ ] **Step 2: Rename the state field `codexSessionData` → `sessionData` and add `sessionSourceId`.**

Line 141–142 — change:

```ts
@state()
codexSessionData: unknown[][] = [];
```

to:

```ts
@state()
sessionData: unknown[][] = [];

@state()
sessionSourceId: SessionSourceId = 'codex';
```

- [ ] **Step 3: Replace every `DataType.CODEX` with `DataType.SESSION` and every `codexSessionData` with `sessionData` in `app.ts`.**

```bash
# Verify expected number of occurrences first:
grep -c 'DataType.CODEX' src/components/app/app.ts   # expect 5
grep -c 'codexSessionData' src/components/app/app.ts # expect 5

# Apply the renames.
# Use a real editor — do NOT use sed --in-place for multi-line TS edits.
```

Search and replace (one file, literal text, full-word):
- `DataType.CODEX` → `DataType.SESSION`
- `codexSessionData` → `sessionData`

After the replace:

```bash
grep -c 'DataType.CODEX' src/components/app/app.ts    # expect 0
grep -c 'DataType.SESSION' src/components/app/app.ts  # expect 5
grep -c 'codexSessionData' src/components/app/app.ts  # expect 0
grep -c 'sessionData' src/components/app/app.ts       # expect 5
```

- [ ] **Step 4: Apply the same renames to `src/components/app/local-data-worker.ts`.**

In the `LocalDataWorkerMessage` discriminated union (lines 17–36), change `dataType: 'codex'` to `dataType: 'session'` and `codexSessionData: unknown[]` to `sessionData: unknown[]`.

Then in `parseLocalData` (lines 197–243), change the `dataType: 'codex'` and `codexSessionData` keys to `dataType: 'session'` and `sessionData`.

- [ ] **Step 5: In `app.ts`, update the worker-message handler (around line 1395) to use the new field name.**

```ts
// Before:
this.codexSessionData = [e.data.payload.codexSessionData];
// After:
this.sessionData = [e.data.payload.sessionData];
this.sessionSourceId = 'codex'; // local-data-worker currently still auto-detects codex
```

(Full transitional path removed in Task 7.)

- [ ] **Step 6: Run build and tests.**

```bash
pnpm run build
pnpm run test
```

Expected: build and tests pass (adapters test is unaffected; app changes are type-checked only).

- [ ] **Step 7: Commit.**

```bash
git add src/components/app/
git commit -m "refactor(app): rename DataType.CODEX → SESSION, add sessionSourceId"
```

---

## Task 7: Route load paths through the dispatcher

**Files:**
- Modify: `src/components/app/local-data-worker.ts` (drop auto-detect; return raw parsed lines)
- Modify: `src/components/app/app.ts` (consult `sessionSourceId`, call `parseSession`)

- [ ] **Step 1: In `local-data-worker.ts`, simplify `parseLocalData` — remove the `isCodexSessionJSONL` branch.**

Replace the `parseLocalData` body (lines 197–243) with:

```ts
const parseLocalData = (
  sourceText: string,
  sessionSourceId: SessionSourceId | null
):
  | { dataType: 'session'; sessionData: unknown[] }
  | { dataType: 'conversation'; conversationData: Conversation[] }
  | { dataType: 'json'; jsonData: Record<string, unknown>[] } => {
  let allData = parseSourceText(sourceText);

  if (allData.length === 0) {
    throw new Error('Failed to read any JSON or JSONL data.');
  }

  // If the user explicitly selected a session source, forward raw lines.
  if (sessionSourceId !== null) {
    return {
      dataType: 'session',
      sessionData: allData as unknown[]
    };
  }

  // Otherwise, fall back to today's Harmony/JSON heuristics (unchanged).
  const transformedConversationData = extractConversationFromJSONL(
    allData as unknown[]
  );
  if (transformedConversationData) {
    allData = transformedConversationData;
  }

  if (!validateAndTransformConversations(allData)) {
    return {
      dataType: 'json',
      jsonData: allData as Record<string, unknown>[]
    };
  }

  const conversationData: Conversation[] = [];
  for (const item of allData) {
    if (typeof item === 'string') {
      conversationData.push(JSON.parse(item) as Conversation);
    } else {
      conversationData.push(item);
    }
  }

  return {
    dataType: 'conversation',
    conversationData
  };
};
```

- [ ] **Step 2: Extend the `startParseData` payload to carry `sessionSourceId`.**

Update the `LocalDataWorkerMessage` type (around line 7):

```ts
| {
    command: 'startParseData';
    payload: {
      requestID: number;
      sourceName: 'clipboard' | 'file';
      sourceText?: string;
      sourceFile?: File;
      sessionSourceId: SessionSourceId | null;  // ← NEW
    };
  }
```

And the `onmessage` handler (line 245):

```ts
const { requestID, sourceName, sourceText, sourceFile, sessionSourceId } = e.data.payload;
// ... and later:
const result = parseLocalData(text, sessionSourceId);
```

Add to the top of the file:

```ts
import type { SessionSourceId } from '../../adapters/session';
```

And drop the unused import:

```ts
// Remove this line, no longer needed:
import { isCodexSessionJSONL } from '../../adapters/session';
```

- [ ] **Step 3: In `app.ts`, update the worker-post to include `sessionSourceId`.**

Find each place that posts `{ command: 'startParseData', ... }` to the local-data worker (search for `command: 'startParseData'`). For each, add `sessionSourceId: this.sessionSourceId` to the payload if the user is loading a session source, or `null` otherwise.

The decision rule: the caller (`loadDataFromText`, the file-picker handler) should pass `this.sessionSourceId` if the user has opened the preference-window and chosen a source; otherwise `null`. Since Task 11 adds the preference, for now always pass `null` here — Task 12 flips this to pass `this.sessionSourceId` when non-null.

- [ ] **Step 4: Replace the `isCodexSessionJSONL(data)` branch in `app.ts` (around line 1552) with a session-source-driven branch.**

Find the existing block:

```ts
if (isCodexSessionJSONL(data as unknown[])) {
  // ... Codex handling ...
}
```

Replace with:

```ts
if (this.sessionSourceId !== null && this._loadingSessionSource !== null) {
  const source = this._loadingSessionSource;
  let sessionEvents = data as unknown[];
  if (total > data.length) {
    const fullResponse = await curAPIManager.getJSONL({
      blobURL, offset: 0, limit: total, noCache, jmespathQuery
    });
    sessionEvents = fullResponse.data as unknown[];
  }

  this.sessionData = [sessionEvents];
  this.sessionSourceId = source;
  this.allConversationData = [];
  this.conversationData = [];
  this.JSONData = [];
  this.selectedConversationIDs = new Set();
  this.dataType = DataType.SESSION;
  this._totalConversationSize = 1;
  this._totalConversationSizeIncludingUnfiltered = 1;
  this.isLoadingData = false;
  this.isLoadingFromCache = !noCache;

  if (urlHash === '') this.scrollToTop(0);
  // ...preserve the existing toast logic...
  return {
    isLoadDataSuccessful: true,
    loadDataMessage: toastMessages.join('\n\n'),
    loadedURL
  };
}
```

Add a transient field `_loadingSessionSource: SessionSourceId | null = null` on the class — the URL-load path sets it from the `&source=` query (Task 13) or from `this.sessionSourceId` after the preference lands (Task 12).

- [ ] **Step 5: Remove the now-unused `isCodexSessionJSONL` import from `app.ts`.**

- [ ] **Step 6: Update the worker-result handler (around line 1395) to pass the source id through.**

```ts
if (e.data.payload.dataType === 'session') {
  this.sessionData = [e.data.payload.sessionData];
  // sessionSourceId was already set by the caller before posting to the worker
  this.dataType = DataType.SESSION;
}
```

- [ ] **Step 7: Run build and tests.**

```bash
pnpm run build
pnpm run test
```

Expected: build + tests pass. The app should compile cleanly; Codex auto-routing is now gone in favor of the explicit source-id path, but no UI entry point sets `sessionSourceId` yet — that's Task 12. End-to-end user behavior should still match today's for the default (Harmony) flow.

- [ ] **Step 8: Smoke-test the default flow in a browser.**

```bash
pnpm run dev
```

Open `http://localhost:3000`, load a Harmony JSONL URL from the README examples. Confirm it renders as today.

Expected: Harmony conversations render. Codex URLs will NOT auto-detect anymore (they display as raw JSON) — this is temporary; Task 12 reintroduces Codex routing via the source preference.

- [ ] **Step 9: Commit.**

```bash
git add src/components/app/
git commit -m "refactor(app): route session load paths through adapter dispatcher"
```

---

## Task 8: Create `<euphony-session>` generic wrapper

**Files:**
- Create: `src/components/session/session.ts`
- Create: `src/components/session/session.css` (copied from `codex.css`)

- [ ] **Step 1: Copy the CSS.**

```bash
mkdir -p src/components/session
cp src/components/codex/codex.css src/components/session/session.css
```

- [ ] **Step 2: Create `src/components/session/session.ts`.**

This file is the new element. It is structurally identical to today's `src/components/codex/codex.ts`, but the parser is selected via a `source` attribute through the adapter dispatcher. Full listing:

```ts
import { css, html, LitElement, PropertyValues, unsafeCSS } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import type { Conversation } from '../../types/harmony-types';
import { parseSession, type SessionSourceId } from '../../adapters/session';
import type { EuphonyConversation } from '../conversation/conversation';
import type {
  FocusModeSettings,
  MessageLabelSettings
} from '../preference-window/preference-window';

import '../conversation/conversation';
import componentCSS from './session.css?inline';

@customElement('euphony-session')
export class EuphonySession extends LitElement {
  @property({ type: String, attribute: 'source' })
  source: SessionSourceId = 'codex';

  @property({ type: String, attribute: 'session-string' })
  sessionString = '';

  @property({ attribute: false })
  sessionData: unknown[] | null = null;

  @property({ type: String, attribute: 'sharing-url' })
  sharingURL: string | null = null;

  @property({ type: String, attribute: 'conversation-label' })
  conversationLabel = 'Session';

  @property({ type: String, attribute: 'conversation-max-width' })
  conversationMaxWidth: string | null = null;

  @property({ type: String, attribute: 'conversation-style' })
  conversationStyle = '';

  @property({ type: Boolean, attribute: 'should-render-markdown' })
  shouldRenderMarkdown = false;

  @property({ type: Boolean, attribute: 'is-showing-metadata' })
  isShowingMetadata = false;

  @property({ type: Array, attribute: 'focus-mode-author' })
  focusModeAuthor: string[] = [];

  @property({ type: Array, attribute: 'focus-mode-recipient' })
  focusModeRecipient: string[] = [];

  @property({ type: Array, attribute: 'focus-mode-content-type' })
  focusModeContentType: string[] = [];

  @property({ type: Boolean, attribute: 'disable-markdown-button' })
  disableMarkdownButton = false;

  @property({ type: Boolean, attribute: 'disable-translation-button' })
  disableTranslationButton = false;

  @property({ type: Boolean, attribute: 'disable-share-button' })
  disableShareButton = false;

  @property({ type: Boolean, attribute: 'disable-metadata-button' })
  disableMetadataButton = false;

  @property({ type: Boolean, attribute: 'disable-message-metadata' })
  disableMessageMetadata = false;

  @property({ type: Boolean, attribute: 'disable-conversation-name' })
  disableConversationName = false;

  @property({ type: Boolean, attribute: 'disable-preference-button' })
  disablePreferenceButton = false;

  @property({ type: Boolean, attribute: 'disable-image-preview-window' })
  disableImagePreviewWindow = false;

  @property({ type: Boolean, attribute: 'disable-token-window' })
  disableTokenWindow = false;

  @property({ type: Boolean, attribute: 'disable-editing-mode-save-button' })
  disableEditingModeSaveButton = false;

  @property({ type: Boolean, attribute: 'disable-conversation-id-copy-button' })
  disableConversationIDCopyButton = false;

  @property({
    type: String,
    attribute: 'disable-download-convo-button-tooltip'
  })
  disableDownloadConvoButtonTooltip = '';

  @property({ type: String, attribute: 'disable-copy-convo-button-tooltip' })
  disableCopyConvoButtonTooltip = '';

  @property({ type: String, attribute: 'theme' })
  theme: 'auto' | 'light' | 'dark' = 'light';

  @state()
  conversation: Conversation | null = null;

  @state()
  parseError: string | null = null;

  @query('euphony-conversation')
  conversationComponent: EuphonyConversation | undefined;

  private parseSessionString(sessionString: string): unknown[] {
    const lines = sessionString
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '');
    const events: unknown[] = [];
    for (const line of lines) {
      try {
        events.push(JSON.parse(line) as unknown);
      } catch (_error) {
        // ignore malformed lines so one bad row doesn't drop the session
      }
    }
    return events;
  }

  private refreshConversationFromSession() {
    const hasSessionData =
      Array.isArray(this.sessionData) && this.sessionData.length > 0;
    const rawEvents = hasSessionData
      ? (this.sessionData ?? [])
      : this.sessionString !== ''
        ? this.parseSessionString(this.sessionString)
        : [];

    const parseResult = parseSession(this.source, rawEvents);
    if (!parseResult) {
      this.conversation = null;
      this.parseError =
        rawEvents.length === 0
          ? `No ${this.source} session data found.`
          : `Unsupported or malformed ${this.source} session data.`;
      return;
    }

    this.conversation = parseResult.conversation;
    this.parseError = null;
  }

  willUpdate(changedProperties: PropertyValues<this>) {
    if (
      changedProperties.has('sessionString') ||
      changedProperties.has('sessionData') ||
      changedProperties.has('source')
    ) {
      this.refreshConversationFromSession();
    }
  }

  render() {
    if (!this.conversation) {
      return html`
        <div class="empty-state">
          ${this.parseError ?? 'No session to display.'}
        </div>
      `;
    }
    return html`
      <div class="codex-wrapper">
        <euphony-conversation
          .conversationData=${this.conversation}
          sharing-url=${ifDefined(this.sharingURL ?? undefined)}
          conversation-label=${this.conversationLabel}
          conversation-max-width=${ifDefined(
            this.conversationMaxWidth ?? undefined
          )}
          ?should-render-markdown=${this.shouldRenderMarkdown}
          ?is-showing-metadata=${this.isShowingMetadata}
          .focusModeAuthor=${this.focusModeAuthor}
          .focusModeRecipient=${this.focusModeRecipient}
          .focusModeContentType=${this.focusModeContentType}
          ?disable-markdown-button=${this.disableMarkdownButton}
          ?disable-translation-button=${this.disableTranslationButton}
          ?disable-share-button=${this.disableShareButton}
          ?disable-metadata-button=${this.disableMetadataButton}
          ?disable-message-metadata=${this.disableMessageMetadata}
          ?disable-conversation-name=${this.disableConversationName}
          ?disable-preference-button=${this.disablePreferenceButton}
          ?disable-image-preview-window=${this.disableImagePreviewWindow}
          ?disable-token-window=${this.disableTokenWindow}
          ?disable-editing-mode-save-button=${this.disableEditingModeSaveButton}
          ?disable-conversation-id-copy-button=${this
            .disableConversationIDCopyButton}
          disable-download-convo-button-tooltip=${ifDefined(
            this.disableDownloadConvoButtonTooltip || undefined
          )}
          disable-copy-convo-button-tooltip=${ifDefined(
            this.disableCopyConvoButtonTooltip || undefined
          )}
          theme=${this.theme}
          style=${this.conversationStyle}
        ></euphony-conversation>
      </div>
    `;
  }

  static styles = [css`${unsafeCSS(componentCSS)}`];

  preferenceWindowMessageLabelChanged(e: CustomEvent<MessageLabelSettings>) {
    this.conversationComponent?.preferenceWindowMessageLabelChanged(e);
  }
  preferenceWindowFocusModeSettingsChanged(e: CustomEvent<FocusModeSettings>) {
    this.conversationComponent?.preferenceWindowFocusModeSettingsChanged(e);
  }
  expandBlockContents() {
    this.conversationComponent?.expandBlockContents();
  }
  collapseBlockContents() {
    this.conversationComponent?.collapseBlockContents();
  }
  translationButtonClicked() {
    void this.conversationComponent?.translationButtonClicked();
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'euphony-session': EuphonySession;
  }
}
```

- [ ] **Step 3: Run build.**

```bash
pnpm run build
```

Expected: build succeeds.

- [ ] **Step 4: Commit.**

```bash
git add src/components/session/
git commit -m "feat(session): add <euphony-session> generic wrapper element"
```

---

## Task 9: Convert `<euphony-codex>` to a back-compat shim

**Files:**
- Modify: `src/components/codex/codex.ts` (rewrite as shim subclass)
- Modify: `src/components/codex/codex.css` (keep file; re-export)

- [ ] **Step 1: Replace the entire body of `src/components/codex/codex.ts` with a shim.**

```ts
import { customElement, property } from 'lit/decorators.js';
import { EuphonySession } from '../session/session';
import type { SessionSourceId } from '../../adapters/session';

import '../session/session';

/**
 * Back-compat shim. `<euphony-codex>` is preserved as a public custom
 * element for existing embedders; internally it's just an
 * <euphony-session source="codex">.
 */
@customElement('euphony-codex')
export class EuphonyCodex extends EuphonySession {
  @property({ type: String, attribute: 'source' })
  source: SessionSourceId = 'codex';
}

declare global {
  interface HTMLElementTagNameMap {
    'euphony-codex': EuphonyCodex;
  }
}
```

- [ ] **Step 2: Run build.**

```bash
pnpm run build
```

Expected: build succeeds. Both `<euphony-codex>` and `<euphony-session>` custom elements are registered.

- [ ] **Step 3: In `app.ts`, replace the `<euphony-codex>` usage (around lines 1942 / 2049) with `<euphony-session>`.**

Change the JSX template currently using `<euphony-codex .sessionData=${...}>` to:

```ts
<euphony-session
  source=${this.sessionSourceId}
  .sessionData=${session}
  ...existing attributes...
></euphony-session>
```

Also update the import at line 1776 (`querySelectorAll<EuphonyCodex>('euphony-codex')`) to query `<euphony-session>`:

```ts
...(this.shadowRoot?.querySelectorAll<EuphonySession>('euphony-session') ?? ...)
```

Add the import:

```ts
import type { EuphonySession } from '../session/session';
```

- [ ] **Step 4: Smoke-test in browser.**

```bash
pnpm run dev
```

Load the Codex sample session URL from the README. It should render identically to before the refactor.

(If your state setup hasn't surfaced the source preference yet, temporarily set `sessionSourceId = 'codex'` in `app.ts` initial state. Task 12 wires this end-to-end.)

- [ ] **Step 5: Commit.**

```bash
git add src/components/codex/codex.ts src/components/app/app.ts
git commit -m "refactor(codex): convert <euphony-codex> to back-compat shim"
```

---

## Task 10: Update library exports (`src/euphony.ts`)

**Files:**
- Modify: `src/euphony.ts`

- [ ] **Step 1: Update `src/euphony.ts` to export the new surface.**

```ts
/* eslint-disable max-len */
export * from './components/codex/codex';
export * from './components/session/session';
export * from './components/conversation/conversation';
export * from './components/message-code/message-code';
export * from './components/message-developer-content/message-developer-content';
export * from './components/message-system-content/message-system-content';
export * from './components/message-text/message-text';
export * from './components/message-unsupported/message-unsupported';

export * from './types/common-types';
export * from './types/harmony-types';
export * from './adapters/session';
export * from './utils/utils';
```

- [ ] **Step 2: Run library build.**

```bash
pnpm run build:library
```

Expected: library builds cleanly to `./lib/euphony.js`, types generated.

- [ ] **Step 3: Sanity-check generated types.**

```bash
grep -c 'SessionAdapter' lib/euphony.d.ts  # expect ≥ 1
grep -c 'parseSession' lib/euphony.d.ts    # expect ≥ 1
grep -c 'parseCodexSession' lib/euphony.d.ts # expect ≥ 1 (preserved)
grep -c 'EuphonyCodex' lib/euphony.d.ts    # expect ≥ 1 (preserved)
grep -c 'EuphonySession' lib/euphony.d.ts  # expect ≥ 1
```

- [ ] **Step 4: Commit.**

```bash
git add src/euphony.ts
git commit -m "feat(lib): export SessionAdapter, parseSession, <euphony-session>"
```

---

## Task 11: Add source-selector to preference-window

**Files:**
- Modify: `src/components/preference-window/preference-window.ts`

- [ ] **Step 1: Open `src/components/preference-window/preference-window.ts` and locate the settings schema.**

Read the file (first 80 lines) to identify the existing pattern for persisted preferences (look for `localStorage.getItem`, `@state` fields, and any `saveSettings`/`loadSettings` methods). Use the same pattern for the new field.

- [ ] **Step 2: Add a `sessionSourceId` preference field.**

Add to the class:

```ts
import type { SessionSourceId } from '../../adapters/session';

const SESSION_SOURCE_STORAGE_KEY = 'euphony.sessionSourceId';

type SessionSourceOption = {
  id: SessionSourceId | 'harmony';
  label: string;
  disabled: boolean;
};

const SESSION_SOURCE_OPTIONS: SessionSourceOption[] = [
  { id: 'harmony',     label: 'Harmony conversation (default)', disabled: false },
  { id: 'codex',       label: 'Codex session',                  disabled: false },
  { id: 'claude-code', label: 'Claude Code session',            disabled: false },
  { id: 'gemini-cli',  label: 'Gemini CLI (coming soon)',       disabled: true  },
  { id: 'copilot-cli', label: 'Copilot CLI (coming soon)',      disabled: true  },
  { id: 'opencode',    label: 'OpenCode (coming soon)',         disabled: true  },
  { id: 'cline',       label: 'Cline (coming soon)',            disabled: true  }
];

@state()
sessionSourcePref: SessionSourceId | 'harmony' =
  (localStorage.getItem(SESSION_SOURCE_STORAGE_KEY) as SessionSourceId | 'harmony' | null)
  ?? 'harmony';
```

- [ ] **Step 3: Add a `<select>` element to the preference-window's render method.**

Find the template and add a block in an appropriate section (next to other dropdowns):

```ts
<div class="pref-row">
  <label for="session-source">Session source (when loading JSONL/JSON)</label>
  <select
    id="session-source"
    .value=${this.sessionSourcePref}
    @change=${(e: Event) => this.sessionSourceChanged(e)}
  >
    ${SESSION_SOURCE_OPTIONS.map(
      opt => html`
        <option value=${opt.id} ?disabled=${opt.disabled}>
          ${opt.label}
        </option>
      `
    )}
  </select>
</div>
```

- [ ] **Step 4: Add the handler and the event it dispatches to the app.**

```ts
private sessionSourceChanged(e: Event) {
  const target = e.target as HTMLSelectElement;
  const value = target.value as SessionSourceId | 'harmony';
  this.sessionSourcePref = value;
  localStorage.setItem(SESSION_SOURCE_STORAGE_KEY, value);
  this.dispatchEvent(
    new CustomEvent<SessionSourceId | null>('session-source-changed', {
      detail: value === 'harmony' ? null : value,
      bubbles: true,
      composed: true
    })
  );
}
```

Export the storage key for reuse in `app.ts`:

```ts
export { SESSION_SOURCE_STORAGE_KEY };
```

- [ ] **Step 5: Run build.**

```bash
pnpm run build
```

Expected: build succeeds.

- [ ] **Step 6: Commit.**

```bash
git add src/components/preference-window/preference-window.ts
git commit -m "feat(prefs): add session source selector to preference window"
```

---

## Task 12: Wire source preference into load paths

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 1: Read the saved preference on app init.**

In `app.ts`, near where `sessionSourceId` is declared (Task 6, line 141+), initialize it from localStorage:

```ts
import { SESSION_SOURCE_STORAGE_KEY } from '../preference-window/preference-window';

@state()
sessionSourceId: SessionSourceId | null =
  (localStorage.getItem(SESSION_SOURCE_STORAGE_KEY) as SessionSourceId | null) ?? null;
```

Note: the preference uses the sentinel string `'harmony'` to mean "no session source selected". Translate it to `null` on read:

```ts
@state()
sessionSourceId: SessionSourceId | null = (() => {
  const stored = localStorage.getItem(SESSION_SOURCE_STORAGE_KEY);
  if (!stored || stored === 'harmony') return null;
  return stored as SessionSourceId;
})();
```

- [ ] **Step 2: Listen for the `session-source-changed` event.**

Add to the class:

```ts
private sessionSourceChanged(e: CustomEvent<SessionSourceId | null>) {
  this.sessionSourceId = e.detail;
}
```

Find the preference-window usage in the template and add the listener:

```ts
@session-source-changed=${(e: CustomEvent<SessionSourceId | null>) =>
  this.sessionSourceChanged(e)}
```

- [ ] **Step 3: Pass `sessionSourceId` to the local-data worker.**

Locate every `postMessage` to the local-data worker (search for `startParseData`). Set the payload's `sessionSourceId` field to `this.sessionSourceId` (not `null` as in Task 7 step 3).

- [ ] **Step 4: In the URL load path (app.ts around line 1552, replaced in Task 7 step 4), set `_loadingSessionSource`.**

Before posting to the API manager:

```ts
this._loadingSessionSource = this.sessionSourceId;
```

- [ ] **Step 5: Manual verification.**

```bash
pnpm run dev
```

1. Open preferences → pick **Codex session**.
2. Load the public Codex sample URL (from README). Confirm it renders as before.
3. Change pref to **Harmony conversation**. Load a Harmony URL. Confirm it renders as before.
4. Change pref back to **Codex session**, drag-drop a Codex `.jsonl` from local disk. Confirm it renders.

Expected: all three flows match the current production behavior.

- [ ] **Step 6: Commit.**

```bash
git add src/components/app/app.ts
git commit -m "feat(app): route loads through sessionSourceId preference"
```

---

## Task 13: Parse `&source=` URL query parameter

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 1: On app init, read `&source=` from the URL and override `sessionSourceId` if present and valid.**

Add to `connectedCallback` or the initial state logic:

```ts
private readSourceFromURL(): SessionSourceId | null {
  const params = new URL(window.location.href).searchParams;
  const raw = params.get('source');
  if (!raw) return null;
  const valid: SessionSourceId[] = [
    'codex', 'claude-code', 'gemini-cli', 'copilot-cli', 'opencode', 'cline'
  ];
  return valid.includes(raw as SessionSourceId) ? (raw as SessionSourceId) : null;
}
```

In `connectedCallback()`:

```ts
const urlSource = this.readSourceFromURL();
if (urlSource !== null) {
  this.sessionSourceId = urlSource;
}
```

- [ ] **Step 2: Smoke-test with a crafted URL.**

Open:
```
http://localhost:3000/?path=<codex-sample-url>&source=codex
```

Confirm it renders as a Codex session (the preference window should show "Codex session" selected).

Open without `&source`:
```
http://localhost:3000/?path=<harmony-sample-url>
```

Confirm it renders as a Harmony conversation (preference reset to Harmony or whatever was previously persisted).

Expected: both flows match.

- [ ] **Step 3: Commit.**

```bash
git add src/components/app/app.ts
git commit -m "feat(app): honor &source= URL query parameter"
```

---

## Task 14: Capture Claude Code fixtures

**Files:**
- Create: `tests/fixtures/claude-code/minimal-session.jsonl`
- Create: `tests/fixtures/claude-code/tool-use-session.jsonl`
- Create: `tests/fixtures/claude-code/thinking-session.jsonl`
- Create: `tests/fixtures/claude-code/edge-empty.jsonl`
- Create: `tests/fixtures/claude-code/edge-malformed.jsonl`

**Redaction rule:** every Claude Code fixture must have `cwd`, usernames in paths, git branch names, and any private code bodies replaced with obviously-fake tokens (`/tmp/demo`, `user`, `main`, `example-code`). No real project paths or content may be committed.

- [ ] **Step 1: Pick a real `~/.claude/projects/*.jsonl` file you authored.**

```bash
ls -l ~/.claude/projects | head -5
```

Copy one to a scratch location:

```bash
cp "$(find ~/.claude/projects -name '*.jsonl' | head -1)" /tmp/scratch-claude-session.jsonl
wc -l /tmp/scratch-claude-session.jsonl
```

- [ ] **Step 2: Hand-craft `minimal-session.jsonl`.**

Write exactly this content — it exercises the core user-text / assistant-text / summary path:

```jsonl
{"type":"summary","summary":"Demo session: say hi","leafUuid":"leaf-1"}
{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"demo","cwd":"/tmp/demo","version":"0.9.0","gitBranch":"main","timestamp":"2026-04-24T10:00:00Z","isSidechain":false,"message":{"role":"user","content":"Hi Claude"}}
{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"demo","timestamp":"2026-04-24T10:00:01Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"text","text":"Hello! How can I help?"}],"usage":{"input_tokens":10,"output_tokens":7},"stop_reason":"end_turn"}}
```

- [ ] **Step 3: Hand-craft `tool-use-session.jsonl`.**

```jsonl
{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"demo","cwd":"/tmp/demo","version":"0.9.0","gitBranch":"main","timestamp":"2026-04-24T10:00:00Z","message":{"role":"user","content":"List the files then edit README"}}
{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"demo","timestamp":"2026-04-24T10:00:01Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"tool_use","id":"tu1","name":"Bash","input":{"command":"ls","description":"list files"}}],"usage":{"input_tokens":12,"output_tokens":4}}}
{"type":"user","uuid":"u2","parentUuid":"a1","sessionId":"demo","timestamp":"2026-04-24T10:00:02Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu1","content":"README.md\nsrc\n","is_error":false}]}}
{"type":"assistant","uuid":"a2","parentUuid":"u2","sessionId":"demo","timestamp":"2026-04-24T10:00:03Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"tool_use","id":"tu2","name":"Edit","input":{"file_path":"/tmp/demo/README.md","old_string":"Hello","new_string":"Hello World"}}]}}
{"type":"user","uuid":"u3","parentUuid":"a2","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu2","content":"File edited","is_error":false}]}}
{"type":"assistant","uuid":"a3","parentUuid":"u3","sessionId":"demo","timestamp":"2026-04-24T10:00:05Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"tool_use","id":"tu3","name":"Write","input":{"file_path":"/tmp/demo/notes.md","content":"# Notes\n\nhello"}}]}}
{"type":"user","uuid":"u4","parentUuid":"a3","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu3","content":"File written","is_error":false}]}}
{"type":"assistant","uuid":"a4","parentUuid":"u4","sessionId":"demo","timestamp":"2026-04-24T10:00:06Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"tool_use","id":"tu4","name":"Grep","input":{"pattern":"hello","path":"/tmp/demo"}}]}}
{"type":"user","uuid":"u5","parentUuid":"a4","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu4","content":"README.md:1\nnotes.md:3\n","is_error":false}]}}
{"type":"assistant","uuid":"a5","parentUuid":"u5","sessionId":"demo","timestamp":"2026-04-24T10:00:07Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"text","text":"Done."}]}}
```

- [ ] **Step 4: Hand-craft `thinking-session.jsonl`.**

```jsonl
{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"demo","cwd":"/tmp/demo","version":"0.9.0","gitBranch":"main","timestamp":"2026-04-24T10:00:00Z","message":{"role":"user","content":"Think about it."}}
{"type":"assistant","uuid":"a1","parentUuid":"u1","sessionId":"demo","timestamp":"2026-04-24T10:00:01Z","message":{"role":"assistant","model":"claude-opus-4-7","content":[{"type":"thinking","thinking":"Let me reason through this step by step.","signature":"sig-1"},{"type":"text","text":"Here is the answer."}],"usage":{"input_tokens":20,"output_tokens":15}}}
```

- [ ] **Step 5: Create `edge-empty.jsonl`.**

```bash
: > tests/fixtures/claude-code/edge-empty.jsonl
```

- [ ] **Step 6: Create `edge-malformed.jsonl`.**

```jsonl
not a json line
{"type":"summary","summary":"ok","leafUuid":"l1"}
{truncated
{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"demo","message":{"role":"user","content":"hi"}}
```

- [ ] **Step 7: Scan for accidental leakage.**

```bash
grep -riE "$(whoami)|/Users/|/home/|ssh|apikey|token" tests/fixtures/claude-code/ || echo "clean"
```

Expected: prints "clean". If it prints any hits, redact and re-scan.

- [ ] **Step 8: Commit.**

```bash
git add tests/fixtures/claude-code/
git commit -m "test(claude-code): add redacted session fixtures"
```

---

## Task 15: Claude Code adapter — detection & skeleton

**Files:**
- Create: `tests/adapters/claude-code.test.ts`
- Create: `src/adapters/session/claude-code.ts`

- [ ] **Step 1: Write the failing test for `isClaudeCodeSessionJSONL`.**

```ts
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
});
```

- [ ] **Step 2: Run — expect fail (module doesn't exist).**

Run: `pnpm run test -- tests/adapters/claude-code.test.ts`
Expected: FAIL with "Cannot find module".

- [ ] **Step 3: Create `src/adapters/session/claude-code.ts` with the skeleton.**

```ts
import { config } from '../../config/config';
import type { Conversation, Message } from '../../types/harmony-types';
import { Role } from '../../types/harmony-types';
import type { SessionAdapter, SessionParseResult } from './types';

interface CCEntry {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  cwd?: string;
  version?: string;
  gitBranch?: string;
  timestamp?: string;
  isSidechain?: boolean;
  leafUuid?: string;
  summary?: string;
  message?: {
    role?: string;
    model?: string;
    content?: unknown;
    usage?: { input_tokens?: number; output_tokens?: number };
    stop_reason?: string;
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

const normalizeEntries = (raw: unknown[]): CCEntry[] => {
  const entries: CCEntry[] = [];
  for (const item of raw) {
    if (isRecord(item) && typeof item.type === 'string') {
      entries.push(item as CCEntry);
    }
  }
  return entries;
};

export const isClaudeCodeSessionJSONL = (raw: unknown[]): boolean => {
  const entries = normalizeEntries(raw);
  if (entries.length === 0) return false;
  // Distinctive marker set: claude-code entries carry uuid + sessionId, or
  // are summary entries with a leafUuid.
  const hits = entries.filter(
    e =>
      (e.type === 'user' || e.type === 'assistant') &&
        typeof e.uuid === 'string' &&
        typeof e.sessionId === 'string' ||
      (e.type === 'summary' && typeof e.leafUuid === 'string')
  ).length;
  return hits / entries.length >= 0.6;
};

export const parseClaudeCodeSession = (
  raw: unknown[]
): SessionParseResult | null => {
  const entries = normalizeEntries(raw);
  if (entries.length === 0) return null;
  if (!isClaudeCodeSessionJSONL(raw)) return null;

  const messages: Message[] = [];
  const firstNonSummary = entries.find(e => e.type !== 'summary');
  const sessionId = firstNonSummary?.sessionId ?? `claude-code-${Date.now()}`;

  // Summary entries
  const summaries = entries.filter(e => e.type === 'summary');
  if (summaries.length > 0) {
    const summaryText =
      `Session summary:\n` +
      summaries.map(s => `- ${s.summary ?? '(empty)'}`).join('\n') +
      (summaries.length > 1
        ? `\n(File contains ${summaries.length} branches; displaying all entries in file order.)`
        : '');
    messages.push({
      id: `${sessionId}-summary`,
      role: Role.System,
      name: 'claude-code',
      content: [{ text: summaryText }],
      metadata: {
        claude_code_entry_type: 'summary',
        claude_code_summaries: summaries
      }
    });
  }

  // Session header
  if (firstNonSummary) {
    const headerLines: string[] = ['claude-code session'];
    if (firstNonSummary.sessionId)
      headerLines.push(`id: ${firstNonSummary.sessionId}`);
    if (firstNonSummary.cwd) headerLines.push(`cwd: ${firstNonSummary.cwd}`);
    if (firstNonSummary.gitBranch)
      headerLines.push(`git: ${firstNonSummary.gitBranch}`);
    if (firstNonSummary.version)
      headerLines.push(`cli_version: ${firstNonSummary.version}`);
    const firstAssistantModel = entries.find(
      e => e.type === 'assistant' && e.message?.model
    )?.message?.model;
    if (firstAssistantModel) headerLines.push(`model: ${firstAssistantModel}`);

    messages.push({
      id: `${sessionId}-header`,
      role: Role.System,
      name: 'claude-code',
      content: [{ text: headerLines.join('\n') }],
      metadata: {
        claude_code_entry_type: 'session_header',
        claude_code_entry: firstNonSummary
      }
    });
  }

  // User + assistant entries (implemented in Task 16+)
  for (const entry of entries) {
    if (entry.type === 'user' && typeof entry.message?.content === 'string') {
      messages.push({
        id: `${sessionId}-${entry.uuid ?? messages.length}`,
        role: Role.User,
        content: [{ text: entry.message.content }],
        metadata: {
          claude_code_entry_type: 'user',
          claude_code_uuid: entry.uuid,
          claude_code_parent_uuid: entry.parentUuid
        }
      });
    } else if (entry.type === 'assistant' && Array.isArray(entry.message?.content)) {
      // Core: emit text blocks; other block types arrive in later tasks.
      for (const block of entry.message!.content as Record<string, unknown>[]) {
        if (block.type === 'text' && typeof block.text === 'string') {
          messages.push({
            id: `${sessionId}-${entry.uuid ?? messages.length}-text`,
            role: Role.Assistant,
            content: [{ text: block.text }],
            metadata: {
              claude_code_entry_type: 'assistant',
              claude_code_uuid: entry.uuid,
              claude_code_parent_uuid: entry.parentUuid
            }
          });
        }
      }
    }
  }

  const customLabels: string[][] = [
    ['Session', sessionId.slice(0, 8), sessionId, config.colors['blue-700']],
    ['Events', String(entries.length), 'JSONL line count', config.colors['green-700']]
  ];

  return {
    conversation: {
      id: sessionId,
      messages,
      metadata: {
        claude_code_entry_counts: { events: entries.length },
        'euphony-custom-labels': customLabels
      }
    },
    customLabels
  };
};

export const claudeCodeAdapter: SessionAdapter = {
  id: 'claude-code',
  label: 'Claude Code session',
  canHandle: isClaudeCodeSessionJSONL,
  parse: parseClaudeCodeSession
};
```

- [ ] **Step 4: Register the adapter.**

Edit `src/adapters/session/registry.ts`:

```ts
import type { SessionAdapter, SessionParseResult, SessionSourceId } from './types';
import { codexAdapter } from './codex';
import { claudeCodeAdapter } from './claude-code';

export const adapters: SessionAdapter[] = [codexAdapter, claudeCodeAdapter];
```

Edit `src/adapters/session/index.ts`:

```ts
export * from './types';
export * from './registry';
export * from './codex';
export * from './claude-code';
```

- [ ] **Step 5: Run the test.**

Run: `pnpm run test -- tests/adapters/claude-code.test.ts`
Expected: the detection + minimal parse tests pass.

- [ ] **Step 6: Commit.**

```bash
git add src/adapters/session/claude-code.ts src/adapters/session/registry.ts src/adapters/session/index.ts tests/adapters/claude-code.test.ts
git commit -m "feat(claude-code): detection + minimal parser"
```

---

## Task 16: Claude Code adapter — thinking blocks

**Files:**
- Modify: `src/adapters/session/claude-code.ts`
- Modify: `tests/adapters/claude-code.test.ts`

- [ ] **Step 1: Add failing test for thinking blocks.**

Append to `tests/adapters/claude-code.test.ts`:

```ts
it('maps thinking blocks to the analysis channel', () => {
  const result = parseClaudeCodeSession(loadFixture('thinking-session.jsonl'));
  expect(result).not.toBeNull();
  const thinking = result!.conversation.messages.find(m => m.channel === 'analysis');
  expect(thinking).toBeTruthy();
  expect(thinking!.role).toBe('assistant');
});
```

- [ ] **Step 2: Run — expect fail.**

Run: `pnpm run test -- tests/adapters/claude-code.test.ts`
Expected: the thinking test fails (no message has `channel === 'analysis'` yet).

- [ ] **Step 3: Implement.**

In `claude-code.ts`, inside the assistant block loop, add a branch for `thinking`:

```ts
if (block.type === 'thinking' && typeof block.thinking === 'string') {
  messages.push({
    id: `${sessionId}-${entry.uuid ?? messages.length}-thinking`,
    role: Role.Assistant,
    content: [{ text: block.thinking }],
    channel: 'analysis',
    metadata: {
      claude_code_entry_type: 'assistant',
      claude_code_block_type: 'thinking',
      claude_code_uuid: entry.uuid,
      claude_code_parent_uuid: entry.parentUuid
    }
  });
}
```

- [ ] **Step 4: Run — expect pass.**

Run: `pnpm run test -- tests/adapters/claude-code.test.ts`
Expected: all tests pass.

- [ ] **Step 5: Commit.**

```bash
git add src/adapters/session/claude-code.ts tests/adapters/claude-code.test.ts
git commit -m "feat(claude-code): render thinking blocks on analysis channel"
```

---

## Task 17: Claude Code adapter — Bash tool_use special case

**Files:**
- Modify: `src/adapters/session/claude-code.ts`
- Modify: `tests/adapters/claude-code.test.ts`

- [ ] **Step 1: Add failing test.**

```ts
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
```

- [ ] **Step 2: Run — expect fail.**

- [ ] **Step 3: Implement.**

In the assistant-block loop, add a `tool_use` branch:

```ts
if (block.type === 'tool_use' && typeof block.name === 'string') {
  const toolName = block.name;
  const input = (block.input ?? {}) as Record<string, unknown>;
  const blockId = typeof block.id === 'string' ? block.id : `${entry.uuid}-tu`;

  // Build a lookup so tool_result blocks can resolve recipient by tool_use_id
  toolUseIdToName.set(blockId, toolName);

  let codeText: string;
  let language: string;
  if (toolName === 'Bash' && typeof input.command === 'string') {
    codeText = input.command;
    language = 'bash';
  } else if (toolName === 'Edit') {
    codeText = buildUnifiedDiff(
      String(input.file_path ?? ''),
      String(input.old_string ?? ''),
      String(input.new_string ?? '')
    );
    language = 'diff';
  } else if (toolName === 'Write') {
    codeText = String(input.content ?? '');
    language = inferLanguageFromPath(String(input.file_path ?? ''));
  } else {
    codeText = JSON.stringify(input, null, 2);
    language = 'json';
  }

  messages.push({
    id: `${sessionId}-${blockId}-call`,
    role: Role.Tool,
    name: toolName,
    recipient: toolName,
    channel: 'call',
    content: [{ content_type: 'code', text: codeText, language }],
    metadata: {
      claude_code_entry_type: 'assistant',
      claude_code_block_type: 'tool_use',
      claude_code_tool: toolName,
      claude_code_tool_use_id: blockId,
      claude_code_uuid: entry.uuid
    }
  });
}
```

Add at the top of the `parseClaudeCodeSession` body:

```ts
const toolUseIdToName = new Map<string, string>();
```

Add helper functions (module scope):

```ts
const buildUnifiedDiff = (filePath: string, oldText: string, newText: string): string => {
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

const inferLanguageFromPath = (path: string): string => {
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
```

- [ ] **Step 4: Run — expect pass.**

- [ ] **Step 5: Commit.**

```bash
git add src/adapters/session/claude-code.ts tests/adapters/claude-code.test.ts
git commit -m "feat(claude-code): render Bash/Edit/Write tool_use blocks"
```

---

## Task 18: Claude Code adapter — Edit & Write snapshots

**Files:**
- Modify: `tests/adapters/claude-code.test.ts`

- [ ] **Step 1: Add snapshot-based tests verifying Edit produces a diff and Write produces inferred-language code.**

```ts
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
```

- [ ] **Step 2: Run — expect pass (tests validate Task 17's implementation).**

Run: `pnpm run test -- tests/adapters/claude-code.test.ts`
Expected: all pass.

- [ ] **Step 3: Commit.**

```bash
git add tests/adapters/claude-code.test.ts
git commit -m "test(claude-code): snapshot Edit/Write/Grep tool rendering"
```

---

## Task 19: Claude Code adapter — tool_result handling

**Files:**
- Modify: `src/adapters/session/claude-code.ts`
- Modify: `tests/adapters/claude-code.test.ts`

- [ ] **Step 1: Add failing test.**

```ts
it('renders tool_result blocks as Role.Tool on channel=output', () => {
  const result = parseClaudeCodeSession(loadFixture('tool-use-session.jsonl'));
  const outputs = result!.conversation.messages.filter(m => m.channel === 'output');
  expect(outputs.length).toBeGreaterThanOrEqual(4);
  // First output corresponds to the Bash call — recipient should be resolved
  expect(outputs[0].recipient).toBe('Bash');
  expect(outputs[0].role).toBe('tool');
});
```

- [ ] **Step 2: Run — expect fail (user entries with array content aren't handled yet).**

- [ ] **Step 3: Implement — in the main entry loop, replace the user-branch with:**

```ts
if (entry.type === 'user') {
  const content = entry.message?.content;
  if (typeof content === 'string') {
    if (content.trim() === '') continue;   // skip silent empty
    messages.push({
      id: `${sessionId}-${entry.uuid ?? messages.length}`,
      role: Role.User,
      content: [{ text: content }],
      metadata: {
        claude_code_entry_type: 'user',
        claude_code_uuid: entry.uuid,
        claude_code_parent_uuid: entry.parentUuid
      }
    });
    continue;
  }
  if (Array.isArray(content)) {
    for (const block of content as Record<string, unknown>[]) {
      if (block.type !== 'tool_result') continue;
      const useId = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
      const toolName = toolUseIdToName.get(useId) ?? 'tool';
      const bodyRaw = block.content;
      const outputText =
        typeof bodyRaw === 'string'
          ? bodyRaw
          : Array.isArray(bodyRaw)
            ? bodyRaw.map(b => (isRecord(b) && typeof b.text === 'string' ? b.text : '[non-text block]')).join('\n')
            : '[empty output]';
      messages.push({
        id: `${sessionId}-${useId || entry.uuid}-output`,
        role: Role.Tool,
        name: toolName,
        recipient: toolName,
        channel: 'output',
        content: [{ content_type: 'code', text: outputText, language: 'text' }],
        metadata: {
          claude_code_entry_type: 'user',
          claude_code_block_type: 'tool_result',
          claude_code_tool_use_id: useId,
          claude_code_is_error: Boolean(block.is_error),
          claude_code_uuid: entry.uuid,
          claude_code_parent_uuid: entry.parentUuid
        }
      });
    }
    continue;
  }
  // unknown content shape — skip silently
}
```

- [ ] **Step 4: Run — expect pass.**

- [ ] **Step 5: Commit.**

```bash
git add src/adapters/session/claude-code.ts tests/adapters/claude-code.test.ts
git commit -m "feat(claude-code): render tool_result as output messages"
```

---

## Task 20: Claude Code adapter — tokens label + malformed robustness

**Files:**
- Modify: `src/adapters/session/claude-code.ts`
- Modify: `tests/adapters/claude-code.test.ts`

- [ ] **Step 1: Add failing test for the `Tokens` custom label and for malformed input tolerance.**

```ts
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
```

- [ ] **Step 2: Run — expect fail (no Tokens label).**

- [ ] **Step 3: Implement token summing.**

In `parseClaudeCodeSession`, right before building `customLabels`:

```ts
let totalTokens = 0;
for (const e of entries) {
  if (e.type === 'assistant' && e.message?.usage) {
    totalTokens +=
      (e.message.usage.input_tokens ?? 0) +
      (e.message.usage.output_tokens ?? 0);
  }
}
```

Change `customLabels` to:

```ts
const customLabels: string[][] = [
  ['Session', sessionId.slice(0, 8), sessionId, config.colors['blue-700']],
  ['Events', String(entries.length), 'JSONL line count', config.colors['green-700']]
];
const firstAssistantModel2 = entries.find(
  e => e.type === 'assistant' && e.message?.model
)?.message?.model;
if (firstAssistantModel2) {
  customLabels.push(['Model', firstAssistantModel2, 'First observed assistant model', config.colors['purple-700']]);
}
if (firstNonSummary?.version) {
  customLabels.push(['CLI', firstNonSummary.version, 'Claude Code CLI version', config.colors['gray-700']]);
}
if (totalTokens > 0) {
  customLabels.push(['Tokens', String(totalTokens), 'Sum of input+output tokens across assistant entries', config.colors['orange-700']]);
}
```

(Confirm the color keys exist in `src/config/config.ts` — if `orange-700` is missing, substitute with an existing key like `red-700` or `yellow-700`.)

- [ ] **Step 4: Run — expect pass.**

- [ ] **Step 5: Commit.**

```bash
git add src/adapters/session/claude-code.ts tests/adapters/claude-code.test.ts
git commit -m "feat(claude-code): add Tokens label + tolerate malformed input"
```

---

## Task 21: End-to-end manual verification

**Files:**
- (none — manual)

- [ ] **Step 1: Start the dev server.**

```bash
pnpm run dev
```

- [ ] **Step 2: Grab a real Claude Code session and redact it in a scratch file.**

```bash
cp "$(find ~/.claude/projects -name '*.jsonl' | head -1)" /tmp/scratch-claude-session.jsonl
# Open in an editor, replace cwd values, usernames, private code snippets.
```

- [ ] **Step 3: In the Euphony UI, open Preferences → Session source → Claude Code session.**

- [ ] **Step 4: Use "Load local file" to load `/tmp/scratch-claude-session.jsonl`.**

Confirm visually:
- Summary header present (system message).
- User messages render as user.
- Assistant text renders as assistant.
- Thinking blocks collapse as an "analysis"-channel message.
- Bash tool_use shows up as a bash code block with channel "call", recipient "Bash".
- Edit tool_use shows a diff.
- Write tool_use shows code with inferred syntax.
- Other tools fall back to JSON.
- Custom labels across the top show: Session / Events / Model / CLI / Tokens.

- [ ] **Step 5: Switch pref to "Codex session" and reload the Codex sample URL. Confirm it still works as before the refactor.**

- [ ] **Step 6: Switch pref to "Harmony conversation" and load the Harmony sample URL from the README. Confirm it still renders.**

- [ ] **Step 7: No commit (manual step).**

---

## Task 22: README + CI

**Files:**
- Modify: `README.md`
- Modify: `.github/workflows/build.yml`

- [ ] **Step 1: Add a new "Supported Session Sources" section to the README.**

Under the existing "Features" table, add:

```markdown
## Supported Session Sources

Use the **Session source** selector in Preferences (or the `&source=` URL parameter) to tell Euphony how to parse a JSONL/JSON file:

| Source             | Status               | Notes                                                |
| ------------------ | -------------------- | ---------------------------------------------------- |
| Harmony (default)  | supported            | Existing Conversation / JSON auto-detection path.    |
| Codex              | supported            | Previously auto-detected; now explicit.              |
| Claude Code        | **new in this release** | `.jsonl` files under `~/.claude/projects/...`.    |
| Gemini CLI         | planned              | Coming in a future release.                          |
| Copilot CLI        | planned              | Coming in a future release.                          |
| OpenCode           | planned              | Coming in a future release.                          |
| Cline              | planned              | Coming in a future release.                          |

### Embedding a specific source

`<euphony-session source="claude-code" session-string="...">` renders a Claude Code session directly from a JSON/JSONL string.

`<euphony-codex>` is preserved as a backwards-compatible alias for `<euphony-session source="codex">`.
```

- [ ] **Step 2: Add `pnpm run test` to the CI workflow.**

Read `.github/workflows/build.yml`. After the step that runs `pnpm run build`, add:

```yaml
- name: Run tests
  run: pnpm run test
```

- [ ] **Step 3: Commit.**

```bash
git add README.md .github/workflows/build.yml
git commit -m "docs: add session source docs + wire tests into CI"
```

---

## Task 23: Final verification

**Files:**
- (none)

- [ ] **Step 1: Full build + test.**

```bash
pnpm run build
pnpm run build:library
pnpm run test
```

Expected: all pass.

- [ ] **Step 2: Lint.**

```bash
pnpm exec eslint 'src/**/*.ts' 'tests/**/*.ts'
```

Expected: no new errors. Fix any introduced by the refactor.

- [ ] **Step 3: Snapshot review.**

```bash
cat tests/adapters/__snapshots__/codex.test.ts.snap | head -80
```

Ensure the captured output is what you expect — role order, recipients, labels.

- [ ] **Step 4: Final smoke tests in browser (repeat Task 21 in production build).**

```bash
pnpm run build:github
python3 -m http.server -d ./dist
```

Open `http://localhost:8000` and repeat the three flows (Harmony / Codex / Claude Code).

- [ ] **Step 5: No commit (verification only).**

---

## Risks & Mitigations

| Risk                                                                | Mitigation                                                                             |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Codex port changes output somewhere subtle.                         | Task 4+5 capture a baseline snapshot of today's parser output before any port edit; CI guards it. |
| Claude Code fixture leaks user data.                                | Task 14 mandates redaction + includes a grep scan for common leak tokens.              |
| `color.orange-700` key missing from `src/config/config.ts`.         | Task 20 step 3 includes a fallback directive.                                          |
| `<euphony-codex>` shim breaks inheritance (Lit's `@customElement` double-registration). | Task 9 uses a plain subclass, not a second `@customElement` on the same DOM name. Smoke test in step 4 catches it. |
| Source-selection UX hidden inside Preferences is too obscure.       | README Task 22 documents the location; follow-on spec can promote it to a top-level selector without changing the adapter contract. |

## Handoff

After Task 23 passes, the framework is ready for the follow-on adapter specs (Gemini CLI, Copilot CLI, OpenCode, Cline). Each follow-on spec should:

1. Add a fixture under `tests/fixtures/<source>/`.
2. Write a new adapter file `src/adapters/session/<source>.ts` exporting `<source>Adapter: SessionAdapter`.
3. Register it in `src/adapters/session/registry.ts`.
4. Flip the corresponding `disabled: true` to `false` in the preference-window option list.
5. Update the README status table.
