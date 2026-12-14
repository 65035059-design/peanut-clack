'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const productName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${productName}.app`);
  const macosDir = path.join(appPath, 'Contents', 'MacOS');
  const resDir = path.join(appPath, 'Contents', 'Resources');
  const projectRoot = path.join(__dirname, '..');

  const mainBin = path.join(macosDir, productName);
  const electronBin = path.join(macosDir, `${productName} Electron`);
  const petBin = path.join(projectRoot, 'native', 'PeanutPet', 'PeanutPet');

  if (!fs.existsSync(petBin)) {
    throw new Error(`Missing compiled PeanutPet binary at ${petBin}`);
  }

  if (fs.existsSync(mainBin) && !fs.existsSync(electronBin)) {
    fs.renameSync(mainBin, electronBin);
  }
  fs.copyFileSync(petBin, mainBin);
  fs.chmodSync(mainBin, 0o755);

  const srcFrames = path.join(projectRoot, 'assets', 'dogs', 'frames-normalized');
  const dstFrames = path.join(resDir, 'assets', 'dogs', 'frames-normalized');
  fs.mkdirSync(path.dirname(dstFrames), { recursive: true });
  fs.cpSync(srcFrames, dstFrames, { recursive: true });

  const srcStyles = path.join(projectRoot, 'assets', 'desk', 'styles');
  const dstStyles = path.join(resDir, 'assets', 'desk', 'styles');
  fs.mkdirSync(path.dirname(dstStyles), { recursive: true });
  fs.cpSync(srcStyles, dstStyles, { recursive: true });

  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
};
