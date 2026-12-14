'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

if (process.platform === 'darwin') {
  const project = path.join(__dirname, '..');
  const tools = [
    { name: 'PeanutTranslate', src: 'native/PeanutTranslate.swift', out: 'native/PeanutTranslate', flags: ['-parse-as-library'] },
    { name: 'PeanutGesture', src: 'native/PeanutGesture.swift', out: 'native/PeanutGesture', flags: [] },
    { name: 'PeanutPet', src: 'native/PeanutPet/PeanutPet.swift', out: 'native/PeanutPet/PeanutPet', flags: [] },
  ];
  for (const tool of tools) {
    const flags = ['-target', 'arm64-apple-macosx26.0', '-O', ...tool.flags];
    const result = spawnSync('swiftc', [...flags, tool.src, '-o', tool.out], { cwd: project, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
