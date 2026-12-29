#!/usr/bin/env node
/* 静态自检：不需要启动 Electron，几秒钟跑完，适合放在提交前/CI。
   检查四类问题：
   1. 所有 .js 与 HTML 内联脚本能否通过语法解析；
   2. preload 暴露的 IPC 通道在 main 里是否都有对应的 handler/on；
   3. 是否有重复定义的顶层函数（复制粘贴留下的重复实现）；
   4. bin/ 下的可执行文件是否存在且可执行。
   退出码非 0 表示有问题。 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const fail = (msg) => { console.error('  ✗ ' + msg); failed++; };
const pass = (msg) => console.log('  ✓ ' + msg);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/* 1. 语法 */
console.log('[1/4] 语法检查');
const files = walk(ROOT);
const jsFiles = files.filter((f) => f.endsWith('.js') && !f.includes(`${path.sep}node_modules${path.sep}`));
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    fail(`${path.relative(ROOT, f)}: ${String(e.stderr || e.message).split('\n')[0]}`);
  }
}
const htmlFiles = files.filter((f) => f.endsWith('.html'));
for (const f of htmlFiles) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m, i = 0;
  while ((m = re.exec(src))) {
    i++;
    try {
      new Function(m[1]);
    } catch (e) {
      fail(`${path.relative(ROOT, f)} 第 ${i} 段内联脚本: ${e.message}`);
    }
  }
}
if (!failed) pass(`${jsFiles.length} 个 JS + ${htmlFiles.length} 个 HTML 全部可解析`);

/* 2. IPC 通道对齐 */
console.log('[2/4] IPC 通道对齐');
const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload.js'), 'utf8');
const handled = new Set();          // 渲染进程 → 主进程
const pushed = new Set();           // 主进程 → 渲染进程
for (const m of mainSrc.matchAll(/ipcMain\.(?:handle|on|once)\(\s*'([^']+)'/g)) handled.add(m[1]);
// 有些通道在回调里按 channel 分发（如常驻流），一并认作已处理
for (const m of mainSrc.matchAll(/channel === '([^']+)'/g)) handled.add(m[1]);
for (const m of mainSrc.matchAll(/\.send\(\s*'([^']+)'/g)) pushed.add(m[1]);
// postMessage(channel, …) 也是下行通道（零拷贝传帧用它）
for (const m of mainSrc.matchAll(/\.postMessage\(\s*'([^']+)'/g)) pushed.add(m[1]);
const called = new Set();
const received = new Set();
for (const m of preloadSrc.matchAll(/ipcRenderer\.(?:invoke|send)\(\s*'([^']+)'/g)) called.add(m[1]);
for (const m of preloadSrc.matchAll(/\bon\(\s*'([^']+)'/g)) received.add(m[1]);
const missingHandlers = [...called].filter((c) => !handled.has(c) && c !== 'app:quit');
const missingEmitters = [...received].filter((c) => !pushed.has(c) && !handled.has(c));
if (missingHandlers.length) fail('preload 调用但 main 未处理: ' + missingHandlers.join(', '));
if (missingEmitters.length) fail('preload 监听但 main 从不发送: ' + missingEmitters.join(', '));
if (!missingHandlers.length && !missingEmitters.length) {
  pass(`${called.size} 个上行通道 + ${received.size} 个下行通道全部对齐`);
}

/* 3. 重复的顶层函数（同一文件里同名 function 声明） */
console.log('[3/4] 重复定义');
for (const f of jsFiles) {
  const src = fs.readFileSync(f, 'utf8');
  const names = {};
  for (const m of src.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
    names[m[1]] = (names[m[1]] || 0) + 1;
  }
  const dups = Object.entries(names).filter(([, n]) => n > 1);
  if (dups.length) fail(`${path.relative(ROOT, f)} 重复函数: ${dups.map(([k, n]) => `${k}×${n}`).join(', ')}`);
}
if (!failed) pass('没有重复的顶层函数');

/* 4. 二进制依赖 */
console.log('[4/4] 二进制依赖');
const binDir = path.join(ROOT, 'bin');
for (const name of ['ocr', 'wininfo', 'scrollpost', 'stitchoffset', 'ffmpeg']) {
  const p = path.join(binDir, name);
  try {
    fs.accessSync(p, fs.constants.X_OK);
  } catch (_) {
    fail(`bin/${name} 不存在或不可执行（README 的「编译工具」一节）`);
  }
}
if (fs.existsSync(path.join(binDir, 'ffmpeg'))) pass('bin/ 下工具齐全');

console.log(failed ? `\n${failed} 项未通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
