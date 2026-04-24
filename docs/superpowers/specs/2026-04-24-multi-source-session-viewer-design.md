# Multi-Source Session Viewer — Design

**Status:** Draft
**Date:** 2026-04-24
**Scope:** V1 = adapter framework + Claude Code adapter. Gemini CLI, Copilot CLI, OpenCode, and Cline adapters are deferred to follow-on specs.

## Goal

Extend Euphony so it can render session files from multiple agent CLIs, not just Codex. V1 adds an adapter framework and ships Claude Code as the first new adapter. The existing Codex path is ported onto the framework so the contract is validated against two real formats, not one.

## Non-Goals (V1)

- Gemini CLI, Copilot CLI, OpenCode, Cline adapters — each is its own follow-on spec that adds one adapter file + one registry entry.
- Auto-detect of session source — manual selection only in V1. The adapter contract carries a dormant `canHandle` hook the follow-on auto-detect spec will light up.
- Tree-aware rendering for Claude Code sessions (branch picker, sidechain switching). V1 renders entries in linear file order.
- Image content blocks, `is_error` styling, per-tool rich rendering beyond Bash / Edit / Write (Read summaries, Grep match counts, TodoWrite checklists, Task subagent headers, etc.).
- Folder / multi-file loading (e.g. picking a `~/.claude/projects/` directory and listing sessions). Single-file only.
- Token-usage visualization beyond the single `Tokens` custom label.

## Architecture

### Directory layout

```
src/adapters/session/
  types.ts        SessionAdapter interface + shared result types
  registry.ts     export const adapters: SessionAdapter[]; export parseSession()
  codex.ts        moved from src/utils/codex-session.ts, wrapped as an adapter
  claude-code.ts  new in V1
  index.ts        re-exports

src/components/session/
  session.ts      new <euphony-session> element (generic wrapper)
  session.css     copied/moved from src/components/codex/codex.css

src/components/codex/
  codex.ts        thin back-compat shim that re-exports <euphony-codex>
```

Only `codex` and `claude-code` ship in V1. The other four adapters each land in a follow-on spec as one additional file plus one registry entry.

### Adapter contract (`types.ts`)

```ts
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
  label: string;                        // shown in load menu, e.g. "Claude Code"
  canHandle?(raw: unknown[]): boolean;  // optional; unused in V1 (auto-detect deferred)
  parse(raw: unknown[]): SessionParseResult | null;
}
```

### Dispatcher (`registry.ts`)

```ts
export const adapters: SessionAdapter[] = [codexAdapter, claudeCodeAdapter];

export const parseSession = (
  sourceId: SessionSourceId,
  raw: unknown[]
): SessionParseResult | null =>
  adapters.find(a => a.id === sourceId)?.parse(raw) ?? null;
```

### Render wrapper

- New element `<euphony-session source="claude-code">` replaces `<euphony-codex>` internally. Its body is essentially today's `codex.ts` component with `parseCodexSession` replaced by the dispatcher.
- `<euphony-codex>` becomes a thin back-compat shim: a subclass that hard-codes `source="codex"` and forwards all attributes, properties, and methods to `<euphony-session>`. Every CSS variable, property, and method the README documents keeps working.
- `src/components/codex/codex.ts` re-exports from the new `src/components/session/` location so external bundlers that deep-imported it still resolve.

### App-level routing

- `DataType.CODEX` → `DataType.SESSION` (internal rename, format-agnostic).
- App state `codexSessionData: unknown[][]` → `sessionData: unknown[][]` + new `sessionSourceId: SessionSourceId`.
- The two `isCodexSessionJSONL(data)` routing checks in `app.ts` and `local-data-worker.ts` are replaced by "did the user pick a session source? if so, parse with it." In V1 this only fires when the user explicitly picks Codex or Claude Code in the source menu — the default Harmony-conversation path is unchanged.

## Claude Code Adapter — Parse Strategy

### Input shape

Each `.jsonl` line is one JSON object. Known `type` values:
- `summary` — auto-generated title, carries `leafUuid`.
- `user` — `content` is either a plain string (real user input) or an array of `tool_result` blocks (tool output Claude wraps in a user turn).
- `assistant` — `content` is an array of `text` / `thinking` / `tool_use` blocks.

### Mapping to `Message[]` (file order, linear)

1. **Summary entries.** If the file has any, combine them into a single prepended system message (`Session summary: …` followed by one line per summary). All raw summaries kept in conversation-level metadata.

2. **Session header.** Build a `Role.System` "claude-code session" message from the first entry's fields — `sessionId`, `cwd`, `gitBranch`, `version`, first observed `model`. Same shape as Codex's current header so `<euphony-conversation>` needs no changes.

3. **User entries.**
   - `content: string` → `Role.User` text message.
   - `content: tool_result[]` → one `Role.Tool` message per block, `channel: "output"`, `recipient` resolved via a `tool_use_id` → name map built from prior `tool_use` blocks. Mirrors Codex's `function_call_output` handling.
   - Empty-content user entries (compaction boundaries, etc.) are **skipped silently**.

