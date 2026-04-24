# Gemini CLI & Copilot CLI Adapters — Design

**Status:** Draft
**Date:** 2026-04-25
**Scope:** Two new session adapters (`gemini-cli`, `copilot-cli`) shipped together in a single PR, reaching Claude Code parity. Reuses the adapter framework and UI wiring from the 2026-04-24 multi-source spec.

## Goal

Add `gemini-cli` and `copilot-cli` session adapters so Euphony can render sessions produced by the Gemini CLI and the GitHub Copilot agent CLI. Match the Claude Code adapter's bar: text messages, thinking/thoughts, and tool calls with per-tool rendering (Bash → bash code, Edit → diff, Write → inferred-language code, other → JSON). Flip the two "coming soon" menu entries to active.

## Non-Goals

- Auto-detect of source — manual selection only. The `canHandle` hook is populated so the future auto-detect spec can light both up.
- Tree/branch handling — linear file order for both.
- Rendering Copilot lifecycle events (`hook.start`/`hook.end`, `assistant.turn_start`/`turn_end`) — dropped as noise. Kept in conversation metadata as counts (`copilot_cli_dropped_known`, `copilot_cli_dropped_unknown`) so regressions in the event vocabulary stay visible.
- Image/attachment rendering, error styling, rich per-tool visualizations beyond the Bash/Edit/Write/JSON-fallback bar.
- Folder picking (e.g. browse `~/.gemini/tmp/*/chats/`) — single-file only, consistent with the current post-rollback state.
- Changes to the `SessionAdapter` contract, the `<euphony-session>` wrapper, or the load-menu routing — already in place.
- New element shims (no `<euphony-gemini>` / `<euphony-copilot>`) — those never existed, so there's no back-compat obligation.
- Preferences persistence for the selected source — stay on the per-click load flow settled in commit `cda1ff9`.

## Architecture

No framework change. The work is two new adapter files, two registry lines, two `index.ts` re-exports, and two "coming soon" flags flipped.

### Files

```
src/adapters/session/
  gemini-cli.ts            NEW
  copilot-cli.ts           NEW
  shared/tool-formatting.ts NEW (see "Shared helpers" below)
  claude-code.ts           modified to import from shared/
  registry.ts              add both new adapters
  index.ts                 add two re-exports
tests/adapters/
  gemini-cli.test.ts       NEW
  copilot-cli.test.ts      NEW
  registry.test.ts         two dispatch assertions added
tests/fixtures/
  gemini-cli/              NEW (sample + edge cases)
  copilot-cli/             NEW (sample + edge cases)
```

### Shared helpers

Claude Code's adapter currently defines `buildUnifiedDiff(filePath, oldText, newText)` and `inferLanguageFromPath(path)` as file-local helpers. Both are reused verbatim by the two new adapters. Small prerequisite:

- Move both helpers into `src/adapters/session/shared/tool-formatting.ts` as named exports.
- `claude-code.ts` imports from the new module. Existing Claude Code snapshots must not change — this is a pure relocation.
- `gemini-cli.ts` and `copilot-cli.ts` import from the same module.

This is the only framework-adjacent change in the spec. No contract change; no other adapter behavior change.

### Ingestion shape

The existing loader (`src/components/app/local-data-worker.ts:183`) tries `JSON.parse(sourceText)` first and, on success, wraps the whole result as `[wholeObject]`. Gemini's session file is a single JSON object with a `messages[]` array, so the adapter's `parse(raw: unknown[])` receives a length-1 array whose first element is the full session object. Copilot is JSONL and lands as one entry per line, just like Claude Code.

### Registry

```ts
export const adapters: SessionAdapter[] = [
  codexAdapter,
  claudeCodeAdapter,
  geminiCliAdapter,
  copilotCliAdapter,
];
```

## Gemini CLI Adapter

### Source shape

File: `~/.gemini/tmp/<projectSlug>/chats/session-<date>-<shortId>.json`. Single JSON object:

```ts
{
  sessionId: string;
  projectHash?: string;
  startTime?: string;
  lastUpdated?: string;
  messages: Array<GeminiEntry>;
}
```

