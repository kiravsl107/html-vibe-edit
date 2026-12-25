---
name: html-visual-editor
description: 对 HTML 网页进行可视化直接修改——在浏览器里双击文字直接改字、右键替换图片、拖动平移元素、拖拽手柄放大缩小、改字体大小颜色、在控件之间画连线、编辑图表数据、复制粘贴/增删元素，改完一键写回原 HTML 文件。当用户要求"修改网页/PPT 页面"、"直接改 HTML 内容"、"可视化编辑网页"、"点击式修改网页"、"改某段文字/图片/图表并保存"、"移动/缩放控件"、"改字体颜色大小"、"控件连线"时使用。适用于用户本地的 .html 文件，也适用于任意静态网页的编辑演示。
---

# HTML 可视化编辑器 Skill

提供一套**在浏览器里直接点选修改 HTML 网页**的完整工具：双击改字、右键换图、**拖动平移、拖拽手柄缩放、字体大小/颜色/加粗/对齐、控件之间画箭头连线**、改图表、复制粘贴、增删元素、保存回文件。无需打开代码编辑器，所见即所得地修改任意本地 HTML 页面并写回原文件。

## 核心能力

| 操作 | 效果 |
|---|---|
| 双击文字 | 就地进入编辑，直接改字 |
| 单击元素 | 显示选中框（8 个缩放手柄 + 移动柄）+ 浮动工具条 + 字体面板 |
| 拖动元素 / 移动柄 | **平移**元素位置（自动设为 relative 定位）|
| 拖拽四角/四边手柄 | **放大缩小**元素（图片默认等比，按住 Shift 自由缩放）|
| 字体面板 | 改**字号、文字颜色、背景色、粗体、对齐、字体族**，即时生效 |
| 🔗 连线 | 进入连线模式，依次点起点、终点元素，画带箭头的贝塞尔曲线；拖动节点时连线跟随，点连线可删除 |
| 右键元素 | 上下文菜单：改字、换图、改图表、设为连线起点、复制、只显示这一块、删除、撤销 |
| 改图表数据 | 弹窗编辑每根柱子的名称与数值，点「应用」即时重绘 |
| Ctrl+C / Ctrl+V | 复制 / 粘贴元素 |
| Ctrl+Z / Delete | 撤销 / 删除 |
| 保存 | 把修改写回原 HTML 文件（自动留 `.wb-backup` 备份）|

## 使用方法

### 1. 启动服务

```bash
# 编辑整个目录里的 html（推荐）
# <SKILL_DIR> = 本 skill 所在目录
node "<SKILL_DIR>/server.js" --port 4173 "<目标目录或文件>"

# 例：编辑本 skill 自带的演示页面
node "./server.js" --port 4173 "./demo"
```

服务会把目标目录里的 `.html` 文件列在首页 `http://localhost:4173/`。

### 2. 用系统默认浏览器打开编辑页

**必须在外部浏览器（Edge / Chrome 等）中打开，不要使用 WorkBuddy 内置的嵌入预览面板。** 嵌入面板空间小、不便操作，且不会与外部页面同步状态。

生成编辑地址：`http://localhost:<端口>/edit?file=<文件名>`。文件名含空格时把空格转义为 `%20`（例如 `index - bak.html` → `index%20-%20bak.html`）。

用命令打开默认浏览器：

```powershell
# Windows（PowerShell）
Start-Process "http://localhost:4173/edit?file=<文件名>"
```

```bash
# macOS
open "http://localhost:4173/edit?file=<文件名>"

# Linux
xdg-open "http://localhost:4173/edit?file=<文件名>"
```

也可以把编辑地址复制粘贴到浏览器地址栏手动打开。若想从文件列表进入，打开 `http://localhost:4173/` 后点目标文件名。

- 编辑完成后点右上角 **💾 保存**，修改会写回磁盘原文件。
- 本地服务须在整个编辑过程中保持运行；关闭服务后页面将无法保存。
- 不要同时在多个页面（外部浏览器、嵌入面板等）编辑同一文件，后保存的会覆盖先保存的内容。

### 3. 交付

保存后可用 `curl http://localhost:4173/preview?file=<文件名>` 或直接打开原文件确认结果。

## 给任意 HTML 增加"可改图表"能力

编辑器约定一套轻量 data 属性，让图表可被可视化编辑：

```html
<div data-wb-chart="1">                       <!-- 图表容器 -->
  <div class="chart">
    <div class="bar-col">
      <div class="bar-value" data-wb-bar-value>12</div>
      <div class="bar" data-wb-bar data-wb-bar-height data-wb-value="12" style="height:30%"></div>
      <div class="bar-label" data-wb-bar-label>一月</div>
    </div>
    ...
  </div>
</div>
```

- `data-wb-bar`：标记为可编辑的柱子；
- `data-wb-value`：数值；`data-wb-bar-height`：编辑后按数值比例自动重算高度；
- `data-wb-bar-label` / `data-wb-bar-value`：对应的名称/数值文本节点。

没有这些标记时，普通文字/图片依然可以直接双击/右键编辑。

## 文件结构

```
htmlEditSkill/
├── SKILL.md              # 本说明
├── server.js             # 本地服务：注入编辑器 + 保存 API（纯 Node，无依赖）
├── editor/
│   ├── inject.js         # 编辑器核心交互
│   └── inject.css        # 编辑器 UI 样式
└── demo/
    └── sample.html       # 演示页面（耳机发布会，含可编辑图表）
```

## 实现要点 / 注意事项

- **无第三方依赖**：只需 Node.js（≥14），`node server.js` 即可运行。
- **安全**：服务只允许编辑启动参数指定目录内的文件，路径越界会被拒绝；保存前自动写 `.wb-backup`。
- **图片**：右键换图支持 http(s) 链接；选本地图片会内嵌为 base64（大图会增大文件体积）。
- **保存范围**：`document.documentElement.outerHTML` 全量写回，编辑器自身节点在保存时剔除，不污染原页面。
- **撤销**：基于内存快照栈（最多 50 步），刷新页面后历史清空。
- **JS 动态渲染页面（重要）**：若页面内容由脚本在加载时生成（如 Axure 原型、`render()` 重绘），直接改静态 HTML 会被运行时覆盖。编辑器会自动记录每类修改，保存时在文件里注入一个 `<script id="wb-replay">` 统一重放脚本，用 MutationObserver + 定时刷新在每次重绘后套用所有修改，确保 `file://` 直接打开也所见即所得：
  - **文字**：`原文 → 新文` 规则链式合并；
  - **样式/位置/尺寸**：给元素打 `data-wb-node` 标记并记录 CSS 路径，重放时按标记或路径定位后套用 inline style；
  - **连线**：保存起终点引用，重放时重建 SVG 箭头曲线。
  重放脚本每次保存前会被剔除并重建，重复打开/保存不会叠加污染。
- 若目标页面有 CSP 限制，可通过服务注入方式绕过（脚本由同源服务提供）。
