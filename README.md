# Euphony: Harmony Chat and Codex Session Viewer

[![Build](https://github.com/openai/euphony/actions/workflows/build.yml/badge.svg)](https://github.com/openai/euphony/actions/workflows/build.yml)
[![license](https://img.shields.io/badge/License-Apache%202.0-blue)](https://github.com/openai/euphony/blob/main/LICENSE)

Visualize harmony chat conversations and Codex sessions in your browser 🎵

<p align="center">
  <a href="https://openai.github.io/euphony/"><img src='https://github.com/user-attachments/assets/cfdccb43-a63f-4495-8718-63efde8a1a11' width="100%"></a>
</p>

[Harmony](https://github.com/openai/harmony) conversations and [Codex session
logs](https://developers.openai.com/codex/cli/features) are useful across
training, evaluation, and agent workflows, but they are often difficult to
inspect. Euphony addresses that gap by providing **portable**, **customizable**,
and **modular** _Web Components_ for visualizing
structured chat data and Codex sessions in the browser.

## Features

| Feature                     | What it does                                                                                                               |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| Harmony conversation viewer | Renders Harmony conversations with support for different message types and metadata.                                       |
| Codex session viewer        | Detects Codex session JSONL files, converts them into a conversation, and renders them in the same viewer.                 |
| Flexible loading            | Loads data from the clipboard or local `.json` / `.jsonl` files.                                                           |
| Markdown and HTML rendering | Renders markdown in message content, including formulas and optional HTML blocks.                                          |
| Translation                 | Translates non-English text into English in normal mode or frontend-only mode with a user-provided OpenAI API key.         |
| Metadata inspection         | Exposes conversation-level and message-level metadata directly in the UI.                                                  |
| Filtering and focus mode    | Filters datasets with JMESPath and narrows visible messages by role, recipient, or content type.                           |
| Grid and editor modes       | Supports dataset skimming in grid view and direct JSONL editing in editor mode.                                            |
| Harmony token rendering     | Shows Harmony renderer output, token IDs, decoded tokens, and rendered display strings.                                    |
| Embeddable web components   | Ships reusable custom elements for integrating the viewer into other web apps in any framework (e.g., React, Svelte, Vue). |

## Supported Session Sources

Pick a specific source via the main menu (`Load Codex session`, `Load Claude Code session`) — the menu entry you choose determines how the file is parsed. `Load local file` and `Load from clipboard` stay on the default Harmony parse path.

| Source             | Status               | Notes                                                |
| ------------------ | -------------------- | ---------------------------------------------------- |
| Harmony (default)  | supported            | Existing Conversation / JSON auto-detection path.    |
| Codex              | supported            | Previously auto-detected; now explicit.              |
| Claude Code        | supported            | `.jsonl` files under `~/.claude/projects/...`.    |
| Gemini CLI         | supported            | Single-file JSON sessions from `~/.gemini/tmp/*/chats/`. |
| Copilot CLI        | supported            | Event-stream `.jsonl` from `~/.copilot/session-state/*/`. |
| OpenCode           | planned              | Coming in a future release.                          |
| Cline              | planned              | Coming in a future release.                          |

### Embedding a specific source

`<euphony-session source="claude-code" session-string="...">` renders a Claude Code session directly from a JSON/JSONL string.

Accepted `source` values: `codex`, `claude-code`, `gemini-cli`, `copilot-cli`.

`<euphony-codex>` is preserved as a backwards-compatible alias for `<euphony-session source="codex">`.

## Get Started

There are two ways you can use Euphony.

1. Use the [standalone app](https://openai.github.io/euphony/) to view Harmony JSON/JSONL data, Codex sessions, Claude Code sessions, Gemini CLI sessions, and Copilot CLI sessions.
2. Use the Euphony JavaScript library to render Harmony data in your own web app.

### Use [Euphony](https://openai.github.io/euphony/) to View My Data

1. Pick a load action from the top-right menu:
   - **Load from clipboard** — paste Harmony JSON or JSONL
   - **Load local file** — open a local `.json` or `.jsonl` Harmony file
   - **Load Codex session** — open a Codex CLI `.jsonl` session file
   - **Load Claude Code session** — open a Claude Code `.jsonl` session file (from `~/.claude/projects/`)
   - **Load Gemini CLI session** — open a Gemini CLI `.json` session file (from `~/.gemini/tmp/<project>/chats/`)
   - **Load Copilot CLI session** — open a Copilot CLI `.jsonl` event stream (from `~/.copilot/session-state/<uuid>/events.jsonl`)
2. Euphony parses the data according to the action you picked and renders it.

### Integrate Euphony into My Web App

#### Web Component API

To use Euphony web components, first build the Euphony library:

```
pnpm install
pnpm run build:library
```

The main library entrypoint is built at: `./lib/euphony.js`.

Then, you can import the JS file. To show a viewer of Harmony data, you can add the web component to your HTML file (or React, Svelte, Vue components):

```html
<euphony-conversation conversation-string="HARMONY_CONVERSATION_JSON_STRING">
</euphony-conversation>
```

Alternatively, you can pass parsed JSON object directly into the `euphony-conversation` `HTMLElement` from Javascript.

```tsx
const harmonyConversation: Conversation;
const myEuphonyConvoElement = document.querySelector('euphony-conversation');
myEuphonyConvoElement.conversationJSON = harmonyConversation;
```

Euphony web components are customizable. For example, to style these components, you can override CSS variables in your stylesheets.

```css
--euphony-padding-v: 10px;
--euphony-padding-h: 15px;
--euphony-font-color: hsl(0, 0%, 12.94%);
--euphony-font-color-secondary: hsl(0, 0%, 61.96%);
--euphony-user-color: hsl(122, 43.43%, 38.82%);
--euphony-assistant-color: hsl(282, 67.88%, 37.84%);
--euphony-conv-background-color: hsl(0, 0%, 96.08%);
```

## Frontend-only and Backend-assisted Modes

Euphony loads local files only. The optional FastAPI backend is retained in the repo (`server/`) for future use but is not reachable from the current UI.

## Development

To develop Euphony locally, install Node.js and a package manager such as
[pnpm](https://pnpm.io/).

```bash
pnpm install
pnpm run dev
```

Visit [http://localhost:3000/](http://localhost:3000/), you should see Euphony running in your browser!

To build the static frontend:

```bash
pnpm run build
python -m http.server -d ./dist
```

## License

Euphony is released under the Apache 2.0 license. See [`LICENSE`](./LICENSE).

The file [`src/css/prism-coldark-auto.css`](./src/css/prism-coldark-auto.css) is derived
from an upstream Prism theme ([GitHub](https://github.com/ArmandPhilippot/coldark-prism))
and remains subject to the MIT license terms of that upstream work.