Observed entry types: `info`, `user`, `gemini`.

- `info`: `{id, timestamp, type:"info", content: string}`.
- `user`: `{id, timestamp, type:"user", content: [{text: string}]}`.
- `gemini`: `{id, timestamp, type:"gemini", content: string, thoughts?: [{subject, description, timestamp}], tokens?: {input, output, cached, thoughts, tool, total}, model?: string, toolCalls?: GeminiToolCall[]}`.
- `GeminiToolCall`: `{id, name, args, result, status, timestamp, resultDisplay?, description?, displayName?}`. `result` is an array of `[{functionResponse: {id, name, response: {output: string}}}]`.

### Detection (`isGeminiCliSession`)

Returns `true` when `raw.length === 1` and `raw[0]` is a plain object with:
- `sessionId: string`, and
- `messages: unknown[]` where entries that are objects carry `type` in `{info, user, gemini}`.

`projectHash` / `startTime` are not required — older/variant schemas shouldn't fail detection.

### Parse strategy

If `messages` is empty, return `null`.

1. **Session header.** One `Role.System` message named `gemini-cli`:
   - `gemini-cli session`
   - `id: <sessionId>`
   - `project: <projectHash>` if present
   - `started: <startTime>` if present
   - `model: <first observed gemini model>` if any `gemini` entry carries one

2. **Per-entry mapping, file order:**

| Gemini `type` | Emit |
| --- | --- |
| `info` | `Role.System`, `channel: 'info'`, text = `content`. Empty content → skip. |
| `user` | `Role.User`, text = joined `content[*].text`. Empty → skip. |
| `gemini` | Flattened (see below). |

3. **Flattening a `gemini` entry.** Emit in order:
   - **Thoughts:** if `thoughts[]` non-empty, one `Role.Assistant`, `channel: 'analysis'` message with text:
     ```
     **<subject>**
     <description>
     ```
     joined with blank lines across all thoughts for that turn.
   - **Text:** if `content` is a non-empty string, one `Role.Assistant` text message.
   - **Tool calls:** for each `toolCalls[i]`, emit two messages:
     - A `Role.Tool`, `channel: 'call'`, `recipient: name` message rendered via the per-tool formatter (see "Per-tool formatting" below).
     - A `Role.Tool`, `channel: 'output'`, `recipient: name` message, output text extracted in this order:
       1. `result[0].functionResponse.response.output` (string).
       2. `resultDisplay` if it's a string, else `resultDisplay.summary` if present.
       3. `JSON.stringify(result)` if all else fails.
       4. `"[empty output]"` if none of the above yields text.
     - `status !== 'success'` is recorded in the output message's metadata only (no visual styling).

4. **Per-message metadata:** `gemini_cli_entry_type` (`info|user|gemini`), `gemini_cli_block_type` (`thoughts|text|tool_use|tool_result`), `gemini_cli_entry_id`, `gemini_cli_tool_call_id` on tool messages, `gemini_cli_tool_status` on tool-result messages.

5. **customLabels:** `Session`, `Model`, `Events` (= `messages.length`), `Tokens` (sum of `message.tokens.total` across `gemini` entries).

### Deliberately deferred

- Per-thought timestamps beyond storing them in metadata.
- `resultDisplay.files[]` structured rendering (used only as fallback text).
- Any special styling for `type:"info"` entries beyond the `channel: 'info'` tag.

## Per-tool formatting (shared by both adapters)

Applied inside each adapter to produce the `channel: 'call'` code block. `toolName` and `args` are the raw values from the source format. The mapping is intentionally loose — tool names vary by CLI version and MCP server — so the first-matching rule wins, and the default case (JSON) is a correct-and-readable fallback for anything unrecognized.

