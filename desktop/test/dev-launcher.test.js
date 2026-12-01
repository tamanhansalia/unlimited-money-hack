const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { devAppConfig, prepareMacDevApp, resolveElectronExecutable } = require('../scripts/launch-dev');

const desktopRoot = path.resolve(__dirname, '..');
const pkg = require(path.join(desktopRoot, 'package.json'));

function readPlistJson(plistPath) {
  const raw = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], { encoding: 'utf8' });
  return JSON.parse(raw);
}

test('derives the dev app display name and bundle identifier from package.json', () => {
  const config = devAppConfig(pkg);
  assert.equal(config.productName, '2PixelHack');
  assert.equal(config.devAppName, '2PixelHack Dev');
  assert.equal(config.bundleId, 'com.2pixelhack.desktop.dev');
  assert.equal(config.version, pkg.version);
});

test('non-macOS platforms launch the stock Electron executable directly', () => {
  const stock = '/fake/electron';
  const resolved = resolveElectronExecutable({
    platform: 'win32',
    electronExe: stock,
    desktopRoot,
    pkg
  });
  assert.equal(resolved, stock);
});

test('prepares a cached macOS dev .app bundle with 2PixelHack Dev metadata, icon, and Electron binary', {
  skip: process.platform !== 'darwin'
}, t => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), '2pixelhack-dev-launcher-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const electronExe = require('electron');
  const iconPng = path.join(desktopRoot, 'resources', 'icon.png');
  const first = prepareMacDevApp({ electronExe, cacheRoot: tempRoot, pkg, iconPng });

  assert.ok(first);
  assert.equal(first.rebuilt, true);
  assert.equal(path.basename(first.appPath), '2PixelHack Dev.app');
  // Executable stays named "Electron" so app.isPackaged remains false across main and helper processes.
  assert.equal(path.basename(first.executablePath), 'Electron');
  assert.equal(fs.existsSync(first.executablePath), true);

  // Mach-O binary must stay byte-identical so the ad-hoc CDHash and Keychain identity do not change.
  assert.equal(Buffer.compare(fs.readFileSync(electronExe), fs.readFileSync(first.executablePath)), 0);

  const plist = readPlistJson(path.join(first.appPath, 'Contents', 'Info.plist'));
  assert.equal(plist.CFBundleName, '2PixelHack Dev');
  assert.equal(plist.CFBundleDisplayName, '2PixelHack Dev');
  assert.equal(plist.CFBundleExecutable, 'Electron');
  assert.equal(plist.CFBundleIdentifier, 'com.2pixelhack.desktop.dev');
  assert.equal(plist.CFBundleShortVersionString, pkg.version);
  assert.equal(plist.CFBundleVersion, pkg.version);
  assert.equal(plist.CFBundleIconFile, 'app.icns');
  assert.equal(fs.existsSync(path.join(first.appPath, 'Contents', 'Resources', 'app.icns')), true);
  assert.equal(fs.existsSync(path.join(first.appPath, 'Contents', 'Resources', 'electron.icns')), false);

  // Second call reuses the cached bundle without rebuilding.
  const second = prepareMacDevApp({ electronExe, cacheRoot: tempRoot, pkg, iconPng });
  assert.equal(second.rebuilt, false);
  assert.equal(second.executablePath, first.executablePath);

  // Version or metadata change invalidates the cache and rebuilds.
  const third = prepareMacDevApp({
    electronExe,
    cacheRoot: tempRoot,
    pkg: { ...pkg, version: '1.0.1' },
    iconPng
  });
  assert.equal(third.rebuilt, true);
  const updatedPlist = readPlistJson(path.join(third.appPath, 'Contents', 'Info.plist'));
  assert.equal(updatedPlist.CFBundleShortVersionString, '1.0.1');
});
