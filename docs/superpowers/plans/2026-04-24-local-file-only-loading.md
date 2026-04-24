# Local-File-Only Loading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Euphony's URL-loading UX with per-source main-menu entries, removing the URL input bar, `?path=` query param, `&source=` hint, and Preferences source dropdown. The viewer ends up local-file + clipboard only, with session-source selection explicit via menu actions.

**Architecture:** The adapter framework from the prior branch stays untouched — only the entry points change. The main `nightjar-menu` gains `Load Codex session` and `Load Claude Code session` entries that set `sessionSourceId` synchronously and trigger the existing hidden `<input type="file">`. All URL-fetching call sites are removed from `app.ts`; `APIManager` stays in the library export surface but has no UI caller. Preferences window reverts to its pre-Task-11 shape. Feature flags and backend endpoints are not touched.

**Tech Stack:** Lit 3, TypeScript, Vite 7, vitest, pnpm. Base branch: `feat/multi-source-session-viewer`.

**Spec:** `docs/superpowers/specs/2026-04-24-local-file-only-loading-design.md`

---

## File Structure

No files are created or deleted. All changes are modifications to existing files.

**Modified:**
- `src/components/app/app.ts` — menu items, menu handler, header template, `initData` URL branch, `connectedCallback`, `readSourceFromURL`, `sessionSourceChanged`, `_loadingSessionSource`, `loadData`, `loadButtonClicked`, `updatePageNumber` URL branch, `searchWindowQuerySubmitted`, `resetFilter`, module globals (`blobPath`, `initURL`, `noCacheBlobPaths`, URL param reads).
- `src/components/preference-window/preference-window.ts` — remove Task 11 additions (session source dropdown, `SESSION_SOURCE_STORAGE_KEY`, `SESSION_SOURCE_OPTIONS`, `sessionSourcePref`, `sessionSourceChanged`, `SessionSourceId` import).
- `README.md` — demo link table, Flexible-loading row, Supported Session Sources `&source=` mention, Frontend-only/Backend-assisted section.

---

## Task 1: Add per-source menu entries + remove obsolete ones

**Files:**
- Modify: `src/components/app/app.ts`

This task only updates the menu's static data and the `MenuItems` union. Wiring the new entries to actual behavior is Task 2.

- [ ] **Step 1: Update the `MenuItems` union type (app.ts:82-90).**

Current:
```ts
type MenuItems =
  | 'Load without cache'
  | 'Load from clipboard'
  | 'Load local file'
  | 'Editor mode'
  | 'Leave editor mode'
  | 'Filter data'
  | 'Preferences'
  | 'Code';
```

Change to:
```ts
type MenuItems =
  | 'Load from clipboard'
  | 'Load local file'
  | 'Load Codex session'
  | 'Load Claude Code session'
  | 'Editor mode'
  | 'Leave editor mode'
  | 'Preferences'
  | 'Code';
```

Removed: `'Load without cache'`, `'Filter data'`. Added: `'Load Codex session'`, `'Load Claude Code session'`.

- [ ] **Step 2: Update the `menuItems` array in the render template (app.ts:2438-2471).**

Current (within the `<nightjar-menu .menuItems=${[ ... ]}>` array):
```ts
{ name: 'Preferences',        icon: iconSetting },
{ name: 'Load without cache', icon: iconCache },
{ name: 'Load from clipboard', icon: iconClipboard },
{ name: 'Load local file',    icon: iconLaptop },
{ name: this.isEditorMode ? 'Leave editor mode' : 'Editor mode', icon: iconEdit },
{ name: 'Filter data',        icon: iconFilter },
{ name: 'Code',               icon: iconCode }
```

Change to:
```ts
{ name: 'Preferences',            icon: iconSetting },
{ name: 'Load from clipboard',    icon: iconClipboard },
{ name: 'Load local file',        icon: iconLaptop },
{ name: 'Load Codex session',     icon: iconLaptop },
{ name: 'Load Claude Code session', icon: iconLaptop },
{ name: this.isEditorMode ? 'Leave editor mode' : 'Editor mode', icon: iconEdit },
{ name: 'Code',                   icon: iconCode }
```

All specific-source entries reuse `iconLaptop` (same icon as `Load local file`) — no new SVGs. `Load without cache` and `Filter data` rows are deleted.

