// Generate the Bubblewrap TWA Android project from android/twa/twa-manifest.json.
// Usage: node android/gen-twa.mjs
//
// Needs @bubblewrap/core available locally, either:
//   - via env BUBBLEWRAP_CORE=/path/to/@bubblewrap/core (folder containing package.json), or
//   - anywhere in the npx cache after running `npx @bubblewrap/cli doctor` once, or
//   - installed in this project (`npm i -D @bubblewrap/core`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

function findCore() {
  if (process.env.BUBBLEWRAP_CORE) {
    return path.join(process.env.BUBBLEWRAP_CORE, 'package.json');
  }
  const roots = [
    path.join(os.homedir(), 'AppData', 'Local', 'npm-cache', '_npx'),
    path.join(os.homedir(), '.npm', '_npx'),
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const dir of fs.readdirSync(root)) {
      const pkg = path.join(root, dir, 'node_modules', '@bubblewrap', 'core', 'package.json');
      if (fs.existsSync(pkg)) return pkg;
    }
  }
  return '@bubblewrap/core';
}

const CORE_PKG = findCore();
const require = createRequire(path.isAbsolute(CORE_PKG) ? CORE_PKG : path.join(process.cwd(), 'package.json'));
const core = require(path.isAbsolute(CORE_PKG) ? CORE_PKG : '@bubblewrap/core');

const DIR = path.resolve(import.meta.dirname, 'twa');
const manifestPath = path.join(DIR, 'twa-manifest.json');
fs.mkdirSync(DIR, { recursive: true });

const json = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (json.signingKey && json.signingKey.path && !fs.existsSync(json.signingKey.path)) {
  // Allow moving the repo: keep the manifest's absolute path out of version control friction.
  const fallback = path.resolve(import.meta.dirname, 'keystore', 'sargam-upload.keystore');
  if (fs.existsSync(fallback)) {
    console.warn('signingKey.path not found, using', fallback);
    json.signingKey.path = fallback;
  }
}
const twaManifest = new core.TwaManifest(json);
const err = twaManifest.validate();
if (err) { console.error('Invalid TWA manifest:', err); process.exit(1); }
console.log('minSdk default:', core.TwaManifest.DEFAULT_MIN_SDK_VERSION ?? '(n/a)', '| minSdk:', twaManifest.minSdkVersion);

const log = new core.ConsoleLog('twa');
const gen = new core.TwaGenerator();
await gen.createTwaProject(DIR, twaManifest, log);
// Bubblewrap's build compares this checksum to decide whether to regenerate.
const checksum = crypto.createHash('sha1').update(fs.readFileSync(manifestPath)).digest('hex');
fs.writeFileSync(path.join(DIR, 'manifest-checksum.txt'), checksum);
console.log('TWA project generated in', DIR, '| checksum', checksum);
