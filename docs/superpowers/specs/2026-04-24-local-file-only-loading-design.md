# Local-File-Only Loading — Design

**Status:** Draft
**Date:** 2026-04-24
**Depends on:** `feat/multi-source-session-viewer` branch (this spec's changes land on top of it)
**Scope:** Simplify Euphony to local-file-only input. Move session-source selection from Preferences into per-source load entries in the main menu. Remove the URL input bar, `?path=` query param, and `&source=` URL hint.

## Goal

Euphony currently supports three input modes — clipboard, local file, and public HTTP(S) URL — with session-source selection hidden inside Preferences. This spec removes URL loading entirely, drops the Preferences dropdown, and makes session-source selection explicit via per-source load entries in the main menu. The result: every load action in the UI is one click with an unambiguous source.

## Non-Goals

- Gemini CLI / Copilot CLI / OpenCode / Cline menu entries — each follow-on adapter spec adds its own menu entry when its adapter lands.
- Backend URL-fetch endpoint removal (`server/fastapi-main`). The frontend stops calling it, but the backend module stays on disk. Dedicated cleanup is a follow-on if desired.
- A "Load from URL…" menu replacement. Explicitly not wanted.
- Removal of the `VITE_EUPHONY_FRONTEND_ONLY` build flag. Retained as-is despite its shrinking relevance.

## Scope by Task Reference

Tasks 11, 12, 13 from the multi-source-session-viewer plan are partially or fully rolled back:
- **Task 11** (Preferences dropdown): fully rolled back.
- **Task 12** (source preference wiring): the *preference-bucket* wiring is rolled back; `sessionSourceId` state remains but is now set synchronously by each load action.
- **Task 13** (`&source=` URL query parsing): fully rolled back.

Tasks 1–10 and 14–22 stay as-is.

## Menu Layout

The load-related entries in the main `nightjar-menu` become:

```
Preferences
Load from clipboard           (Harmony default)
Load local file               (Harmony default)
Load Codex session            (opens file picker; sessionSourceId = 'codex')
Load Claude Code session      (opens file picker; sessionSourceId = 'claude-code')
Editor mode / Leave editor mode
Filter data
Code
```

**Removed:**
- `Load without cache` — cache-bypass was a URL-refetch concept; no URLs means no cache.

**Added:**
- `Load Codex session`
- `Load Claude Code session`

Each specific-source entry sets `this.sessionSourceId` synchronously, then triggers the same hidden `<input type="file">` that `Load local file` uses today. The four "coming soon" sources (Gemini / Copilot / OpenCode / Cline) are not added by this spec — each follow-on adapter spec adds its menu entry when the adapter lands.

Clipboard stays Harmony-only — session files are tens of thousands of JSONL lines; paste-from-clipboard isn't a realistic input for them.

## Header Cleanup

**Before** (app.ts template, around line 2349):
```
Euphony title  |  <sl-input URL bar>  |  Load button  |  download button  |  menu button
```

**After:**
```
Euphony title  |  download button  |  menu button
```

Removed:
- `<sl-input size="small" placeholder="Public JSON or JSONL URL">`
- `<button class="button-load">Load</button>`
- The `loadButtonClicked` method, its keyboard handler (Enter-to-load), and the `initURL` pre-fill logic.

The hidden `<input type="file" id="local-file-input">` stays — it's the file-picker target for `Load local file` and the two new specific-source entries.

## Source-State Simplification

`sessionSourceId: SessionSourceId | null` stays on the app class, but its semantics change:
- **Before:** persisted preference, read from localStorage on init, overridable via `&source=` URL param.
- **After:** transient state set synchronously by the load action that's running. `null` when the app starts. Set to the active source by `Load Codex session` / `Load Claude Code session`; reset to `null` by `Load from clipboard` and `Load local file` (Harmony flows).

**Removed:**
- `SESSION_SOURCE_STORAGE_KEY` constant + its export.
- All localStorage reads/writes for session source.
- `readSourceFromURL()` method and its call from `connectedCallback()`.
- The `?path=` URL query parameter reading in the app's initial state.
- All `loadData(…)` call sites that take `loadedURL` / `blobURL` as their primary input — every code path that started from a remote URL is removed from `app.ts`.
- The `_loadingSessionSource` transient field (its only purpose was URL-load routing).

**Kept:**
- `sessionSourceId` state.
- The `<euphony-session source=…>` render path in the template, which now reads `this.sessionSourceId ?? 'codex'` exactly as today. The Harmony path renders through `<euphony-conversation>` as before.

## Preference-Window Rollback

Revert Task 11 entirely in `src/components/preference-window/preference-window.ts`:
- Remove the `SESSION_SOURCE_OPTIONS` constant.
- Remove the `sessionSourcePref` state field and its initializer.
- Remove the `sessionSourceChanged` handler and the session-source `<select>` block from the render template.
- Remove the `SESSION_SOURCE_STORAGE_KEY` export.

In `src/components/app/app.ts`, remove the `@session-source-changed=…` listener on `<euphony-preference-window>` and the `sessionSourceChanged` method it dispatched to.

## URL-Query Rollback (Task 13)

In `src/components/app/app.ts`:
- Remove `readSourceFromURL()`.
- Remove the URL-source override in `connectedCallback()`. If `connectedCallback()` has nothing left but `super.connectedCallback()`, remove the whole method.
- Remove any remaining `new URL(window.location.href).searchParams.get(...)` calls related to `path` or `source`.

## Backend + API-Manager Scope

Out of scope for removal:
- `server/fastapi-main` — the FastAPI server's `/api/jsonl` endpoint and its URL-fetch logic.
- `src/utils/api-manager.ts` URL-fetch methods (`getJSONL({ blobURL, … })`, etc.).

Both become unreachable from the UI but stay compiled and in the library export surface. A follow-on spec can trim them if desired. Rationale: the backend is already flagged as local-dev-only (SSRF risk on public hosting), so its unused-ness is not a user-visible regression.

## README Updates

Every current demo link breaks when URL loading is removed. The README must be updated to reflect the local-file-only reality:

**Removed:**
- The table of demo links immediately under the hero image (`🎵 Euphony Demo`, `💬 Harmony Chat Example`, `🤖 Codex Session Example`) — all three use `?path=`.
- The "Frontend-only and Backend-assisted Modes" section body — most of it was about URL fetching.
- The `&source=` URL parameter mention in the "Supported Session Sources" section (from Task 22).
- "public HTTP(S) JSON/JSONL URLs" from the Flexible-loading row in the Features table.

**Updated:**
- "Get Started" → remove the option-1 reference to "loading from URLs". Option 1 becomes "Load local files via the main menu."
- Replace the removed modes section with a one-sentence note: "Euphony loads local files only; the optional FastAPI backend is retained for compatibility but is not used by the current UI."

**Kept:**
- The hero image + homepage link.
- All Web Component API docs (`<euphony-session>`, `<euphony-codex>`, the `session-string` property, CSS variable customization). These don't depend on URL loading.
- The "Supported Session Sources" table (minus the `&source=` bullet).

## File Touch List (Rough)

Modified:
- `src/components/app/app.ts` — menu items, header template, source-state simplification, connectedCallback cleanup.
- `src/components/app/local-data-worker.ts` — minor: remove the `sessionSourceId` echo in worker response if it's only used by the URL-load path. Keep the session-dataType branch.
- `src/components/preference-window/preference-window.ts` — Task 11 rollback.
- `src/components/menu/menu.ts` — no change expected (flat menu supports the new entries natively).
- `src/components/session/session.ts` — no change expected.
- `src/adapters/session/*` — no change.
- `README.md` — demo links, modes section, features table row.

No deletions of files.

## Build Sequence (for the Plan)

1. **Menu + file-picker routing.** Add the two new menu entries (`Load Codex session`, `Load Claude Code session`). Wire them to set `sessionSourceId` + trigger the file picker. Update `Load from clipboard` / `Load local file` to null out `sessionSourceId`. Remove `Load without cache`. Smoke test: each of the four load entries picks a file and renders with the right source.
2. **Header cleanup.** Remove the `<sl-input>`, `Load` button, and their handlers (`loadButtonClicked`, Enter-key handler). Check the header layout still looks right at 1280/375 widths.
3. **Remove URL-load code paths.** Prune `?path=` reading from init state, remove `loadData` URL branches, remove `_loadingSessionSource` field, remove `readSourceFromURL` and `connectedCallback` URL override.
4. **Roll back Preferences source UI (Task 11/12 reversal).** Remove the dropdown, `SESSION_SOURCE_OPTIONS`, `sessionSourcePref`, `sessionSourceChanged`, and the `@session-source-changed` listener in `app.ts`.
5. **README rewrite.** Remove demo links, trim the modes section, update the Supported Session Sources table. Sanity-check every in-README link still resolves.
6. **Final verification.** `pnpm run build`, `pnpm run build:library`, `pnpm run test`, `pnpm exec eslint`. All green. Browser smoke: each load entry renders its source correctly, no orphaned UI.

Each step is a standalone commit.

## Risks & Mitigations

| Risk                                                                                   | Mitigation                                                                                |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Existing demo links in the wild (blog posts, tweets, docs) break silently.             | README front-loads the local-file-only change in its first paragraph. Release notes highlight it.  |
| Users miss the source selector after it moves from Preferences → menu.                 | The menu entry wording (`Load Codex session`, `Load Claude Code session`) is self-explanatory and uses the same copy as the old Preferences dropdown. |
| `sessionSourceId` transient semantics confuse future adapter authors expecting persistence. | Inline comment at the state-field declaration documents the transient contract. |
| Backend URL-fetch code becomes silently dead.                                          | One-sentence note in README + acknowledged in this spec; cleanup is a follow-on.          |
| Removing `Load without cache` surprises power users who relied on it.                  | Acceptable — the entry only ever controlled URL-fetch caching, and URL loading is gone.   |