- [ ] **Step 3: Build to ensure the menu still compiles.**

Run: `pnpm run build`
Expected: compile passes. TypeScript will flag that the `'Load without cache'` and `'Filter data'` cases in `menuItemClicked` reference removed union members — that's Task 2's problem.

If the build fails ONLY on those two cases, proceed to Task 2 without committing yet. Otherwise, report BLOCKED.

- [ ] **Step 4: Do NOT commit yet — Task 2 finishes the menu wiring.**

---

## Task 2: Wire menu-entry handlers

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 1: Update `menuItemClicked` (app.ts:831-914).**

Replace the existing switch body. Remove the `'Load without cache'` and `'Filter data'` cases. Add the two specific-source cases. The resulting `menuItemClicked` method should be:

```ts
menuItemClicked(e: CustomEvent<MenuItems>) {
  switch (e.detail) {
    case 'Preferences': {
      this.showPreferenceWindow = true;
      break;
    }
    case 'Load from clipboard': {
      this.sessionSourceId = null;
      this.isLoadingData = true;
      navigator.clipboard.readText().then(
        async clipText => {
          await this.loadDataFromText(clipText, 'clipboard');
        },
        (err: unknown) => {
          console.error('Failed to read clipboard contents: ', err);
          this.isLoadingData = false;
        }
      );
      break;
    }
    case 'Load local file': {
      this.sessionSourceId = null;
      this.localFileInputElement?.click();
      break;
    }
    case 'Load Codex session': {
      this.sessionSourceId = 'codex';
      this.localFileInputElement?.click();
      break;
    }
    case 'Load Claude Code session': {
      this.sessionSourceId = 'claude-code';
      this.localFileInputElement?.click();
      break;
    }
    case 'Editor mode': {
      this.confirmDialogComponent?.show(
        {
          header: 'No pagination in editor mode',
          message:
            'Editor mode will display all conversations in the JSONL file ' +
            'on a single page, which may cause your browser to slow down ' +
            'or crash if there are too many conversations loaded ' +
            '(e.g., >500).',
          yesButtonText: 'I understand, enter',
          actionKey: 'editor-mode'
        },
        () => {
          const currentUrl = new URL(window.location.href);
          currentUrl.searchParams.set('editor', 'true');
          currentUrl.searchParams.set('page', '1');
          window.location.href = currentUrl.toString();
        }
      );
      break;
    }
    case 'Leave editor mode': {
      this.confirmDialogComponent?.show(
        {
          header: 'Download the edited JSONL file',
          message:
            'Make sure you have downloaded the edited JSONL file before ' +
            'leaving editor mode. Otherwise, you will lose all your changes.',
          yesButtonText: 'Okay',
          actionKey: 'leave-editor-mode'
        },
        () => {
          const currentUrl = new URL(window.location.href);
          currentUrl.searchParams.delete('editor');
          currentUrl.searchParams.delete('page');
          window.location.href = currentUrl.toString();
        }
      );
      break;
    }
    case 'Code': {
      window.open('https://github.com/openai/euphony', '_blank');
      break;
    }
    default: {
      console.error('Unknown menu item clicked', e.detail);
      break;
    }
  }
}
```

Key behavioral changes:
- `Load from clipboard` and `Load local file` now set `this.sessionSourceId = null` before their existing action — ensures Harmony flow even if the user previously loaded a specific source.
- Two new cases for `Load Codex session` and `Load Claude Code session` set the source then trigger the hidden file input.
- `'Load without cache'` and `'Filter data'` cases are entirely gone.

- [ ] **Step 2: Build.**

Run: `pnpm run build`
Expected: passes cleanly — no unreachable union members, no unhandled cases.

- [ ] **Step 3: Run tests (no direct test coverage of the menu, but verify no regression).**

Run: `pnpm run test`
Expected: 19/19 pass.

- [ ] **Step 4: Commit Tasks 1 + 2 together.**

```bash
git add src/components/app/app.ts
git commit -m "feat(menu): per-source load entries, remove cache/filter items"
```

---

## Task 3: Remove URL input bar + Load button from header

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 1: Delete the `<sl-input>` URL bar and the `<button class="button-load">` from the header template (app.ts:2349-2396).**

