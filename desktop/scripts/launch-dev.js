// Launches Electron for local development. On macOS, stock Electron.app shows "Electron" in the
// menu bar, Dock, Cmd+Tab switcher, and Force Quit because macOS reads those labels from the
// running .app bundle's Info.plist. To keep node_modules/electron untouched while showing
// "2PixelHack Dev", this script prepares a cached APFS copy-on-write clone of Electron.app with
// 2PixelHack Dev's Info.plist metadata and native .icns icon, while keeping the Electron binaries
// intact so app.isPackaged stays false and the Mach-O CDHash (used by macOS Keychain) is unchanged.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BUNDLE_SCHEMA = 1;
const ICON_SLOTS = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024]
];

function devAppConfig(pkg) {
  const productName = String(pkg?.productName || pkg?.name || '2PixelHack').trim();
  const baseId = String(pkg?.build?.appId || 'com.2pixelhack.desktop').trim();
  const version = String(pkg?.version || '1.0.0').trim();
  return {
    productName,
    devAppName: `${productName} Dev`,
    bundleId: `${baseId}.dev`,
    version
  };
}

function setPlistStrings(plistPath, entries) {
  for (const [key, value] of Object.entries(entries)) {
    execFileSync('/usr/bin/plutil', ['-replace', key, '-string', String(value), plistPath], { stdio: 'pipe' });
  }
}

function cloneAppBundle(sourceApp, stagingApp) {
  try {
    // APFS copy-on-write clone: fast, zero extra disk blocks, and keeps every framework inside the
    // bundle so Chromium's macOS sandbox extensions work identically to stock Electron.app.
    execFileSync('/bin/cp', ['-cR', sourceApp, stagingApp], { stdio: 'pipe' });
  } catch {
    fs.rmSync(stagingApp, { recursive: true, force: true });
    execFileSync('/bin/cp', ['-R', sourceApp, stagingApp], { stdio: 'pipe' });
  }
}

