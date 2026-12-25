# HTML Visual Editor Skill

> Edit a local HTML page visually in your browser — like editing a slide deck. Double-click to type, drag handles to resize, tweak fonts and colors, draw arrows between elements, and save straight back to the original file.

[简体中文](./README.zh-CN.md) · English

---

## The problem it solves

Generating a nice HTML page (prototype, report, landing page, slide-like deck) with AI takes seconds. Changing **one word, one image, or one font size** does not:

- Re-prompting the AI risks overwriting edits you already made and burns tokens;
- Opening a code editor requires knowing HTML/CSS, which blocks non-technical teammates;
- Online builders ask you to upload, sign up, and rebuild the page.

This Skill fills the **last mile**: it turns any existing `.html` file into a click-to-edit canvas — no build step, no dependencies, no network — and writes changes back to the **same file**.

Great for: fine-tuning AI-generated HTML, editing Axure-style prototypes, handing non-technical users a "point and edit" workflow, sketching flow connections, and tweaking chart data.

## Features

| Action | Result |
|---|---|
| Double-click text | Edit inline, type directly |
| Single-click element | Selection box (8 resize handles + move handle) + floating toolbar + style panel |
| Drag element / move handle | Reposition the control |
| Drag corner / edge handles | Resize (images keep aspect ratio by default; hold `Shift` for free resize) |
| Style panel | Font size, text color, background, bold, alignment, font family |
| **🔗 Connect** | Click "Connect", pick start and end elements → arrow-shaped Bézier curve; follows moved nodes, clickable to delete |
| Right-click element | Context menu: edit text, replace image, edit chart, set as connection start, duplicate, isolate, delete, undo |
| Edit chart data | Pop-up editor for bar labels/values, instant redraw |
| `Ctrl+C` / `Ctrl+V` / `Delete` / `Ctrl+Z` | Duplicate, paste, delete, undo (50 steps) |
| **💾 Save** | Write back to the original HTML with an automatic `.wb-backup`, zero editor leftovers |

## Three things that set it apart

1. **Works on JS-rendered pages.** Many prototypes and single-page HTML files regenerate their DOM on load via `render()`. Ordinary visual editors change static HTML that gets overwritten on refresh. This editor records every text, style/position/size, and connection change and injects a small `<script id="wb-replay">` that uses `MutationObserver` to re-apply them after each redraw — so opening the file via `file://` still shows your edits.
2. **Connections between elements.** Draw arrows from A to B in two clicks; useful for flows, module maps, and annotations.
3. **Zero dependencies.** Four core files (`SKILL.md`, `server.js` using only Node stdlib, `editor/inject.js`, `editor/inject.css`). No `npm install`, no build, no Python, no internet. Node.js ≥ 14 is enough.

## Quick start (30 seconds)

### 1. Install the Skill

```bash
git clone https://github.com/kiravsl107/html-vibe-edit.git
```

Then copy this folder into your agent's skills directory and **start a new conversation**:

```bash
# WorkBuddy
cp -R html-visual-editor ~/.workbuddy/skills/

# Claude Code
cp -R html-visual-editor ~/.claude/skills/

# Codex
cp -R html-visual-editor ~/.agents/skills/
```

Windows (PowerShell):

```powershell
Copy-Item -Recurse .\html-visual-editor "$env:USERPROFILE\.workbuddy\skills\"
```

Or simply tell your agent: "Install this HTML visual editor skill from <repo URL>".

### 2. Start the local server

```bash
node "<SKILL_DIR>/server.js" --port 4173 "<target folder or file>"
```

Examples:

```bash
node "./server.js" --port 4173 "./demo"
node "./server.js" --port 4174 "D:/projects/my-prototype"   # quote paths with spaces
```

Visit `http://localhost:4173/` to see all HTML files in the target folder.

### 3. Open the editor in your system browser

```
http://localhost:4173/edit?file=<filename>
```

Escape spaces as `%20` (e.g. `index - bak.html` → `index%20-%20bak.html`).

```powershell
# Windows (PowerShell)
Start-Process "http://localhost:4173/edit?file=sample.html"
```

```bash
# macOS
open "http://localhost:4173/edit?file=sample.html"

# Linux
xdg-open "http://localhost:4173/edit?file=sample.html"
```

Use an **external browser** (Edge / Chrome) for a comfortable workspace, keep the local server running while editing, and avoid editing the same file in two tabs at once. Click **💾 Save** when done.

## Triggering it from an agent

After installing and opening a new conversation, just speak naturally:

- "Visually edit `report.html` — I want to move some controls and change font sizes"
- "Open `prototype/index.html` so I can click to edit text and images"
- "Draw connections between these modules and save"
- "Let me edit this HTML like a PowerPoint"

## Making charts editable

Add a few `data-wb-*` attributes to a bar chart:

```html
<div data-wb-chart="1">
  <div class="chart">
    <div class="bar-col">
      <div class="bar-value" data-wb-bar-value>12</div>
      <div class="bar" data-wb-bar data-wb-bar-height data-wb-value="12" style="height:30%"></div>
      <div class="bar-label" data-wb-bar-label>Jan</div>
    </div>
  </div>
</div>
```

Without these attributes, text, images, and styling still work normally.

## How it works

```
Local HTML file
      │  read + inject editor scripts
      ▼
Node local server (127.0.0.1)
      │  system browser opens /edit?file=...
      ▼
Visual editing layer (selection box / handles / style panel / SVG connections / context menu)
      │  record changes + click Save
      ▼
strip editor nodes → append replay script → write back to original file (after .wb-backup)
```

- **Path safety**: only files inside the folder passed at startup can be edited.
- **Zero pollution**: editor UI, config scripts, and injected layers are stripped on save; repeated saves never stack scripts.
- **Recoverable**: every save creates `.wb-backup`; 50-step in-memory undo.

## Project structure

```
html-visual-editor/
├── SKILL.md              # Agent Skill entry & instructions
├── server.js             # Local server: injection + save API (Node stdlib only)
├── editor/
│   ├── inject.js         # Core interactions & replay engine
│   └── inject.css        # Editor UI styles
├── demo/
│   └── sample.html       # Demo page (text / image / chart / connections)
├── README.md             # English (main)
├── README.zh-CN.md       # 简体中文
└── LICENSE
```

## Known limits

- Saving serializes the runtime DOM; very complex internal script state (such as Axure dynamic-panel states) may need manual review. Text, styles, position, size, and connections are covered by the replay script.
- Repositioning, resizing, and color changes write inline styles that override matching CSS rules.
- Local image replacement is embedded as base64, which increases file size for large images.
- Undo history lives in memory and clears on page refresh.

## License

MIT — free for personal and commercial use.

## Contributing

Issues and PRs are welcome. Please verify `node --check editor/inject.js` before submitting.