Current block:
```ts
<div class="header">
  <a class="name" href="./"
    >${this.isEditorMode ? 'Euphony Editor' : 'Euphony'}</a
  >
  <input
    id="local-file-input"
    type="file"
    accept=".json,.jsonl,application/json,application/x-ndjson,text/plain"
    hidden
    @change=${(e: Event) => {
      this.localFileInputChanged(e);
    }}
  />
  <sl-input
    size="small"
    placeholder="Public JSON or JSONL URL"
    value=${initURL}
    clearable
    spellcheck="false"
    @keydown=${(e: KeyboardEvent) => {
      // Avoid triggering the page navigation when pressing arrow keys
      e.stopPropagation();

      const target = e.target as HTMLElement | null;
      // Load the page when pressing enter
      if (e.key === 'Enter') {
        this.loadButtonClicked().then(
          () => {
            target?.blur();
          },
          () => {}
        );
      }
    }}
  >
  </sl-input>

  <button
    class="button-load"
    @click=${() => {
      this.loadButtonClicked().then(
        () => {},
        () => {}
      );
    }}
  >
    Load
  </button>

  ${downloadButtonTemplate}

  <button
    class="button button-menu"
    ...
```

Replace with (keep the hidden `<input type="file">`, drop the `<sl-input>` and `<button class="button-load">`):
```ts
<div class="header">
  <a class="name" href="./"
    >${this.isEditorMode ? 'Euphony Editor' : 'Euphony'}</a
  >
  <input
    id="local-file-input"
    type="file"
    accept=".json,.jsonl,application/json,application/x-ndjson,text/plain"
    hidden
    @change=${(e: Event) => {
      this.localFileInputChanged(e);
    }}
  />

  ${downloadButtonTemplate}

  <button
    class="button button-menu"
    ...
```

Do NOT modify the button-menu block.

- [ ] **Step 2: Delete the `loadButtonClicked` method.**

Search for `async loadButtonClicked` (around app.ts:563). Delete the entire method body — roughly 60 lines from `async loadButtonClicked(...)` to its closing `}`. It's called from the template block you just deleted and from the removed `'Load without cache'` menu case (which was already deleted in Task 1). No other callers remain.

Verification after deletion:
```bash
grep -c 'loadButtonClicked' src/components/app/app.ts
```
Expected: 0.

- [ ] **Step 3: Verify the header still renders (no dangling references).**

Run: `pnpm run build`
Expected: passes. If it fails with "initURL is not defined" or similar, those are handled in Task 4 — don't chase them here; proceed to Task 4.

- [ ] **Step 4: Commit once Task 4's removals make the build green.**

(Hold — commit after Task 4.)

---

## Task 4: Remove URL-loading code paths

**Files:**
- Modify: `src/components/app/app.ts`

This task prunes every URL-fetching path in `app.ts`. It's the largest task in the plan. Do steps in order and keep the build broken until the final verification — multiple deletions cross-reference each other.

- [ ] **Step 1: Delete the URL-related module-scope globals (app.ts:105-123).**

Current:
```ts
let initURL = '';

// Check if the URL has query parameters
const urlParams = new URLSearchParams(window.location.search);
let blobPath = urlParams.get('path');

// User can set the index by url hash (e.g., #conversation-12) or url parameter
// (e.g., ?index=12). URL parameter is preferred because it can be sent to the
// server, but internally we use url hash for the scroll.
let conversationIndex = urlParams.get('index');
let urlHash = window.location.hash;
const messageIndexString: string | null = urlParams.get('subindex');
const messageIndex: number | null = messageIndexString
  ? parseInt(messageIndexString)
  : null;
if (conversationIndex !== null) {
  urlHash = `#conversation-${conversationIndex}`;
  window.location.hash = urlHash;
}
```

Replace with (keep `urlParams`, `conversationIndex`, `urlHash`, `messageIndex` — those are used by hash-based scroll; drop `initURL`, `blobPath`):
```ts
const urlParams = new URLSearchParams(window.location.search);

// User can set the index by url hash (e.g., #conversation-12) or url parameter
// (e.g., ?index=12).
let conversationIndex = urlParams.get('index');
let urlHash = window.location.hash;
const messageIndexString: string | null = urlParams.get('subindex');
const messageIndex: number | null = messageIndexString
  ? parseInt(messageIndexString)
  : null;