| Match on `toolName` | Output |
| --- | --- |
| Any of `bash`, `Bash`, `run_shell_command`, `execute_bash` | `language: 'bash'`, text = `args.command` (fallback: `JSON.stringify(args, null, 2)` if `command` missing). |
| Any of `edit`, `Edit`, `replace`, `str_replace` | `language: 'diff'`, text = `buildUnifiedDiff(args.file_path, args.old_string, args.new_string)`. |
| Any of `write`, `Write`, `write_file`, `create_file` | `language: inferLanguageFromPath(args.file_path)`, text = `args.content`. |
| anything else | `language: 'json'`, text = `JSON.stringify(args, null, 2)`. |

The match lists are heuristics confirmed against the `aew-test` fixtures in this spec; they're expected to grow as richer fixtures land. When a fixture introduces a tool that falls to the JSON default but deserves better rendering, the match list grows in a follow-up PR, not by changing the contract.

## Copilot CLI Adapter

### Source shape

File: `~/.copilot/session-state/<uuid>/events.jsonl`. One JSON object per line. Every event has `id: string`, `parentId?: string`, `timestamp: string`, `type: string`, `data: Record<string, unknown>`.

Observed event types (from the sample):
- `session.start`, `session.info`, `session.model_change`, `system.message`
- `user.message`, `assistant.message`, `assistant.turn_start`, `assistant.turn_end`
- `hook.start`, `hook.end`
- `tool.execution_start`, `tool.execution_complete`

### Detection (`isCopilotCliSession`)

Returns `true` when either:
- Any entry has `type === "session.start"` and `data.producer === "copilot-agent"`, OR
- At least 60% of entries are objects with string `type` whose first dotted segment is in `{session, assistant, user, tool, hook, system}` and which carry both `id` and `timestamp`.

### Parse strategy

Normalize: keep entries that are objects with a string `type`. Drop everything else silently. Return `null` if the resulting list is empty.

Maintain a `toolCallId → toolName` map populated from (a) `assistant.message.data.toolRequests[].toolCallId / name` and (b) `tool.execution_start.data.toolCallId / toolName` (defensive fallback).

1. **Session header.** Built from the first `session.start` event (or the first event with `data.sessionId`). One `Role.System`, name `copilot-cli`:
   - `copilot-cli session`
   - `id: <sessionId>`
   - `cwd: <data.context.cwd>`, `git: <data.context.branch>`, `commit: <data.context.headCommit.slice(0,7)>` when present
   - `cli: copilot-agent <data.copilotVersion>` when present
   - `model: <first observed model>` — from the first `session.model_change.data.newModel`, else first `assistant.message.data.model` if it exists

2. **Per-event mapping, file order:**

| Event `type` | Emit |
| --- | --- |
| `session.start`, `session.model_change`, `system.message` | Folded into header; not rendered separately. |
| `session.info` | `Role.System`, `channel: 'info'`, text = `data.message`. |
| `user.message` | `Role.User`, text = `data.content` (literal user input; `transformedContent` retained in metadata only). |
| `assistant.message` | One `Role.Assistant` text message from `data.content` if non-empty. Then for each `data.toolRequests[i]`: `Role.Tool`, `channel: 'call'`, `recipient: name`, rendered via the shared per-tool formatter. `toolCallId → name` recorded. |
| `assistant.turn_start`, `assistant.turn_end`, `hook.start`, `hook.end` | Dropped deliberately. Counted in `copilot_cli_dropped_known`. |
| *any other known-shape event whose `type` isn't in this table* | Silently dropped (forward-compat). Counted in `copilot_cli_dropped_unknown`. |
| `tool.execution_start` | Dropped when the `toolCallId` is already in the map (call was rendered from `assistant.message`). Otherwise, defensively emit the `Role.Tool`, `channel: 'call'` message from this event. |
| `tool.execution_complete` | `Role.Tool`, `channel: 'output'`, `recipient` from the map (fallback `"tool"`). Output text: `data.output` → `data.result` → `JSON.stringify(data)` → `"[empty output]"`. Error state (`data.status !== 'success'` or `data.error`) stored in metadata. |

