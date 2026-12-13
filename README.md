![Anot — Select. Ask. Keep answers beside the text.](assets/hero.png)

# Anot

**Select text in an Orca chat. Ask a follow-up. Keep the answer where you found it.**

English | [简体中文](README_CN.md)

Anot is an independent Orca plugin for macOS. Select any passage in a native Orca chat to explain it, summarize it, draw it, or mark it in a color; every result stays in the right sidebar, grouped under the question it came from.

> Anot is not an official Orca plugin.

## Installation

```bash
orca plugin install ImCabbage/anot
```

The plugin runs code and acts in Orca, so Orca asks for approval. Re-run the exact command it prints:

```bash
orca plugin install ImCabbage/anot --approve <fingerprint>
```

Then open the panel:

```bash
orca plugin open imcabbage.anot
```

Git installs use the repository owner as the publisher, so the plugin key is `imcabbage.anot`.

## macOS setup

Open the Anot panel in Orca's right sidebar. On first use, Anot shows each dependency as a step:

### 1. Xcode Command Line Tools

```bash
xcode-select --install
```

Or click **Install Command Line Tools** in the sidebar and then **Recheck**.

### 2. Copy on Select in Orca

Open Orca settings and enable **Copy on Select**. This is the setting that copies text as soon as it is selected. Anot receives the selected passage through the clipboard, so the popup cannot appear without it.

When it is on, click **I've enabled it, continue** in the setup step.

### 3. Accessibility permission

Open **System Settings → Privacy & Security → Accessibility** and allow **Orca**.

Anot uses Accessibility to read the active Orca tab title so the sidebar can show notes for that chat. It also uses this permission to find the quoted paragraph, scroll it into view, and restore a native text selection. Click **Recheck** after granting it.

### 4. Enable the feature

When all steps are complete, click **Turn on selection follow-up**. The follow-up switch appears in the first row of the sidebar. It controls automatic popups; notes can still be opened and deleted while it is off.

## Usage

### Ask from a selection

Select text in a native Orca chat, then choose one of these actions in the popup:

| Action | What it does |
| --- | --- |
| **Explain** | Explains the selected passage in plain language: what it is, how it works, and the minimum complete answer. |
| **Summarize** | Reduces the passage to one sentence that keeps the core claim and its necessary caveat. |
| **Draw** | Generates one Mermaid diagram for the passage — flow, structure, sequence, state, or timeline — and renders it locally in the popup. |
| **Ask anything else** | Continues in the note's side chat. Each note owns one side chat, and later questions reuse it. |

Explain, Summarize, and Draw use built-in skill prompts; Ask anything else keeps the conversation going in the same side chat.

1. Select text in a native Orca chat.
2. The popup opens near the cursor.
3. Pick an action above or type your own question.
4. Press **Send**.
5. The result is saved in the sidebar under the original question.

In the sidebar, click a card to reopen its popup and continue the conversation. Use the arrow button to locate the quote in the source chat; Anot brings the matching paragraph into view and restores the native selection. Use the middle conversation button to open the side chat in Orca, and the trash button to delete a note. Search matches the quote, question, answer, and highlight color; click a question header to collapse or expand its group.

### Highlight only

1. Select text.
2. Open the highlighter control in the popup.
3. Pick one of the four colors: yellow, green, purple, or red.

The highlight appears as a colored card in the sidebar. Anot records the color locally; Orca's native chat does not expose a persistent text-highlight API, so the original bubble is not permanently painted.

### Switch language

The first row has two segmented controls:

- **Selection follow-up** (left) — **Off / On**.
- **中文 / English** (right) — choose the interface language.

Switching language updates the sidebar labels, empty states, setup steps, errors, status bar, and the currently open popup. The choice is stored per plugin profile and survives reloads. Notes keep the language they were written in.

## Requirements

- macOS
- Orca `>= 1.4.287`
- Orca in `/Applications` or `~/Applications` (set `ORCA_APP_PATH` if it is installed elsewhere)
- Xcode Command Line Tools
- [Copy on Select](#macos-setup) enabled in Orca
- Accessibility permission for Orca

Anot compiles two small Swift helpers locally, which is why Xcode Command Line Tools are required. Nothing else is downloaded at runtime except the agent calls already configured in Orca.

## License

MIT. See [`LICENSE`](LICENSE).
