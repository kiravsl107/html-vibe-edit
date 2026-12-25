# HTML Visual Editor Skill

> 像改 PPT 一样，直接在浏览器里点选修改本地 HTML 网页 —— 双击改字、拖动手柄缩放、改字体颜色、控件之间画连线，改完一键写回原文件。

[English](./README.md) · 简体中文

---

## 它解决什么问题

用 AI 或模板生成一个漂亮的 HTML 页面（原型、汇报页、落地页、数据报告、幻灯片式网页）只需要几秒，但**改一个字、挪一张图、调一下字号**却很麻烦：

- 回到对话里重新提要求 → 容易把已经改好的部分冲掉，还消耗 token；
- 打开代码编辑器去找那一行 → 需要懂 HTML/CSS，非技术同事做不了；
- 用在线建站工具 → 要上传文件、注册账号、重构一遍页面。

这个 Skill 补上「**最后一公里**」：不重写页面、不需要构建、不联网，把你已有的 `.html` 文件直接变成可点选编辑的画布，改完保存回**同一个文件**。

尤其适合这些场景：

- 微调 AI 生成的 HTML 页面 / 演示稿 / 原型；
- 修改 Axure 等工具导出的复杂原型（**脚本动态渲染的内容也能改，见下文**）；
- 给非技术成员（产品、设计、运营）一个「点着改」的网页编辑能力；
- 在网页上画流程连线、改柱状图数据，快速做方案示意。

## 核心能力

| 操作 | 效果 |
|---|---|
| **双击文字** | 就地进入编辑，直接打字替换 |
| **单击元素** | 显示选中框（8 个缩放手柄 + 移动柄）+ 浮动工具条 + 字体面板 |
| **拖动元素 / 移动柄** | 平移控件位置 |
| **拖拽四角/四边手柄** | 放大缩小元素（图片默认等比，按住 `Shift` 自由缩放） |
| **字体面板** | 改字号、文字颜色、背景色、粗体、对齐、字体族，即时生效 |
| **🔗 控件连线** | 点「连线」→ 点起点 → 点终点，生成带箭头的贝塞尔曲线；拖动节点时连线跟随，点连线可删除 |
| **右键元素** | 上下文菜单：改字、换图、改图表、设为连线起点、复制、只显示这一块、删除、撤销 |
| **改图表数据** | 弹窗编辑柱状图每根柱子的名称与数值，点「应用」即时重绘 |
| **复制 / 粘贴 / 删除** | `Ctrl+C` / `Ctrl+V` / `Delete`，`Ctrl+Z` 撤销（最多 50 步） |
| **💾 保存** | 写回原 HTML 文件，自动留 `.wb-backup` 备份，编辑器痕迹零残留 |

## 三个不太常见但很实用的特性

### 1. JS 动态渲染页面也能「所见即所得」

很多原型页（如 Axure 导出、带 `render()` 的单页应用）在打开时会由脚本重新生成页面内容。普通可视化编辑器改的是静态 HTML，一刷新就被脚本覆盖回去。

本编辑器会把**文字、样式/位置/尺寸、连线**三类修改都记录下来，保存时注入一段轻量的 `<script id="wb-replay">` 重放脚本，用 `MutationObserver` 在页面每次重绘后自动套用修改。所以 `file://` 双击打开原文件，看到的依然是你改过的样子。

### 2. 控件之间可以画连线

产品流程图、模块关系、页面标注经常需要「从 A 连到 B」。进入连线模式点两个元素即可生成箭头曲线，节点移动时连线自动跟随。

### 3. 零依赖、极轻量

整个 Skill 只有 4 个核心文件：`SKILL.md`、`server.js`（纯 Node 标准库）、`editor/inject.js`、`editor/inject.css`。**无需 `npm install`、无需构建、无需 Python、无需联网**，Node.js ≥ 14 即可运行。

## 快速开始（30 秒）

### 第 1 步：安装 Skill

```bash
git clone https://github.com/kiravsl107/html-vibe-edit.git
```

把整个目录复制到你所用 Agent 的 skills 目录，然后**新开一个对话**：

```bash
# WorkBuddy（用户级，所有对话可用）
cp -R html-visual-editor ~/.workbuddy/skills/

# Claude Code
cp -R html-visual-editor ~/.claude/skills/

# Codex
cp -R html-visual-editor ~/.agents/skills/
```

Windows（PowerShell）：

