'use strict';
const esbuild = require('esbuild');
esbuild.build({
  entryPoints: ['renderer/pet-language.js', 'renderer/settings-astryx.jsx', 'renderer/guide-astryx.jsx', 'renderer/translation-astryx.jsx', 'renderer/receipt-astryx.jsx', 'renderer/trash-confirm-astryx.jsx', 'renderer/quota-popup-astryx.jsx', 'renderer/translation-result-astryx.jsx'],
  outdir: 'renderer/ui',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'file', '.woff': 'file' },
}).catch(() => process.exit(1));
