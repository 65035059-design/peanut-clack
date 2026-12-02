'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

if (process.platform === 'darwin') {
  const project = path.join(__dirname, '..');
  for (const tool of ['PeanutTranslate', 'PeanutGesture']) {
    const flags = ['-target', 'arm64-apple-macosx26.0', '-O'];
    if (tool === 'PeanutTranslate') flags.push('-parse-as-library');
    const result = spawnSync('swiftc', [
      ...flags, path.join('native', tool + '.swift'), '-o', path.join('native', tool),
    ], { cwd: project, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
