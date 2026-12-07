// 语法检查：对仓库里所有 .js / .cjs 跑 node --check。
// 仓库没有引入 ESLint（不想为它拉一整棵依赖树），这一项至少保证没有语法错误、
// 没有漏改的半个文件。第三方目录与构建产物跳过。
// 运行：npm run lint
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'backups', '.git', '.tmp',
  'renderer/ui', 'native', 'THIRD_PARTY', 'prepared-media', 'videos',
]);

const files = [];
const walk = (dir, rel) => {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const ent of entries) {
    const relPath = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(relPath) || SKIP_DIRS.has(ent.name)) continue;
      walk(path.join(dir, ent.name), relPath);
    } else if (ent.isFile() && /\.(js|cjs)$/.test(ent.name)) {
      files.push(relPath);
    }
  }
};
walk(ROOT, '');

const failed = [];
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' });
  } catch (err) {
    failed.push({ file, message: String(err.stderr || err.message).trim().split('\n').slice(0, 4).join(' | ') });
  }
}

console.log(`检查 ${files.length} 个文件，语法错误 ${failed.length} 个`);
for (const f of failed) console.log(`FAIL  ${f.file}  ${f.message}`);
process.exit(failed.length ? 1 : 0);