if (conversationIndex !== null) {
  urlHash = `#conversation-${conversationIndex}`;
  window.location.hash = urlHash;
}
```

- [ ] **Step 2: Delete the `noCacheBlobPaths` state field (app.ts:234).**

Find:
```ts
noCacheBlobPaths = new Set<string>();
```
Delete the line.

- [ ] **Step 3: Simplify `initData` (app.ts:474-554) to always load the demo data.**

Current `initData` branches on `blobPath`. With `blobPath` gone, only the demo-data branch is reachable. Replace the method body with:

```ts
async initData() {
  this.isLoadingData = true;

  if (conversationIndex !== null) {
    const conversationIndexNumber = parseInt(conversationIndex);
    this.curPage =
      Math.floor(conversationIndexNumber / this.itemsPerPage) + 1;
  }

  // User doesn't provide a JSON path in the URL (URL loading is not
  // supported anymore), we use default demo data.
  const response = await fetch('examples/euphony-convo-100.jsonl');
  const responseText = await response.text();
  const conversationList: string[] = responseText
    .split('\n')
    .filter(d => d !== '');

  this.dataType = DataType.CONVERSATION;
  this.allConversationData = conversationList.map(item => {
    const parsed = parseConversationJSONString(item);
    if (parsed === null) {
      throw new Error('Failed to parse conversation JSON string');
    }
    return parsed;
  });

  if (this.isEditorMode) {
    this.selectedConversationIDs = new Set();
    for (let i = 0; i < conversationList.length; i++) {
      this.selectedConversationIDs.add(i);
    }
  }

  this._totalConversationSize = this.allConversationData.length;

  if (this.curPage > this.totalPageNum) {
    console.error('The conversation index is out of bound.');
    this.curPage = 1;
  }

  this.conversationData = this.allConversationData.slice(
    (this.curPage - 1) * this.itemsPerPage,
    this.curPage * this.itemsPerPage
  );
  this.isLoadingData = false;

  if (urlHash !== '' && messageIndex !== null) {
    await this.allChildrenUpdateComplete();
    this.scrollToMessage(urlHash, messageIndex);
  } else if (urlHash !== '') {
    await this.allChildrenUpdateComplete();
    this.scrollToConversation(urlHash);
  }
}
```

- [ ] **Step 4: Simplify `updatePageNumber` (app.ts:695-735) to always slice locally.**

Current body has two branches on `blobPath`. Replace the whole method with:

```ts
async updatePageNumber(newPageNumber: number, scrollToTop: boolean) {
  this.curPage = newPageNumber;
  this.resetHash();

  this.conversationData = this.allConversationData.slice(
    (this.curPage - 1) * this.itemsPerPage,
    this.curPage * this.itemsPerPage
  );

  if (scrollToTop) {
    this.scrollToTop(0);
  }

  this.urlManager.updateURL();
}
```

Note: stays `async` because the method signature has callers expecting a Promise (e.g., `pageClicked` does `.then(...)`).

- [ ] **Step 5: Delete `searchWindowQuerySubmitted` (app.ts:1035-1065) and `resetFilter` (app.ts:1754-1781) entirely.**

Both throw when `blobPath === null`, and `blobPath` no longer exists. They were called from the `Filter data` menu case (removed) and the search window. The search window itself stays wired in the template — without these handlers it becomes a no-op, which is fine (it is also no longer reachable since the menu entry is gone).

Verification after deletion:
```bash
grep -c 'searchWindowQuerySubmitted\|resetFilter' src/components/app/app.ts
```
Expected: 0 matches for both (except possibly template event handlers — see Step 6).

- [ ] **Step 6: Remove event listeners that referenced the deleted handlers.**

Search the template for `@search-window-query-submitted` and `@reset-filter` listener attributes:
```bash
grep -n '@search-window-query-submitted\|@reset-filter\|@filter-reset\|@search-submitted' src/components/app/app.ts
```
For every match, delete the listener attribute (keep the component that hosted it). Typical form:
```ts
@search-window-query-submitted=${(e: CustomEvent<string>) => this.searchWindowQuerySubmitted(e)}
```
just delete the whole `@...=${...}` attribute line. Same for `@reset-filter` / `@filter-reset`.

- [ ] **Step 7: Delete the `loadData` method entirely (app.ts:1530–~1750).**

Find the method `loadData = async ({ ... })`. After Tasks 1–6 it should have zero remaining callers. Verify:
```bash
grep -n 'this\.loadData(\|\.loadData(' src/components/app/app.ts
```
Expected: 0 matches. If any caller remains, TRACE it back — it's almost certainly another URL-load path I missed; remove it.

Delete the whole `loadData = async ({ ... }) => { ... };` arrow-method assignment.

- [ ] **Step 8: Delete the `_loadingSessionSource` field (app.ts:153).**

```ts
_loadingSessionSource: SessionSourceId | null = null;
```
Delete the line. Its only reader was `loadData` (deleted) and the URL-load branch (deleted).

- [ ] **Step 9: Clean up dead `blobPath` / `noCacheBlobPaths` references.**

```bash
grep -n 'blobPath\|noCacheBlobPaths' src/components/app/app.ts
```
Expected remaining: a few lingering usages (e.g., inside the download button template, the share-URL builder, editor-mode save handler). For each:
- If the reference is `blobPath ?? undefined` — replace with `undefined`.
- If the reference is `blobPath !== null ? X : Y` — keep only `Y` (the local-data branch).
- If the reference is `this.urlManager.getShareURL(curID, blobPath)` — replace the second arg with `null` (urlManager signature accepts `string | null`).
- If the reference is `blobPath.split(...)` — replace with `'conversation.jsonl'` as the fallback filename.

After cleanup:
```bash
grep -c 'blobPath\|noCacheBlobPaths' src/components/app/app.ts
```
Expected: 0.

- [ ] **Step 10: Build.**

Run: `pnpm run build`
Expected: passes. If TypeScript flags unused variables, delete them. If it flags a genuine logic gap (e.g., a function that returns a Promise now returns void), adjust.

Report BLOCKED only if the build has a structural failure that cannot be resolved by deleting dead code.

- [ ] **Step 11: Run tests.**

Run: `pnpm run test`
Expected: 19/19 pass.

- [ ] **Step 12: Commit Tasks 3 + 4 together.**

```bash
git add src/components/app/app.ts
git commit -m "refactor(app): remove URL-loading paths + header input bar"
```

---

## Task 5: Roll back Task 11 — Preferences source dropdown

**Files:**
- Modify: `src/components/preference-window/preference-window.ts`

- [ ] **Step 1: Remove the `SESSION_SOURCE_STORAGE_KEY` export (preference-window.ts:22).**

Delete the line:
```ts
export const SESSION_SOURCE_STORAGE_KEY = 'euphony.sessionSourceId';
```

- [ ] **Step 2: Remove `SessionSourceOption` + `SESSION_SOURCE_OPTIONS` (preference-window.ts:24-38).**

Delete both declarations:
```ts
type SessionSourceOption = {
  id: SessionSourceId | 'harmony';
  label: string;
  disabled: boolean;
};