3. **Per-message metadata:** `copilot_cli_event_type`, `copilot_cli_event_id`, `copilot_cli_parent_id`, `copilot_cli_tool_call_id` where applicable, `copilot_cli_error: boolean` on failed tool-result messages. On the conversation itself: `copilot_cli_dropped_known: number` and `copilot_cli_dropped_unknown: number`.

4. **customLabels:** `Session`, `Model`, `CLI` (copilotVersion), `Events` (= normalized-entry count, i.e. events that are objects with a string `type`; malformed JSON lines are silently dropped at normalize time and don't appear in any label). `Tokens` included only if the fixture surfaces usage data; omitted otherwise.

### Thinking support

Copilot's event vocabulary observed so far has no reasoning/thinking field. If one is discovered during implementation, it's emitted the same way Claude Code's `thinking` block is handled (`Role.Assistant`, `channel: 'analysis'`). If absent, no thinking messages — graceful degradation.

### Deliberately deferred

- `attachments[]` on `user.message`.
- `transformedContent` rendering (prompt-wrapped version; stored in metadata only).
- `hook.*` visualization.
- MCP-specific event surfacing beyond the generic `session.info` path.
- Finer-grained error styling on failed tool results.

## Load / UI Flow

No new UI code. The load menu already carries disabled "Gemini CLI" and "Copilot CLI" entries (added in the multi-source spec).

- Flip the `disabled` flag on both entries.
- Verify each entry's click handler dispatches `load` with the right `SessionSourceId`. Fix in-place if the binding was never wired.
- The file picker's `accept` attribute (`.json,.jsonl,application/json,application/x-ndjson,text/plain`) already covers both formats — no change.
- `<euphony-session source="gemini-cli" session-string="...">` and the copilot equivalent both work via the generic wrapper — no element-level change.
- Failure toast text ("Data is not a valid <label> session") reads `adapter.label`. Labels: `"Gemini CLI session"`, `"Copilot CLI session"`.
- No preferences persistence. Source is picked per-load, same as today's Claude Code flow.

## Testing

### Fixtures

```
tests/fixtures/
  gemini-cli/
    sample-session.json           redacted real session
    edge-empty.json               {sessionId:..., messages:[]}
    edge-malformed.jsonl          non-object lines + valid-looking non-Gemini shape
  copilot-cli/
    sample-session.jsonl          redacted real events.jsonl
    edge-empty.jsonl              single `session.start` line
    edge-malformed.jsonl          mix of valid events + garbage
```

### Redaction checklist

- `cwd`, `gitRoot`, project paths → `/workspace/sample-codebase`.
- `branch`, `headCommit`, installation IDs, user handles → `main`, 7-char dummy hash, `user`.
- Tool arguments/outputs referencing real filesystem content → scrub to a placeholder where they'd reveal anything private. The observed sample uses a workshop `aew-test` repo — low redaction cost.
- `sessionId` / entry UUIDs: keep as-is (random, non-identifying).
- Copilot `session.info` "Signed in successfully as …" → replace username.

Redaction is part of the implementation plan, not this spec.

### Per-adapter test cases

`tests/adapters/gemini-cli.test.ts` and `tests/adapters/copilot-cli.test.ts`. Each runs five cases:

1. **Shape snapshot** against `sample-session`. Inline-snapshot `result.conversation.messages.map(m => ({role, channel, recipient, preview: getPreview(m.content, 60)}))`. Captures role sequence, channel/recipient for tool calls, thinking placement, tool-output pairing.
2. **Tool-rendering snapshot** against `sample-session`. Pull only tool-call messages; inline-snapshot `(recipient, language, text)`. Locks Bash/Edit/Write/JSON-fallback formatting.
3. **`edge-empty`** → parser returns `null` without throwing.
4. **`edge-malformed`** → parser skips bad entries and returns a partial `Conversation` for valid ones (or `null` if nothing valid remains).
5. **Metadata sanity.** `customLabels` contains the expected entries (Session / Model / Events for both; plus Tokens for Gemini; plus CLI for Copilot) with non-empty values.

### Detector cross-check

In each adapter test, call the detector against: its own sample (expect `true`), the other new adapter's sample (expect `false`), and the existing Claude Code sample (expect `false`). Confirms detectors don't cross-match — important for the future auto-detect spec.

### Registry dispatch

Extend `tests/adapters/registry.test.ts` with:
- `parseSession('gemini-cli', raw)` dispatches to `geminiCliAdapter.parse`.
- `parseSession('copilot-cli', raw)` dispatches to `copilotCliAdapter.parse`.

Unknown-source handling is already covered.

### CI

Runs via the existing `pnpm run test` wired into `.github/workflows/build.yml` from the multi-source PR. No CI change.

## Build Sequence (commit order within the PR)

1. **Extract shared helpers.** Move `buildUnifiedDiff` and `inferLanguageFromPath` from `claude-code.ts` into `src/adapters/session/shared/tool-formatting.ts`. Claude Code imports from the new path. Existing Claude Code snapshot tests must not change.
2. **Gemini CLI fixtures.** Redact the real `aew-test` session; add `edge-empty.json` + `edge-malformed.jsonl`. No code change.
3. **Copilot CLI fixtures.** Redact the real `events.jsonl`; add edge fixtures.
4. **Gemini adapter.** `gemini-cli.ts` + `registry` + `index` + `gemini-cli.test.ts` green.
5. **Copilot adapter.** `copilot-cli.ts` + `registry` + `copilot-cli.test.ts` green.
6. **Detector cross-checks.** Extend `registry.test.ts` and each adapter test with the no-cross-match assertions.
7. **Menu wiring.** Flip both `disabled` flags. Manual browser verification against both redacted fixtures (golden path: click menu → pick file → render; edge: pick the wrong format for the menu entry and confirm the failure toast).
8. **Docs.** README: move `gemini-cli` and `copilot-cli` rows from "planned" to "supported"; add both to the `<euphony-session source="...">` example list. One-line-each additions to `docs/sessions/sources.md` if that file exists (from `553569c`).

Steps 1-6 are pure code + tests. Step 7 is the UX flip. Step 8 is doc-only.

## Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Gemini CLI schema drift between versions (inline `toolCalls[]` shape, `thoughts[]`). | Fixture tagged with the CLI version observed (`0.38.2` from the update banner in the sample). Parser tolerates missing optional fields. |
| Copilot CLI event vocabulary grows (new `hook.*` / `tool.*` subtypes). | Explicit `type` match on known events; unknown events silently skipped but counted in `copilot_cli_dropped_unknown`. A non-zero unknown count surfaces in the fixture snapshots so a new event type is immediately visible in PR review. |
| Redaction miss leaks user data into fixtures. | Reviewer spot-checks `cwd`, usernames, branches, file bodies before merge. Redaction checklist in the implementation plan. |
| `transformedContent` vs `content` ambiguity on Copilot `user.message`. | Spec picks `content` (literal user input); `transformedContent` kept in metadata. |
| Gemini `type:"info"` update-nag banners look like junk. | Rendered with `channel: 'info'` so they're visually distinct and easy to filter later. Not dropped — they're legitimate session history. |
| Single-object-wrapped-in-array ingestion quirk for Gemini trips a future loader refactor. | Detector explicitly asserts `raw.length === 1` with the session-object shape; a unit test pins that behavior. |
| Detector cross-matching (Gemini sample parses as Copilot or vice versa). | Explicit cross-check test per adapter. |
| Tool-call/tool-result pairing breaks if Copilot ever emits `tool.execution_complete` without a prior call. | `recipient` falls back to `"tool"` string; the `Role.Tool` `channel: 'output'` message still renders with the raw payload. |
| Relocating `buildUnifiedDiff` / `inferLanguageFromPath` changes Claude Code output by accident. | Step 1 of the build sequence is import-path only. Existing Claude Code snapshot tests must pass unchanged — if they don't, the relocation is wrong. |
| Tool-name heuristics (e.g. `bash` vs `Bash` vs `run_shell_command`) don't cover a future MCP tool's shell name. | JSON-fallback path still renders the call readably. Match list grows in a follow-up PR when a fixture surfaces the gap. |