```powershell
Copy-Item -Recurse .\html-visual-editor "$env:USERPROFILE\.workbuddy\skills\"
```

也可以直接在对话里说：「帮我安装这个 HTML 可视化编辑 skill」并把仓库地址给 Agent。

### 第 2 步：启动本地服务

```bash
node "<SKILL_DIR>/server.js" --port 4173 "<目标目录或文件>"
```

例：

```bash
# 编辑自带演示页
node "./server.js" --port 4173 "./demo"

# 编辑指定目录里的 HTML（路径含空格请加引号）
node "./server.js" --port 4174 "D:/projects/my-prototype"
```

启动后访问 `http://localhost:4173/` 可以看到目录下所有 HTML 文件列表。

### 第 3 步：用系统浏览器打开编辑页

```
http://localhost:4173/edit?file=<文件名>
```

文件名含空格时把空格转义为 `%20`（如 `index - bak.html` → `index%20-%20bak.html`）。

```powershell
# Windows（PowerShell）
Start-Process "http://localhost:4173/edit?file=sample.html"
```

```bash
# macOS
open "http://localhost:4173/edit?file=sample.html"

# Linux
xdg-open "http://localhost:4173/edit?file=sample.html"
```

> 建议在**外部浏览器**（Edge / Chrome）中操作，空间更大；编辑期间保持本地服务运行，不要同时在多个页面编辑同一个文件。

然后就可以双击改字、拖拽缩放、改字体、画连线，最后点右上角 **💾 保存**。

## 在 Agent 对话里怎么触发

安装后新开对话，直接说人话即可，例如：

- 「帮我可视化修改 `report.html`，我要移动控件、改字体大小」
- 「打开 `prototype/index.html`，我想点着改里面的文字和图片」
- 「给这个页面里的几个模块画连线，然后保存」
- 「像改 PPT 一样直接改这个 HTML」

## 让图表可被可视化编辑

给柱状图加上几行 `data-wb-*` 属性，就能在编辑器里直接改数据、自动重绘高度：

```html
<div data-wb-chart="1">
  <div class="chart">
    <div class="bar-col">
      <div class="bar-value" data-wb-bar-value>12</div>
      <div class="bar" data-wb-bar data-wb-bar-height data-wb-value="12" style="height:30%"></div>
      <div class="bar-label" data-wb-bar-label>一月</div>
    </div>
  </div>
</div>
```

不加这些标记也不影响普通文字、图片和样式编辑。

## 工作原理

```
本地 HTML 文件
      │  读取 + 注入编辑器脚本
      ▼
Node 本地服务 (127.0.0.1)
      │  系统浏览器打开 /edit?file=...
      ▼
可视化编辑层（选中框 / 手柄 / 字体面板 / 连线层 / 右键菜单）
      │  记录修改 + 点击「保存」
      ▼
剔除编辑器节点 → 写入重放脚本 → 写回原文件（先存 .wb-backup）
```

- **路径安全**：只允许编辑启动参数指定目录内的文件，路径越界会被拒绝。
- **零污染**：保存时剔除所有编辑器 UI、配置和注入层，并清理空属性；重复打开、保存不会叠加脚本。
- **可回退**：每次保存自动生成 `.wb-backup`，`Ctrl+Z` 支持 50 步撤销。

## 目录结构

```
html-visual-editor/
├── SKILL.md              # Agent Skill 入口与使用说明
├── server.js             # 本地服务：注入 + 保存 API（纯 Node，无依赖）
├── editor/
│   ├── inject.js         # 编辑器核心交互与重放机制
│   └── inject.css        # 编辑器 UI 样式
├── demo/
│   └── sample.html       # 演示页面（文字/图片/图表/连线）
├── README.md             # 英文主文档
├── README.zh-CN.md       # 中文版
└── LICENSE
```

## 已知边界

- 保存的是运行时 DOM 序列化结果，极端复杂的脚本状态（如 Axure 动态面板的内部交互状态）可能需要人工复核；重放机制已覆盖文字/样式/位置/尺寸/连线。
- 缩放、平移、改色写入的是元素 inline style，会覆盖原 CSS 中对应属性。
- 本地图片替换会内嵌为 base64，大图会增大 HTML 体积。
- 撤销栈保存在内存，刷新页面后清空。

## 许可证

MIT © 贡献者。自由使用、修改、分发，包括商业用途。

## 贡献

欢迎 Issue 和 Pull Request。提交前请确认 `node --check editor/inject.js` 通过，并说明改动场景。