const SESSION_SOURCE_OPTIONS: SessionSourceOption[] = [ ... ];
```

- [ ] **Step 3: Remove the `SessionSourceId` import (preference-window.ts:8).**

Delete the line:
```ts
import type { SessionSourceId } from '../../adapters/session/types';
```

- [ ] **Step 4: Remove the `sessionSourcePref` state field (preference-window.ts:~168-173).**

Delete the `@state() sessionSourcePref: SessionSourceId | 'harmony' = ...` declaration block — the `@state()` decorator and the field initializer.

- [ ] **Step 5: Remove the `sessionSourceChanged` method (preference-window.ts:~536-549).**

Delete the entire `private sessionSourceChanged(e: Event) { ... }` method including any comment header (`// Session source selector`) immediately above it.

- [ ] **Step 6: Remove the session-source `<select>` block from the render template (preference-window.ts:~1011-1038).**

Find the block that starts with:
```ts
<div class="setting-block">
  <div class="setting-block-header">Session Source</div>
```
and ends with the `<div class="divider"></div>` that follows it. Delete the whole block.

Keep the preceding `<div class="divider" ?is-hidden=${!this.enabledOptions.comparisonWidth}></div>` (the Comparison-Width divider — not the new one we're deleting).

- [ ] **Step 7: Build to confirm no dangling references.**

Run: `pnpm run build`
Expected: passes cleanly. If it flags "SESSION_SOURCE_STORAGE_KEY is not exported" from `app.ts`, that's Task 6 — proceed there first without committing.

- [ ] **Step 8: Do NOT commit yet — Task 6 depends on this.**

---

## Task 6: Roll back Task 12 — source-preference wiring in app.ts

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 1: Remove the `SESSION_SOURCE_STORAGE_KEY` import (app.ts:32).**

Delete the line:
```ts
import { SESSION_SOURCE_STORAGE_KEY } from '../preference-window/preference-window';
```

- [ ] **Step 2: Simplify the `sessionSourceId` state initializer (app.ts:146-151).**

Current:
```ts
@state()
sessionSourceId: SessionSourceId | null = (() => {
  const stored = localStorage.getItem(SESSION_SOURCE_STORAGE_KEY);
  if (!stored || stored === 'harmony') return null;
  return stored as SessionSourceId;
})();
```

Change to:
```ts
@state()
sessionSourceId: SessionSourceId | null = null;
```

- [ ] **Step 3: Delete the `sessionSourceChanged` method (app.ts:1031-1033).**

Delete:
```ts
private sessionSourceChanged(e: CustomEvent<SessionSourceId | null>) {
  this.sessionSourceId = e.detail;
}
```

- [ ] **Step 4: Remove the `@session-source-changed` listener attribute in the render template (app.ts:2249-2250).**

Find and delete just the listener attribute (two lines in the Lit template):
```ts
@session-source-changed=${(e: CustomEvent<SessionSourceId | null>) =>
  this.sessionSourceChanged(e)}
```
Keep the `<euphony-preference-window>` element and all its OTHER attributes.

- [ ] **Step 5: Verify nothing else references the storage key or the handler.**

```bash
grep -c 'SESSION_SOURCE_STORAGE_KEY\|sessionSourceChanged\|session-source-changed' src/
```
Expected: 0.

- [ ] **Step 6: Build and test.**

Run: `pnpm run build`
Expected: passes cleanly.

Run: `pnpm run test`
Expected: 19/19 pass.

- [ ] **Step 7: Commit Tasks 5 + 6 together.**

```bash
git add src/components/preference-window/preference-window.ts src/components/app/app.ts
git commit -m "refactor(prefs): remove session-source dropdown (rollback Task 11/12)"
```

---

## Task 7: Roll back Task 13 — `&source=` URL query hint

**Files:**
- Modify: `src/components/app/app.ts`

- [ ] **Step 1: Delete `readSourceFromURL` (app.ts:416-424).**

Delete:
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

- [ ] **Step 2: Trim or delete `connectedCallback` (app.ts:426-432).**

Current:
```ts
connectedCallback(): void {
  super.connectedCallback();
  const urlSource = this.readSourceFromURL();
  if (urlSource !== null) {
    this.sessionSourceId = urlSource;
  }
}
```

If `connectedCallback` has no other purpose (check), delete it entirely — Lit's default callback already runs `super.connectedCallback()`. To verify no other per-class logic lives here:
```bash
grep -A 20 'connectedCallback(): void {' src/components/app/app.ts
```
Expected: only the body shown above. If anything else is present, keep `connectedCallback` but remove the `readSourceFromURL` call + conditional assignment.

- [ ] **Step 3: Verify.**

```bash
grep -c 'readSourceFromURL\|&source=\|source=\x27codex\x27.*includes' src/components/app/app.ts
```
Expected: 0.

Run: `pnpm run build`
Expected: passes.

Run: `pnpm run test`
Expected: 19/19 pass.

- [ ] **Step 4: Commit.**

```bash
git add src/components/app/app.ts
git commit -m "refactor(app): remove &source= URL hint (rollback Task 13)"
```

---

## Task 8: README updates

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Remove the demo-link table (README.md:8-18).**

Delete the entire block:
```markdown
<table>
  <tr>
    <td colspan="3"><a href="https://openai.github.io/euphony/"><img src='https://github.com/user-attachments/assets/cfdccb43-a63f-4495-8718-63efde8a1a11' width="100%"></a></td>
  </tr>
  <tr></tr>
  <tr>
     <td><a href="https://openai.github.io/euphony/">🎵 Euphony Demo</a></td>
     <td><a href="https://openai.github.io/euphony/?path=https://huggingface.co/datasets/xiaohk/x-datasets/resolve/main/health-bench-hard-20250508.jsonl">💬 Harmony Chat Example</a></td>
     <td><a href="https://openai.github.io/euphony/?path=https://huggingface.co/datasets/victor/codex-sample-session/resolve/main/codex-session-hi-2026-03-16.jsonl">🤖 Codex Session Example</a></td>
  </tr>
</table>
```

Replace with a simple hero image link (no demo query params):
```markdown
<p align="center">
  <a href="https://openai.github.io/euphony/"><img src='https://github.com/user-attachments/assets/cfdccb43-a63f-4495-8718-63efde8a1a11' width="100%"></a>
</p>
```

- [ ] **Step 2: Update the Flexible-loading row in the Features table (README.md:33).**

Current:
```
| Flexible loading            | Loads data from the clipboard, local `.json` or `.jsonl` files, or public HTTP(S) JSON/JSONL URLs.                         |
```

Change to:
```
| Flexible loading            | Loads data from the clipboard or local `.json` / `.jsonl` files.                                                           |
```

- [ ] **Step 3: Update the "Supported Session Sources" intro (README.md:44).**

Current:
```
Use the **Session source** selector in Preferences (or the `&source=` URL parameter) to tell Euphony how to parse a JSONL/JSON file:
```

Change to:
```
Pick a specific source via the main menu (`Load Codex session`, `Load Claude Code session`) — the menu entry you choose determines how the file is parsed. `Load local file` and `Load from clipboard` stay on the default Harmony parse path.
```

- [ ] **Step 4: Find and rewrite the "Get Started" section.**

Search the README for `## Get Started`. Replace the "Load data from one of the supported sources" list with:

```markdown
There are two ways you can use Euphony.

1. Use the [standalone app](https://openai.github.io/euphony/) to view Harmony JSON/JSONL data, Codex sessions, and Claude Code sessions.
2. Use the Euphony JavaScript library to render Harmony data in your own web app.

### Use [Euphony](https://openai.github.io/euphony/) to View My Data

1. Pick a load action from the top-right menu:
   - **Load from clipboard** — paste Harmony JSON or JSONL
   - **Load local file** — open a local `.json` or `.jsonl` Harmony file
   - **Load Codex session** — open a Codex CLI `.jsonl` session file
   - **Load Claude Code session** — open a Claude Code `.jsonl` session file (from `~/.claude/projects/`)
2. Euphony parses the data according to the action you picked and renders it.
```

- [ ] **Step 5: Remove the "Frontend-only and Backend-assisted Modes" section.**

Find the `## Frontend-only and Backend-assisted Modes` heading. Delete the heading and its body (the paragraph about modes + the table of modes + the three bullet points about `VITE_EUPHONY_FRONTEND_ONLY`).

Replace with:
```markdown
## Frontend-only and Backend-assisted Modes

Euphony loads local files only. The optional FastAPI backend is retained in the repo (`server/`) for future use but is not reachable from the current UI.
```

- [ ] **Step 6: Remove the backend startup command from the "Development" section.**

Find the `## Development` section's `uvicorn fastapi-main:app ...` command and delete it along with the sentence "Start the backend server:". Keep the frontend dev server instructions (`pnpm run dev`).

- [ ] **Step 7: Verify all remaining links resolve.**

```bash
grep -nE 'https?://' README.md | head -20
```

Cross-check: every remaining URL should point to either github.com/openai/euphony, github.com/openai/harmony, openai.github.io/euphony/, developers.openai.com, or the build/license badges. No `?path=` query param references anywhere.

Run: `grep -c '?path=' README.md` — expected: 0.
Run: `grep -c '&source=' README.md` — expected: 0.

- [ ] **Step 8: Commit.**

```bash
git add README.md
git commit -m "docs: rewrite README for local-file-only loading"
```

---

## Task 9: Final verification

**Files:**
- (none — verification only)

- [ ] **Step 1: Full production build.**

Run: `pnpm run build`
Expected: passes.

- [ ] **Step 2: Library build.**

Run: `pnpm run build:library`
Expected: passes; `lib/euphony.d.ts` contains `SessionAdapter`, `parseSession`, `parseCodexSession`, `parseClaudeCodeSession`, `EuphonyCodex`, `EuphonySession` (same as before).

```bash
grep -c 'SESSION_SOURCE_STORAGE_KEY' lib/euphony.d.ts
```
Expected: 0 (the key is no longer exported).

- [ ] **Step 3: Test suite.**

Run: `pnpm run test`
Expected: 19/19 pass.

- [ ] **Step 4: Lint.**

Run: `pnpm exec eslint 'src/**/*.ts' 'tests/**/*.ts'`
Expected: 0 errors. If errors appear, fix them in a `style(...)` commit before reporting done.

- [ ] **Step 5: Branch log sanity-check.**

```bash
git log --oneline main..HEAD
```

Expected: all the prior `feat/multi-source-session-viewer` commits, plus the new commits from this plan (roughly 6 new commits for Tasks 2, 4, 6, 7, 8, plus any style fixes). No merge commits, no unauthorized force-pushes.

- [ ] **Step 6: Prompt the human for manual browser verification.**

The user must:
1. Run `pnpm run dev`, open `http://localhost:3000`.
2. Confirm the header has no URL input bar and no Load button.
3. Open the main menu — it should list: Preferences, Load from clipboard, Load local file, Load Codex session, Load Claude Code session, Editor mode, Code. No `Load without cache`. No `Filter data`.
4. Preferences should NOT show a "Session source" dropdown.
5. Click `Load local file`, pick a Harmony `.jsonl` — renders as conversation.
6. Click `Load Codex session`, pick a Codex `.jsonl` — renders as Codex.
7. Click `Load Claude Code session`, pick a Claude Code `.jsonl` (from `~/.claude/projects/`) — renders as Claude Code.
8. Navigate to `http://localhost:3000/?path=https://example.com/test.jsonl` — confirm the URL param is IGNORED (app loads the default demo data instead).
9. Navigate to `http://localhost:3000/?source=claude-code` — confirm the URL param is IGNORED.

This is a human step; no subagent should claim it done.

- [ ] **Step 7: No commit (verification only).**

---

## Risks & Mitigations

| Risk                                                                                   | Mitigation                                                                                |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `loadData`, `blobPath`, `_loadingSessionSource` have more callers than I've mapped.   | Task 4's grep-driven step sequence flags any remaining caller before deletion.            |
| `urlManager` breaks when it's called without a `blobPath`.                             | `urlManager.updateURL()` and `getShareURL(curID, null)` already handle null; the manager doesn't require a blob path. Task 4 step 9 passes `null` where needed. |
| Editor mode reloads the page with `?editor=true`, but the reload no longer loads user data — just the default demo.                                                | Acknowledged regression. Editor mode is primarily for the baked-in demo data; local-file editor-mode was already flaky because reloads lost state. Leaving as-is; follow-on spec if needed. |
| Pagination on huge datasets becomes slow (client-side slicing of a big in-memory list).| The menu has no way to load huge URL datasets anymore. Local-file datasets are practically bounded by the browser's ability to `File.text()` into memory. |
| Removing `Filter data` regresses a feature.                                            | Filter data required URL-backed re-fetching and threw for clipboard/local-file data today — it was already unusable in the flows we keep. Removing an always-broken entry is a net positive. |
| Grep counts in verification steps differ on Windows line endings or search tooling.   | Use `git grep` if plain grep misbehaves; both respect the repo's `.gitattributes`.        |

## Out of Scope (explicit)

- Removal of `src/utils/api-manager.ts` URL-fetch methods.
- Removal of `server/fastapi-main` endpoint.
- Removal of the `VITE_EUPHONY_FRONTEND_ONLY` build flag.
- Any change to the adapter framework or registry.
- Addition of the four "coming soon" source entries (separate follow-on specs when those adapters land).
- A replacement "Load from URL…" menu entry (explicitly not wanted per the spec).
- Deep cleanup of cascading dead code beyond what Task 4 removes (e.g., dropping `apiManager` from the class field list if compiler allows; keeping it is fine).