function buildIcns(pngPath, icnsPath) {
  if (!pngPath || !fs.existsSync(pngPath)) return false;
  const iconsetDir = `${icnsPath}.${process.pid}.iconset`;
  try {
    fs.rmSync(iconsetDir, { recursive: true, force: true });
    fs.mkdirSync(iconsetDir, { recursive: true });
    const rendered = new Map();
    for (const [filename, size] of ICON_SLOTS) {
      const target = path.join(iconsetDir, filename);
      if (rendered.has(size)) {
        fs.copyFileSync(rendered.get(size), target);
        continue;
      }
      if (size === 1024) {
        fs.copyFileSync(pngPath, target);
      } else {
        execFileSync('/usr/bin/sips', ['-z', String(size), String(size), pngPath, '--out', target], { stdio: 'pipe' });
      }
      rendered.set(size, target);
    }
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconsetDir, '-o', icnsPath], { stdio: 'pipe' });
    return fs.existsSync(icnsPath);
  } catch {
    fs.rmSync(icnsPath, { force: true });
    return false;
  } finally {
    fs.rmSync(iconsetDir, { recursive: true, force: true });
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readElectronVersion(sourceApp) {
  const versionFile = path.join(path.dirname(sourceApp), 'version');
  try {
    return fs.readFileSync(versionFile, 'utf8').trim();
  } catch {
    return '';
  }
}

function computeStamp({ sourceApp, devAppName, bundleId, version, iconPng }) {
  const iconStat = iconPng ? fs.statSync(iconPng, { throwIfNoEntry: false }) : null;
  return {
    schema: BUNDLE_SCHEMA,
    devAppName,
    bundleId,
    version,
    electronVersion: readElectronVersion(sourceApp),
    sourceApp: path.resolve(sourceApp),
    iconMtimeMs: iconStat ? Math.trunc(iconStat.mtimeMs) : 0,
    iconSize: iconStat ? iconStat.size : 0
  };
}

function sameStamp(a, b) {
  if (!a || !b) return false;
  const keys = Object.keys(b);
  return keys.every(key => a[key] === b[key]);
}

function findSourceAppBundle(electronExe) {
  const candidate = path.resolve(electronExe, '..', '..', '..');
  if (!candidate.endsWith('.app')) return null;
  if (!fs.existsSync(path.join(candidate, 'Contents', 'Info.plist'))) return null;
  if (!fs.existsSync(path.join(candidate, 'Contents', 'Frameworks'))) return null;
  return candidate;
}

function prepareMacDevApp({ electronExe, cacheRoot, pkg, iconPng }) {
  const sourceApp = findSourceAppBundle(electronExe);
  if (!sourceApp) return null;

  const { devAppName, bundleId, version } = devAppConfig(pkg);
  const devApp = path.join(cacheRoot, `${devAppName}.app`);
  const devExe = path.join(devApp, 'Contents', 'MacOS', 'Electron');
  const stampFile = path.join(cacheRoot, 'stamp.json');
  const expectedStamp = computeStamp({ sourceApp, devAppName, bundleId, version, iconPng });

  if (sameStamp(readJson(stampFile), expectedStamp) && fs.existsSync(devExe)) {
    return { appPath: devApp, executablePath: devExe, rebuilt: false };
  }

  fs.mkdirSync(cacheRoot, { recursive: true });
  const stagingApp = path.join(cacheRoot, `${devAppName}.app.staging-${process.pid}`);
  const backupApp = path.join(cacheRoot, `${devAppName}.app.old-${process.pid}`);
  fs.rmSync(stagingApp, { recursive: true, force: true });

  try {
    cloneAppBundle(sourceApp, stagingApp);

    const resourcesDir = path.join(stagingApp, 'Contents', 'Resources');
    const icnsReady = buildIcns(iconPng, path.join(resourcesDir, 'app.icns'));
    if (icnsReady) fs.rmSync(path.join(resourcesDir, 'electron.icns'), { force: true });

    const plistUpdates = {
      CFBundleName: devAppName,
      CFBundleDisplayName: devAppName,
      CFBundleIdentifier: bundleId,
      CFBundleShortVersionString: version,
      CFBundleVersion: version
    };
    if (icnsReady) plistUpdates.CFBundleIconFile = 'app.icns';
    setPlistStrings(path.join(stagingApp, 'Contents', 'Info.plist'), plistUpdates);

    // Swap staged bundle into place cleanly.
    const hadPrevious = fs.existsSync(devApp);
    if (hadPrevious) {
      fs.rmSync(backupApp, { recursive: true, force: true });
      fs.renameSync(devApp, backupApp);
    }
    try {
      fs.renameSync(stagingApp, devApp);
    } catch (error) {
      if (hadPrevious && fs.existsSync(backupApp) && !fs.existsSync(devApp)) {
        fs.renameSync(backupApp, devApp);
      }
      throw error;
    }
    if (hadPrevious) fs.rmSync(backupApp, { recursive: true, force: true });

    const now = new Date();
    fs.utimesSync(devApp, now, now);
    fs.writeFileSync(stampFile, JSON.stringify(expectedStamp, null, 2) + '\n');
    return { appPath: devApp, executablePath: devExe, rebuilt: true };
  } finally {
    fs.rmSync(stagingApp, { recursive: true, force: true });
  }
}

function resolveElectronExecutable({
  platform = process.platform,
  electronExe,
  desktopRoot,
  cacheRoot = path.join(desktopRoot, 'node_modules', '.cache', '2pixelhack-dev'),
  pkg,
  iconPng = path.join(desktopRoot, 'resources', 'icon.png'),
  warn = message => console.warn(message)
}) {
  if (platform !== 'darwin') return electronExe;
  try {
    const prepared = prepareMacDevApp({ electronExe, cacheRoot, pkg, iconPng });
    if (prepared?.executablePath) return prepared.executablePath;
  } catch (error) {
    warn(`Could not prepare macOS dev app bundle; falling back to Electron: ${error.message}`);
  }
  return electronExe;
}

function main() {
  const desktopRoot = path.resolve(__dirname, '..');
  const pkg = require(path.join(desktopRoot, 'package.json'));
  const electronExe = require('electron');
  const executable = resolveElectronExecutable({ electronExe, desktopRoot, pkg });
  const args = [desktopRoot, ...process.argv.slice(2)];

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, args, { cwd: desktopRoot, env, stdio: 'inherit', windowsHide: false });
  let closed = false;
  child.on('error', error => {
    console.error(`Could not start ${executable}: ${error.message}`);
    process.exit(1);
  });
  child.on('close', (code, signal) => {
    closed = true;
    if (code === null) {
      console.error(executable, 'exited with signal', signal);
      process.exit(1);
    }
    process.exit(code);
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGUSR2']) {
    process.on(signal, () => {
      if (!closed) child.kill(signal);
    });
  }
}

if (require.main === module) main();

module.exports = { devAppConfig, prepareMacDevApp, resolveElectronExecutable };