4. **Assistant entries.** Iterate `message.content`:
   - `{type: "text", text}` → `Role.Assistant` text message.
   - `{type: "thinking", thinking}` → `Role.Assistant`, `channel: "analysis"` (same convention as Codex reasoning).
   - `{type: "tool_use", name, input}` → `Role.Tool`, `channel: "call"`, `recipient: name`, with:
     - `name === "Bash"` → code block, language `bash`, text = `input.command`.
     - `name === "Edit"` → use `src/utils/patch-preview.ts` to render a diff from `input.file_path`, `input.old_string`, `input.new_string`.
     - `name === "Write"` → code block with language inferred from `input.file_path` extension, text = `input.content` (full-file write — no diff needed).
     - anything else → JSON code block of the full `input` object.

5. **Per-message metadata.** Each emitted `Message` carries: `claude_code_entry_type`, `claude_code_entry` (full sanitized raw line), `claude_code_uuid`, `claude_code_parent_uuid`.

6. **`customLabels`.** Mirror Codex plus one addition:
   - `Session` — short session id.
   - `Model` — first model observed.
   - `CLI` — `version` field.
   - `Events` — line count.
   - `Tokens` — **included** for claude-code (sum of `usage.input_tokens + output_tokens` across assistant entries).

### Tree handling

V1 is linear: entries are emitted in file order, `parentUuid` is recorded in metadata but not used for routing. If multiple `leafUuid` summaries exist, the combined summary line notes that the file contains N branches and all are displayed in file order.

### Deliberately deferred

- Image blocks render as `[image]` placeholder text.
- `is_error: true` on `tool_result` is stored in metadata only, no visual styling.
- Rich per-tool rendering (Read summaries, Grep match counts, etc.) beyond Bash / Edit / Write.

## Load / UI Flow

### Source selection

A new **Session source** sub-menu in the existing load menu holds a persistent selection:

- Harmony conversation *(default)*
- Codex session
- Claude Code session
- Gemini CLI *(disabled, "coming soon")*
- Copilot CLI *(disabled, "coming soon")*
- OpenCode *(disabled, "coming soon")*
- Cline *(disabled, "coming soon")*

Disabled "coming soon" entries are **shown** (not hidden) so the roadmap is visible; each follow-on spec flips one entry's `disabled` flag.

### How the three existing load paths route

When the user invokes **Load from clipboard** / **Load local file** / **Load URL**:
- Source = **Harmony conversation** (default) → existing behavior unchanged: try `Conversation[]`, fall back to JSON viewer. Users who never open the source menu always get today's flow.
- Source = **Codex** or **Claude Code** → route the raw lines to `parseSession(sourceId, raw)`. If parse returns `null` or throws, show a toast `Data is not a valid <label> session` and stay on the previous view.

### Selection persistence

Selected source is stored in the existing preferences/localStorage bucket so the choice survives reloads. It resets to "Harmony conversation" when a URL `?path=` query loads without a source hint, so shared links to the public demo behave predictably for Harmony data.

### URL hint

The URL-loading path accepts `&source=<id>` (e.g. `?path=...&source=claude-code`) to carry format into shareable session links. **Included in V1.**

## Codex Port & Backwards Compatibility

### What moves

- `src/utils/codex-session.ts` → `src/adapters/session/codex.ts`, wrapped as:
  ```ts
  export const codexAdapter: SessionAdapter = {
    id: 'codex',
    label: 'Codex session',
    canHandle: isCodexSessionJSONL,
    parse: parseCodexSession
  };
  ```
- `isCodexSessionJSONL` and `parseCodexSession` remain named exports from the new location — internal call sites migrate via a path change only. The Codex parser body is **not** modified in this spec; it is a move + wrap, not a rewrite.

### Library surface (`src/euphony.ts`)

- `export * from './utils/codex-session'` → `export * from './adapters/session/codex'` (same symbols, new path).
- Add:
  ```ts
  export * from './adapters/session/types';
  export * from './adapters/session/registry';
  export * from './adapters/session/claude-code';
  ```
- Register both `<euphony-session>` and `<euphony-codex>` as custom elements.

### Breaking-change audit

| Public surface                                 | Status                     |
| ---------------------------------------------- | -------------------------- |
| `<euphony-codex>` element                      | Preserved via shim         |
| `parseCodexSession`, `isCodexSessionJSONL` JS  | Preserved, path changed    |
| README integration examples                    | All keep working           |

**Net: zero breaking changes to the documented public API.**

## Testing

### Tooling

**vitest.** Vite is already in the project; vitest reads the existing `vite.config.ts`. One new dev dependency. A `pnpm run test` script wired into `.github/workflows/build.yml` fails CI on snapshot mismatches.

### Layout

