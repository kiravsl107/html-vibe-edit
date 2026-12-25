/**
 * htmlEditSkill - 本地服务
 * 职责：
 *   1. 托管一个 HTML 文件（或目录里的 .html 文件），在页面里注入可视化编辑器
 *   2. 提供保存 API，把编辑后的 HTML 写回磁盘原文件
 *   3. 提供资源与目录列表接口
 * 纯 Node 实现，无第三方依赖。
 *
 * 用法：
 *   node server.js [目标文件或目录]
 *   node server.js --port 4173 [目标文件或目录]
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const ROOT = __dirname;
const EDITOR_DIR = path.join(ROOT, 'editor');

// ---------- 参数解析 ----------
function parseArgs(argv) {
  let port = process.env.PORT ? Number(process.env.PORT) : 4173;
  let target = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if (/^\d+$/.test(a) && target === null && port === 4173) {
      port = Number(a);
    } else if (!a.startsWith('--')) {
      target = a;
    }
  }
  return { port, target };
}

const { port: PORT, target: TARGET_ARG } = parseArgs(process.argv.slice(2));

// 目标根目录：允许编辑的文件范围（安全沙箱）
let EDIT_ROOT = TARGET_ARG ? path.resolve(TARGET_ARG) : ROOT;
if (fs.existsSync(EDIT_ROOT) && fs.statSync(EDIT_ROOT).isFile()) {
  EDIT_ROOT = path.dirname(EDIT_ROOT);
}

// ---------- 工具函数 ----------
function safeResolve(base, rel) {
  const resolved = path.resolve(base, rel || '');
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    return null; // 越界
  }
  return resolved;
}

function listHtmlFiles(dir) {
  const out = [];
  function walk(d, rel) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(d, ent.name);
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) {
        if (ent.name !== 'node_modules' && ent.name !== 'editor') walk(full, r);
      } else if (/\.html?$/i.test(ent.name)) {
        out.push(r);
      }
    }
  }
  walk(dir, '');
  return out;
}

function readEditorFile(name) {
  try {
    return fs.readFileSync(path.join(EDITOR_DIR, name), 'utf8');
  } catch (e) {
    return '';
  }
}

/**
 * 把编辑器注入到 HTML 里。
 * 策略：在 </head> 前插入 <style>，在 </body> 前插入 <script>。
 * 同时注入一段内联配置，告诉编辑器保存接口地址与当前文件。
 */
function injectEditor(html, fileRel) {
  const css = readEditorFile('inject.css');
  const js = readEditorFile('inject.js');
  const config = `<script id="wb-editor-config">window.__HTML_EDIT_CONFIG__=${JSON.stringify({
    saveUrl: '/api/save',
    file: fileRel,
  })};</script>`;

  let out = html;
  const styleTag = `<style id="wb-editor-style">\n${css}\n</style>`;
  const scriptTag = `${config}\n<script id="wb-editor-script">\n${js}\n</script>`;

  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${styleTag}\n</head>`);
  } else {
    out = styleTag + out;
  }
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${scriptTag}\n</body>`);
  } else {
    out = out + scriptTag;
  }
  return out;
}

// ---------- HTTP ----------
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'text/html; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 50 * 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = decodeURIComponent(parsed.pathname);

  // 编译器资源
  if (pathname === '/editor/inject.js') {
    return send(res, 200, readEditorFile('inject.js'), 'application/javascript; charset=utf-8');
  }
  if (pathname === '/editor/inject.css') {
    return send(res, 200, readEditorFile('inject.css'), 'text/css; charset=utf-8');
  }

  // 文件列表
  if (pathname === '/api/files') {
    return json(res, 200, { root: EDIT_ROOT, files: listHtmlFiles(EDIT_ROOT) });
  }

  // 保存
  if (pathname === '/api/save' && req.method === 'POST') {
    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw);
      const rel = payload.file;
      const full = safeResolve(EDIT_ROOT, rel);
      if (!full) return json(res, 403, { ok: false, error: '路径越界' });
      if (!fs.existsSync(full)) return json(res, 404, { ok: false, error: '文件不存在' });

      // 备份一次（保留最近一次）
      const backup = full + '.wb-backup';
      try { fs.copyFileSync(full, backup); } catch (e) {}

      fs.writeFileSync(full, payload.html, 'utf8');
      return json(res, 200, { ok: true, file: rel, bytes: Buffer.byteLength(payload.html) });
    } catch (e) {
      return json(res, 500, { ok: false, error: e.message });
    }
  }

  // 编辑页面
  if (pathname === '/edit' && parsed.query.file) {
    const rel = parsed.query.file;
    const full = safeResolve(EDIT_ROOT, rel);
    if (!full) return send(res, 403, '路径越界');
    let html;
    try {
      html = fs.readFileSync(full, 'utf8');
    } catch (e) {
      return send(res, 404, '文件不存在: ' + rel);
    }
    return send(res, 200, injectEditor(html, rel));
  }

  // 只读预览（不注入编辑器）
  if (pathname === '/preview' && parsed.query.file) {
    const full = safeResolve(EDIT_ROOT, parsed.query.file);
    if (!full) return send(res, 403, '路径越界');
    try {
      return send(res, 200, fs.readFileSync(full, 'utf8'));
    } catch (e) {
      return send(res, 404, '文件不存在');
    }
  }

  // 静态资源（同目录下非 html 文件，如图片）
  if (pathname.startsWith('/static/')) {
    const rel = pathname.slice('/static/'.length);
    const full = safeResolve(EDIT_ROOT, rel);
    if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
      return send(res, 404, 'not found');
    }
    const ext = path.extname(full).toLowerCase();
    const types = {
      '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
      '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
      '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json',
    };
    return send(res, 200, fs.readFileSync(full), types[ext] || 'application/octet-stream');
  }

  // 首页：文件选择
  if (pathname === '/' || pathname === '/index.html') {
    const files = listHtmlFiles(EDIT_ROOT);
    const items = files.map((f) =>
      `<li><a href="/edit?file=${encodeURIComponent(f)}">${f}</a> <a class="pv" href="/preview?file=${encodeURIComponent(f)}">预览</a></li>`
    ).join('');
    return send(res, 200, `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>HTML 可视化编辑器</title>
<style>
body{font:15px/1.6 -apple-system,"Microsoft YaHei",sans-serif;max-width:760px;margin:48px auto;padding:0 20px;color:#222}
h1{font-size:24px} li{margin:8px 0;padding:10px 14px;background:#f6f7f9;border-radius:8px}
a{color:#1a73e8;text-decoration:none;font-weight:600} .pv{float:right;font-weight:400;font-size:13px;color:#888}
code{background:#eef1f4;padding:2px 6px;border-radius:4px}
</style></head><body>
<h1>HTML 可视化编辑器</h1>
<p>可编辑根目录：<code>${EDIT_ROOT}</code></p>
<p>选择一个文件进入编辑模式（双击文字改字、右键换图、改完点保存）：</p>
<ul>${items || '<li>该目录下没有找到 .html 文件</li>'}</ul>
</body></html>`);
  }

  return send(res, 404, 'not found');
});

server.listen(PORT, () => {
  console.log(`HTML 可视化编辑器已启动`);
  console.log(`  可编辑目录: ${EDIT_ROOT}`);
  console.log(`  打开: http://localhost:${PORT}/`);
});

process.on('SIGINT', () => { server.close(); process.exit(0); });