```
tests/
  fixtures/
    codex/
      minimal-session.jsonl   session_meta + user + assistant + tool_call + output
      rich-session.jsonl      reasoning, custom_tool_call, compacted
      edge-empty.jsonl
      edge-malformed.jsonl
    claude-code/
      minimal-session.jsonl   summary + user text + assistant text
      tool-use-session.jsonl  Bash + Edit + Write + Grep + tool_results
      thinking-session.jsonl  contains thinking blocks
      edge-empty.jsonl
      edge-malformed.jsonl
  adapters/
    codex.test.ts
    claude-code.test.ts
    registry.test.ts          dispatcher, unknown source, null parse
```

### Fixture sourcing

- Codex fixtures: hand-trimmed from the public sample at `huggingface.co/datasets/victor/codex-sample-session`.
- Claude Code fixtures: generated from the user's own `~/.claude/projects/` files. **Redaction is mandatory before check-in**: `cwd` paths, usernames, git branch names, and any code content that looks project-private. Fixture prep is part of the implementation plan, not this spec.

### Assertion style

Inline snapshots — expected output sits next to the test so diffs show in PR review without opening `.snap` files:

```ts
expect(result.conversation.messages.map(m => ({
  role: m.role,
  channel: m.channel,
  recipient: m.recipient,
  preview: getPreview(m.content, 60)
}))).toMatchInlineSnapshot(`[...]`);
```

### Per-adapter coverage

1. `minimal` fixture → shape snapshot (role sequence, channel/recipient for tool calls, label list, event count).
2. `rich` / `tool-use` fixture → snapshot including tool-call special-casing (Bash code block, Edit diff via patch-preview, thinking → analysis channel).
3. `edge-empty` → parser returns `null` (no throw).
4. `edge-malformed` → parser skips bad lines, returns a partial `Conversation` for the valid ones.
5. Metadata sanity check — `customLabels` contains Session / Model / CLI / Events (plus Tokens for claude-code) with non-empty values.

### Registry test

Parses fixtures through `parseSession(sourceId, raw)` and verifies the dispatcher selects the right adapter. Unknown source id returns `null` without throwing.

### Codex-port regression coverage

No separate regression test needed. Codex fixture snapshots are captured against **today's** parser before any port work begins (step 1 of the build sequence). If the port changes output in any way, CI fails.

## Build Sequence

Each step is a separate, merge-able PR.

1. **Scaffold & port (low-risk refactor).**
   - Create `src/adapters/session/{types,registry,index}.ts`.
   - Move `codex-session.ts` into the new location, wrap as `codexAdapter`.
   - Add vitest + `pnpm run test`.
   - Write Codex fixtures + snapshot tests **against the current parser output** — this captures the baseline before any other change.
2. **Rename & re-route app state.**
   - `DataType.CODEX` → `DataType.SESSION`, `codexSessionData` → `sessionData` + `sessionSourceId`.
   - Route through `parseSession(sourceId, raw)`.
   - Codex fixture tests still pass.
3. **Generic wrapper element.**
   - Build `<euphony-session>`.
   - Convert `<euphony-codex>` to a back-compat shim.
   - No visible change in the running app.
4. **Load menu — source selector.**
   - Add "Session source" sub-menu with persistent selection.
   - Wire clipboard / file / URL load paths to respect it.
   - Add disabled "coming soon" entries for the other four sources.
   - Parse `&source=` URL hint.
5. **Claude Code adapter.**
   - Implement `parseClaudeCodeSession` + `isClaudeCodeSessionJSONL`.
   - Register in `adapters`.
   - Add Claude Code fixtures + snapshot tests.
   - Manually verify full render in a browser against a real redacted session.
6. **Docs.**
   - Update README: new `<euphony-session>` element, new load-menu entry.
   - Roadmap section listing the four "coming soon" sources.
   - Note that `<euphony-codex>` keeps working unchanged.

Steps 1–3 are pure refactor + tests. Step 4 is the UI change most likely to need design review. Step 5 is the net-new parser work.

## Risks & Mitigations

| Risk                                                                                       | Mitigation                                                                                   |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Claude Code `.jsonl` format drifts between CLI versions.                                   | Fixtures tagged with the CLI version that produced them. Follow-on PRs add newer fixtures when format changes.       |
| Manual-only source selection frustrates users who expect "just drop a file and it works."  | Auto-detect is the next scheduled follow-on spec; the dormant `canHandle` hook is already in the contract. |
| Internal rename `DataType.CODEX` → `SESSION` missed in some call site.                     | TypeScript enum rename catches all usages at compile time; vitest snapshots guard runtime behavior. |
| External embedder relied on `src/utils/codex-session.ts` import path.                      | `src/euphony.ts` library export preserves the public names. Internal deep-imports to that file are not a supported public surface. |
| Claude Code fixtures leak user data.                                                       | Redaction checklist in the implementation plan; reviewer spot-checks `cwd`, usernames, branch names, code bodies before fixtures merge. |
