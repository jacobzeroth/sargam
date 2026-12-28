#!/usr/bin/env node
/*
 * tools/audit-static.js — dependency-free static audit for Sargam's browser app.
 *
 * Checks:
 *   1. Bare function calls inside src/app/01..08 that are neither defined locally
 *      nor resolvable through an exported window/SargamApp global (potential ReferenceError).
 *   2. Thin forwarder wrappers `function f(...) { if (global.f) ... global.f(...); }`
 *      whose delegate target is never exported anywhere (broken / dead delegates).
 *   3. `global.X(...)` / `SargamApp.X(...)` (and local `App.X(...)` alias) member calls
 *      whose target is not exported by any module.
 *   4. DOM ids referenced from JS ($('id'), getElementById('id')) missing from index.template.html,
 *      duplicate ids in the template, and interactive template ids never referenced in JS.
 *   5. Inline event handlers (onclick=, oninput=, …) in the template calling functions
 *      that are not exposed as window globals.
 *   6. Root-cause helper: names called from other modules / used as wrapper targets that
 *      exist as real local functions in some module but were never exported.
 *
 * Usage: node tools/audit-static.js [--json] [--no-info]
 * Exit code: 0 = no errors, 1 = errors found.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const APP_DIR = path.join(SRC, 'app');
const TEMPLATE = path.join(SRC, 'index.template.html');
const LIBS = ['palettes.js', 'language-engine.js', 'audio-analysis.js', 'demo-tracks.js', 'demo-synth.js', 'film-renderer.js'];
const APP_FILES = ['01-core.js', '02-player.js', '03-analysis.js', '04-lyrics.js', '05-import.js', '06-export.js', '07-ui.js', '09-discover.js', '08-boot.js'];

const JS_BUILTINS = new Set([
  'Array', 'ArrayBuffer', 'Atomics', 'BigInt', 'BigInt64Array', 'BigUint64Array', 'Boolean', 'DataView', 'Date', 'Error', 'EvalError',
  'Float32Array', 'Float64Array', 'Function', 'Int8Array', 'Int16Array', 'Int32Array', 'Intl', 'JSON', 'Map', 'Math', 'Number', 'Object',
  'Promise', 'Proxy', 'RangeError', 'ReferenceError', 'Reflect', 'RegExp', 'Set', 'SharedArrayBuffer', 'String', 'Symbol', 'SyntaxError',
  'TypeError', 'URIError', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'WeakMap', 'WeakSet', 'WebAssembly',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'unescape',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'fetch', 'atob', 'btoa', 'structuredClone', 'createImageBitmap', 'reportError',
  'window', 'document', 'navigator', 'location', 'history', 'screen', 'performance', 'console', 'localStorage', 'sessionStorage',
  'Audio', 'AudioContext', 'webkitAudioContext', 'AudioBuffer', 'OfflineAudioContext', 'Blob', 'File', 'FileReader', 'FormData', 'Headers',
  'Image', 'ImageBitmap', 'MediaRecorder', 'MediaStream', 'MediaStreamAudioDestinationNode', 'Path2D', 'TextDecoder', 'TextEncoder',
  'URL', 'URLSearchParams', 'Event', 'CustomEvent', 'DOMException', 'AbortController', 'AbortSignal', 'OffscreenCanvas', 'WebSocket',
  'Worker', 'CSS', 'HTMLElement', 'Node', 'Element', 'DOMParser', 'XMLHttpRequest', 'AudioDecoder', 'VideoFrame',
  'alert', 'confirm', 'prompt', 'devicePixelRatio', 'innerWidth', 'innerHeight', 'getComputedStyle', 'matchMedia', 'scrollTo', 'open', 'close',
  'globalThis', 'self', 'top', 'parent', 'frames', 'undefined', 'NaN', 'Infinity',
  // reserved words that can look like calls
  'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new', 'in', 'of', 'do', 'else', 'delete', 'void', 'throw',
  'instanceof', 'yield', 'await', 'case', 'with', 'super', 'this', 'import', 'export', 'class', 'extends', 'try', 'finally', 'let', 'const', 'var',
  '__importDefault', 'require'
]);

/* ── Source cleaner: blanks comments, strings, regex and template text while preserving offsets/newlines ── */
function stripNonCode(src) {
  const out = src.split('');
  const n = src.length;
  const blank = (a, b) => { for (let k = a; k < Math.min(b, n); k++) { const ch = out[k]; if (ch !== '\n' && ch !== '\r') out[k] = ' '; } };
  const isWord = (ch) => /[\w$]/.test(ch || '');
  const KW_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'delete', 'throw', 'new', 'yield', 'await', 'instanceof']);
  function regexAllowedAt(idx) {
    let j = idx - 1;
    while (j >= 0 && /\s/.test(src[j])) j--;
    if (j < 0) return true;
    const c = src[j];
    if ('(=,:;[!&|?{}+-*%^~<>'.includes(c)) return true;
    if (isWord(c)) {
      let k = j;
      while (k >= 0 && isWord(src[k])) k--;
      return KW_BEFORE_REGEX.has(src.slice(k + 1, j + 1));
    }
    return false;
  }
  function scan(start, stopAtBrace) {
    let i = start, depth = 0;
    while (i < n) {
      const c = src[i], c2 = src[i + 1];
      if (c === '/' && c2 === '/') { let j = i; while (j < n && src[j] !== '\n') j++; blank(i, j); i = j; continue; }
      if (c === '/' && c2 === '*') { let j = src.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; blank(i, j); i = j; continue; }
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === c) { j++; break; }
          if (src[j] === '\n') break;
          j++;
        }
        blank(i, j); i = j; continue;
      }
      if (c === '`') {
        out[i] = ' '; i++;
        while (i < n) {
          if (src[i] === '\\') { blank(i, i + 2); i += 2; continue; }
          if (src[i] === '`') { out[i] = ' '; i++; break; }
          if (src[i] === '$' && src[i + 1] === '{') {
            out[i] = ' '; out[i + 1] = ' '; i += 2;
            i = scan(i, true);
            if (i < n && src[i] === '}') { out[i] = ' '; i++; }
            continue;
          }
          if (src[i] !== '\n' && src[i] !== '\r') out[i] = ' ';
          i++;
        }
        continue;
      }
      if (c === '/' && regexAllowedAt(i)) {
        let j = i + 1, inClass = false, closed = false;
        while (j < n) {
          const d = src[j];
          if (d === '\\') { j += 2; continue; }
          if (d === '\n' || d === '\r') break;
          if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) { j++; closed = true; break; }
          j++;
        }
        if (closed) { blank(i, j); i = j; continue; }
      }
      if (c === '{') depth++;
      if (c === '}' && stopAtBrace) { if (depth === 0) return i; depth--; }
      i++;
    }
    return i;
  }
  scan(0, false);
  return out.join('');
}

function lineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}
function matchBrace(code, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < code.length; i++) {
    const c = code[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function snippetAt(rawSrc, offset) {
  const lineStart = rawSrc.lastIndexOf('\n', offset - 1) + 1;
  let lineEnd = rawSrc.indexOf('\n', offset); if (lineEnd < 0) lineEnd = rawSrc.length;
  return rawSrc.slice(lineStart, lineEnd).trim().slice(0, 150);
}

/* ── Module parsing ── */
function parseModule(file) {
  const raw = fs.readFileSync(path.join(APP_DIR, file), 'utf8');
  const code = stripNonCode(raw);
  const lineOf = lineIndex(raw);
  const mod = { file, raw, code, lineOf, funcs: [], localNames: new Set(), appExports: [], globalExports: [], memberCalls: [] };

  // function declarations (including forwarders and duplicates)
  const fnRe = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/g;
  let m;
  while ((m = fnRe.exec(code))) {
    const name = m[1];
    const openIdx = code.indexOf('{', m.index);
    const closeIdx = matchBrace(code, openIdx);
    const body = closeIdx > 0 ? code.slice(openIdx, closeIdx + 1) : '';
    const headerLine = lineOf(m.index);
    let forwarder = null;
    const fwdRe = new RegExp('^\\s*\\{\\s*if\\s*\\(\\s*(global|SargamApp)\\.' + name + '\\s*\\)\\s*(?:return\\s+)?\\1\\.' + name + '\\s*\\(([^;{}]*)\\)\\s*;?\\s*\\}\\s*$');
    const fm = body.match(fwdRe);
    if (fm) forwarder = { obj: fm[1], target: name, args: fm[2].trim() };
    mod.funcs.push({ name, line: headerLine, offset: m.index, endOffset: closeIdx, isForwarder: !!forwarder, forwarder, body, snippet: snippetAt(raw, m.index) });
    mod.localNames.add(name);
  }
  // const/let/var names (so local helpers like `const $ = (...) =>` resolve; calls only checked against functions but locals shadow)
  const varRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g;
  while ((m = varRe.exec(code))) mod.localNames.add(m[1]);
  // parameters of functions / arrows / catch bindings are local names too
  const addParams = (str) => {
    str.split(',').forEach((part) => {
      const id = (part.split('=')[0].match(/[A-Za-z_$][\w$]*/g) || []).pop();
      if (id) mod.localNames.add(id);
    });
  };
  const paramRe = /\bfunction\b[^(]*\(([^)]*)\)/g;
  while ((m = paramRe.exec(code))) addParams(m[1]);
  const arrowParenRe = /\(([^()]*)\)\s*=>/g;
  while ((m = arrowParenRe.exec(code))) addParams(m[1]);
  const arrowSingleRe = /\b([A-Za-z_$][\w$]*)\s*=>/g;
  while ((m = arrowSingleRe.exec(code))) mod.localNames.add(m[1]);
  const catchRe = /\bcatch\s*\(([^)]*)\)/g;
  while ((m = catchRe.exec(code))) addParams(m[1]);
  // a few aliases that are known to hold SargamApp
  const aliasRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*global\.SargamApp\b/g;
  mod.appAliases = new Set(['SargamApp']);
  while ((m = aliasRe.exec(code))) mod.appAliases.add(m[1]);

  // exports (keep simple RHS identifier so wrapper re-exports can be followed)
  function captureRhs(afterIdx) {
    const mm = code.slice(afterIdx).match(/^[ \t]*([A-Za-z_$][\w$]*)[ \t]*(?:;|\n|$)/);
    return mm ? mm[1] : null;
  }
  const expRe = /\bglobal\.SargamApp\.([A-Za-z_$][\w$]*)\s*=(?!=)/g;
  while ((m = expRe.exec(code))) mod.appExports.push({ name: m[1], line: lineOf(m.index), rhs: captureRhs(expRe.lastIndex), offset: m.index });
  const gExpRe = /\b(?:global|window)\.([A-Za-z_$][\w$]*)\s*=(?!=)/g;
  while ((m = gExpRe.exec(code))) { if (m[1] !== 'SargamApp') mod.globalExports.push({ name: m[1], line: lineOf(m.index), rhs: captureRhs(gExpRe.lastIndex), offset: m.index }); }
  return mod;
}

function effectiveDecl(mod, name) {
  for (let i = mod.funcs.length - 1; i >= 0; i--) if (mod.funcs[i].name === name) return mod.funcs[i];
  return null;
}

function parseLibApiKeys(file) {
  const raw = fs.readFileSync(path.join(SRC, file), 'utf8');
  const code = stripNonCode(raw);
  const keys = new Set();
  // find `global.SargamLang = API` etc → locate `const/var API = {` or `global.SargamFilm = {`
  const assignRe = /global\.(Sargam[A-Za-z]+)\s*=\s*(API|\{)/;
  const am = code.match(assignRe);
  if (!am) return { keys, objects: new Set() };
  const objName = am[2];
  let objStart = -1;
  if (objName === 'API') {
    const apiRe = /\b(?:const|let|var)\s+API\s*=\s*\{/;
    const mm = apiRe.exec(code);
    if (mm) objStart = code.indexOf('{', mm.index);
  } else {
    objStart = code.indexOf('{', am.index + am[0].length - 1);
  }
  if (objStart >= 0) {
    const objEnd = matchBrace(code, objStart);
    const block = code.slice(objStart, objEnd + 1);
    // top-level keys only
    let depth = 0;
    for (let i = 0; i < block.length; i++) {
      const c = block[i];
      if (c === '{') { depth++; continue; }
      if (c === '}') { depth--; continue; }
      if (depth !== 1) continue;
      const rest = block.slice(i);
      const km = rest.match(/^\s*([A-Za-z_$][\w$]*)\s*(?::|\(|,|\})/);
      if (km && !JS_BUILTINS.has(km[1])) { keys.add(km[1]); i += km[0].length - 1; }
    }
  }
  return { keys, objects: new Set([am[1]]) };
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const showInfo = !args.includes('--no-info');

  const modules = APP_FILES.map(parseModule);
  const byFile = new Map(modules.map((m) => [m.file, m]));

  // Global export universe
  const globalExports = new Map(); // name -> [{file,line,kind}]
  const appExports = new Map();
  const addExp = (map, name, info) => { if (!map.has(name)) map.set(name, []); map.get(name).push(info); };
  for (const mod of modules) {
    for (const e of mod.globalExports) addExp(globalExports, e.name, { file: mod.file, line: e.line });
    for (const e of mod.appExports) addExp(appExports, e.name, { file: mod.file, line: e.line });
  }
  const libExports = new Map();
  for (const lib of LIBS) {
    const { keys, objects } = parseLibApiKeys(lib);
    for (const k of keys) addExp(libExports, k, { file: lib, line: 0, kind: 'lib-api' });
    for (const o of objects) { addExp(globalExports, o, { file: lib, line: 0, kind: 'lib-object' }); }
  }
  // library data globals
  addExp(globalExports, 'SARGAM_PALETTES', { file: 'palettes.js', line: 1564, kind: 'lib-object' });
  addExp(globalExports, 'SARGAM_DEMOS', { file: 'demo-tracks.js', line: 497, kind: 'lib-object' });
  const callableGlobals = new Set([...globalExports.keys(), ...libExports.keys()]);
  const callableApp = new Set(appExports.keys());

  const errors = [];
  const warnings = [];
  const infos = [];
  const err = (cat, msg, meta = {}) => errors.push(Object.assign({ cat, msg }, meta));
  const warn = (cat, msg, meta = {}) => warnings.push(Object.assign({ cat, msg }, meta));
  const info = (cat, msg, meta = {}) => infos.push(Object.assign({ cat, msg }, meta));

  /* A) function declarations: forwarders / resolution */
  // Collect export records; resolve which exports actually reach a real implementation
  // (wrapper re-exports are followed until a non-wrapper implementation is reached).
  const exportRecs = [];
  for (const mod of modules) {
    for (const e of mod.appExports) exportRecs.push({ scope: 'app', name: e.name, line: e.line, rhs: e.rhs, file: mod.file, mod });
    for (const e of mod.globalExports) exportRecs.push({ scope: 'global', name: e.name, line: e.line, rhs: e.rhs, file: mod.file, mod });
  }
  for (const rec of exportRecs) {
    rec.decl = rec.rhs ? effectiveDecl(rec.mod, rec.rhs) : null;
    rec.isWrapperExport = !!(rec.decl && rec.decl.isForwarder);
  }
  const realGlobal = new Set();
  const realApp = new Set();
  for (const lib of LIBS) {
    const { keys, objects } = parseLibApiKeys(lib);
    for (const k of keys) realGlobal.add(k);
    for (const o of objects) realGlobal.add(o);
  }
  realGlobal.add('SARGAM_PALETTES'); realGlobal.add('SARGAM_DEMOS');
  const settleExports = () => {
    let changed = false;
    for (const rec of exportRecs) {
      const targetSet = rec.scope === 'global' ? realGlobal : realApp;
      if (targetSet.has(rec.name)) continue;
      if (!rec.isWrapperExport) { targetSet.add(rec.name); changed = true; continue; }
      const f = rec.decl.forwarder;
      const depSet = f.obj === 'global' ? realGlobal : realApp;
      if (depSet.has(f.target)) { targetSet.add(rec.name); changed = true; }
    }
    return changed;
  };
  for (let pass = 0; pass < 30 && settleExports(); pass++) { /* fixpoint */ }

  const realFunctions = new Map(); // module -> Set of non-forwarder function names
  const forwarders = [];
  for (const mod of modules) {
    const reals = new Set();
    for (const f of mod.funcs) if (!f.isForwarder) reals.add(f.name);
    for (const f of mod.funcs) {
      if (!f.isForwarder) continue;
      const shadowed = reals.has(f.name) || effectiveDecl(mod, f.name) !== f;
      const realSet = f.forwarder.obj === 'global' ? realGlobal : realApp;
      const targetKnown = realSet.has(f.forwarder.target);
      const exportedBy = exportRecs.filter((r) => r.decl === f).map((r) => `${r.scope === 'global' ? 'window.' : 'SargamApp.'}${r.name}`);
      const selfRecursive = f.forwarder.target === f.name && !shadowed && !targetKnown;
      forwarders.push({ file: mod.file, line: f.line, name: f.name, obj: f.forwarder.obj, target: f.forwarder.target, shadowed, targetKnown, selfRecursive, exportedBy, args: f.forwarder.args });
      if (shadowed) {
        info('dead-forwarder', `Dead forwarder (shadowed by a real local function of the same name): ${mod.file}:${f.line} ${f.name}()`, { file: mod.file, line: f.line, name: f.name });
      } else if (!targetKnown) {
        let extra = '';
        if (selfRecursive) extra = ` — this wrapper is exported under the same name (${exportedBy.join(' / ')}), so calling it recurses into itself until a stack overflow`;
        else if (exportedBy.length) extra = ` — yet this wrapper IS exported as ${exportedBy.join(' / ')} (callers silently get undefined or a TypeError)`;
        const msg = `Broken delegate: ${mod.file}:${f.line} wrapper ${f.name}() forwards to ${f.forwarder.obj}.${f.forwarder.target}, which resolves to no real implementation${extra}.`;
        err('broken-delegate', msg, { file: mod.file, line: f.line, name: f.name, target: `${f.forwarder.obj}.${f.forwarder.target}`, exportedAs: exportedBy, selfRecursive });
      }
    }
    realFunctions.set(mod.file, reals);
  }

  /* B) bare calls unresolved */
  const unresolved = new Map(); // name -> occurrences
  const resolvedViaGlobal = new Map();
  const callRe = /\b([A-Za-z_$][\w$]*)\s*\(/g;
  for (const mod of modules) {
    const code = mod.code;
    let m;
    callRe.lastIndex = 0;
    while ((m = callRe.exec(code))) {
      const name = m[1];
      // skip member access `.name(`
      let j = m.index - 1;
      while (j >= 0 && /\s/.test(code[j])) j--;
      if (j >= 0 && (code[j] === '.' || code[j] === '?')) continue;
      // skip declarations `function name(` and method shorthand/object literal keys
      const before = code.slice(Math.max(0, m.index - 20), m.index);
      if (/\bfunction\s*$/.test(before)) continue;
      // skip `function* name(` etc.
      // skip object literal shorthand method `name(...) {` when preceded by `{` or `,` and followed by `) {` — heuristic
      const closeParen = code.indexOf(')', m.index + m[0].length - 1);
      const after = code.slice(closeParen + 1, closeParen + 8);
      if (/^\s*\{/.test(after) && j >= 0 && (code[j] === '{' || code[j] === ',' || code[j] === '*' || code[j] === '}' || /^get\s|^set\s/.test(before))) {
        if (code[j] === ',' && /\b(?:const|let|var)\b/.test(code.slice(Math.max(0, m.index - 80), m.index))) { /* destructuring default? ignore */ }
        else continue;
      }
      if (JS_BUILTINS.has(name)) continue;
      if (mod.localNames.has(name)) continue;
      // skip labels / control: `foo:` not matched because requires `(`
      const line = mod.lineOf(m.index);
      // skip if this occurrence is inside a string-ish area (already blanked) — fine
      if (realGlobal.has(name)) {
        if (!resolvedViaGlobal.has(name)) resolvedViaGlobal.set(name, []);
        resolvedViaGlobal.get(name).push({ file: mod.file, line });
        continue;
      }
      if (!unresolved.has(name)) unresolved.set(name, []);
      unresolved.get(name).push({ file: mod.file, line, snippet: snippetAt(mod.raw, m.index) });
    }
  }
  // Deduplicate by (name,file,line)
  for (const [name, occ] of unresolved) {
    const seen = new Set();
    const uniq = occ.filter((o) => { const k = o.file + ':' + o.line; if (seen.has(k)) return false; seen.add(k); return true; });
    const definedIn = modules.filter((m) => realFunctions.get(m.file).has(name)).map((m) => `${m.file}:${m.funcs.find((f) => f.name === name && !f.isForwarder).line}`);
    const isExport = appExports.has(name) || globalExports.has(name);
    const detail = definedIn.length
      ? `defined locally in ${definedIn.join(', ')} but never exported to window.SargamApp / window`
      : 'not defined by any module or library';
    const msg = `Unresolved bare call ${name}() at ${uniq.map((o) => o.file + ':' + o.line).join(', ')} — ${detail}.`;
    const meta = { name, occurrences: uniq, definedIn, isExport };
    if (uniq.some((o) => o.file === '01-core.js' || o.file === '02-player.js' || o.file === '03-analysis.js' || o.file === '04-lyrics.js' || o.file === '05-import.js' || o.file === '06-export.js' || o.file === '07-ui.js' || o.file === '08-boot.js')) {
      err('unresolved-call', msg, meta);
      if (definedIn.length) warn('missing-export', `Root cause for ${name}: defined in ${definedIn.join(', ')} but missing from SargamApp/global exports (owner module needs to export it).`, { name, definedIn });
    }
  }

  /* C) member calls on SargamApp / App / global */
  for (const mod of modules) {
    const code = mod.code;
    for (const alias of mod.appAliases) {
      const re = new RegExp('(?<![\\w$.])' + alias.replace(/\$/g, '\\$') + '\\.([A-Za-z_$][\\w$]*)\\s*\\(', 'g');
      let m;
      while ((m = re.exec(code))) {
        const name = m[1];
        if (JS_BUILTINS.has(name)) continue;
        if (!realApp.has(name)) {
          err('bad-app-member-call', `Call to ${alias}.${name}() in ${mod.file}:${mod.lineOf(m.index)} but no module exports SargamApp.${name}.`, { file: mod.file, line: mod.lineOf(m.index), name, alias });
        }
      }
    }
    const gRe = /(?<![\w$.])global\.([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = gRe.exec(code))) {
      const name = m[1];
      if (JS_BUILTINS.has(name)) continue;
      if (!realGlobal.has(name)) {
        err('bad-global-member-call', `Call to global.${name}() in ${mod.file}:${mod.lineOf(m.index)} but no module exports window.${name}.`, { file: mod.file, line: mod.lineOf(m.index), name });
      }
    }
  }

  /* D) DOM ids */
  const templateRaw = fs.readFileSync(TEMPLATE, 'utf8');
  const templateIds = new Map(); // id -> [{line, tag}]
  const tLines = templateRaw.split('\n');
  const idRe = /\bid\s*=\s*["']([^"']+)["']/g;
  tLines.forEach((ln, idx) => {
    let m;
    idRe.lastIndex = 0;
    while ((m = idRe.exec(ln))) {
      const tagM = ln.slice(0, m.index).match(/<([A-Za-z0-9]+)\b[^<>]*$/);
      const tag = tagM ? tagM[1].toLowerCase() : '?';
      if (!templateIds.has(m[1])) templateIds.set(m[1], []);
      templateIds.get(m[1]).push({ line: idx + 1, tag });
    }
  });
  for (const [id, occ] of templateIds) {
    if (occ.length > 1) err('duplicate-id', `Duplicate id="${id}" in index.template.html at lines ${occ.map((o) => o.line).join(', ')}.`, { id, lines: occ.map((o) => o.line) });
  }
  // JS $('id') references
  const jsIdRefs = new Map(); // id -> [{file,line}]
  const jsAllText = modules.map((m) => m.raw).join('\n');
  for (const mod of modules) {
    const re = /(?:\$|getElementById)\s*\(\s*['"]([A-Za-z][\w-]*)['"]\s*\)/g;
    let m;
    while ((m = re.exec(mod.raw))) {
      const id = m[1];
      if (!jsIdRefs.has(id)) jsIdRefs.set(id, []);
      jsIdRefs.get(id).push({ file: mod.file, line: mod.lineOf(m.index) });
    }
    // selectors like qs('#foo ...') / closest('#foo')
    const selRe = /(['"`])((?:[^'"`\\]|\\.)*?)\1/g;
    while ((m = selRe.exec(mod.raw))) {
      const str = m[2];
      const hashRe = /#([A-Za-z][\w-]*)/g;
      let hm;
      while ((hm = hashRe.exec(str))) {
        // skip hex color literals purely numeric/hex? only ids starting with letter; CSS colors like #fff are letters too — filter: must be followed by non-hex or contain '-' or >3 chars or known id
        const id = hm[1];
        if (/^[0-9a-fA-F]{3,8}$/.test(id) && !templateIds.has(id)) continue; // colour literal
        const idxInRaw = m.index + 1 + hm.index + 1;
        if (!jsIdRefs.has(id)) jsIdRefs.set(id, []);
        jsIdRefs.get(id).push({ file: mod.file, line: mod.lineOf(idxInRaw), via: 'selector' });
      }
    }
  }
  // ids rendered dynamically by JS (innerHTML / templates), e.g. <canvas id="energyCanvas">
  const jsDynamicIds = new Map();
  for (const mod of modules) {
    const dre = /\bid\s*=\s*["']([A-Za-z][\w-]*)["']/g;
    let dm;
    while ((dm = dre.exec(mod.raw))) {
      const id = dm[1];
      if (!jsDynamicIds.has(id)) jsDynamicIds.set(id, []);
      jsDynamicIds.get(id).push({ file: mod.file, line: mod.lineOf(dm.index) });
    }
  }
  let dynamicOnlyRefs = 0;
  for (const [id, refs] of jsIdRefs) {
    if (!templateIds.has(id)) {
      if (jsDynamicIds.has(id)) { dynamicOnlyRefs++; continue; }
      const uniq = []; const seen = new Set();
      for (const r of refs) { const k = r.file + ':' + r.line; if (!seen.has(k)) { seen.add(k); uniq.push(r); } }
      err('missing-dom-id', `JS references #${id} (${uniq.map((r) => r.file + ':' + r.line).join(', ')}) but index.template.html has no id="${id}" and no module renders it dynamically.`, { id, refs: uniq });
    }
  }
  if (dynamicOnlyRefs) info('dynamic-dom-id', `${dynamicOnlyRefs} JS-referenced id(s) are rendered dynamically by app modules (not in index.template.html): ${[...jsIdRefs.keys()].filter((id) => !templateIds.has(id) && jsDynamicIds.has(id)).join(', ')}.`);
  // interactive template ids not referenced anywhere in JS
  const tHtml = templateRaw;
  const tagRe = /<([a-zA-Z][\w-]*)\b([^>]*)>/g;
  let tm;
  const interactive = new Set(['button', 'input', 'select', 'textarea', 'a', 'summary', 'details']);
  const unwired = [];
  while ((tm = tagRe.exec(tHtml))) {
    const tag = tm[1].toLowerCase();
    const attrs = tm[2] || '';
    const isInteractive = interactive.has(tag) || /\brole\s*=\s*["'](?:button|tab|switch|checkbox|slider)["']/.test(attrs);
    if (!isInteractive) continue;
    const im = attrs.match(/\bid\s*=\s*["']([^"']+)["']/);
    if (!im) continue;
    const id = im[1];
    const line = tHtml.slice(0, tm.index).split('\n').length;
    const mentioned = new RegExp('(?:^|[^\\w-])' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[^\\w-]|$)').test(jsAllText);
    if (!mentioned) unwired.push({ id, tag, line });
  }
  for (const u of unwired) warn('unwired-control', `Interactive element <${u.tag} id="${u.id}"> (index.template.html:${u.line}) is never referenced by any app module.`, u);

  /* E) inline handlers in template */
  let inlineHandlers = 0;
  const inlineRe = /\son(click|input|change|keydown|keyup|keypress|mousedown|mouseup|pointerdown|pointerup|submit|focus|blur|drop|dragover|dragleave|toggle)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let im;
  while ((im = inlineRe.exec(tHtml))) {
    inlineHandlers++;
    const codeStr = im[3] != null ? im[3] : im[4];
    const line = tHtml.slice(0, im.index).split('\n').length;
    const cre = /([A-Za-z_$][\w$]*)\s*\(/g;
    let cm;
    while ((cm = cre.exec(codeStr))) {
      const name = cm[1];
      if (JS_BUILTINS.has(name)) continue;
      if (!realGlobal.has(name)) err('inline-handler-missing', `Inline on${im[1]} in index.template.html:${line} calls ${name}(), which is not a window global.`, { line, name, handler: codeStr.slice(0, 120) });
    }
  }
  if (!inlineHandlers) info('inline-handlers', 'No inline on* handlers found in index.template.html (all wiring is via addEventListener).');

  /* F) extra diagnostics: functions called cross-module that exist locally but aren't exported anywhere */
  const missingExportNames = new Set();
  for (const [name] of unresolved) {
    for (const mod of modules) {
      if (realFunctions.get(mod.file).has(name) && !realApp.has(name) && !realGlobal.has(name)) missingExportNames.add(name);
    }
  }
  for (const f of forwarders) {
    if (!f.targetKnown && f.obj === 'global') {
      for (const mod of modules) {
        if (realFunctions.get(mod.file).has(f.target) && !realApp.has(f.target) && !realGlobal.has(f.target)) missingExportNames.add(f.target);
      }
    }
  }

  const result = {
    summary: {
      modules: modules.length,
      functionsDeclared: modules.reduce((n, m) => n + m.funcs.length, 0),
      forwarders: forwarders.length,
      deadForwarders: forwarders.filter((f) => f.shadowed).length,
      brokenDelegates: forwarders.filter((f) => !f.shadowed && !f.targetKnown).length,
      appExports: appExports.size,
      globalExports: globalExports.size,
      bareCallNamesResolvedViaGlobal: resolvedViaGlobal.size,
      unresolvedCalls: [...unresolved.values()].reduce((n, a) => n + a.length, 0),
      templateIds: templateIds.size,
      jsIdRefs: jsIdRefs.size,
      inlineHandlers,
      errors: errors.length,
      warnings: warnings.length,
      infos: infos.length,
    },
    unresolvedCalls: [...unresolved.entries()].map(([name, occ]) => ({ name, occurrences: occ })),
    brokenDelegates: forwarders.filter((f) => !f.shadowed && !f.targetKnown),
    deadForwarders: forwarders.filter((f) => f.shadowed),
    missingExportRootCauses: [...missingExportNames],
    errors, warnings, infos,
  };

  if (asJson) { console.log(JSON.stringify(result, null, 2)); process.exit(errors.length ? 1 : 0); }

  const out = [];
  const p = (s = '') => out.push(s);
  p('SARGAM STATIC AUDIT — src/app/01..08 + index.template.html');
  p('='.repeat(92));
  p(`Modules: ${modules.length} · function decls: ${result.summary.functionsDeclared} · forwarders: ${result.summary.forwarders} (dead/shadowed: ${result.summary.deadForwarders}, broken: ${result.summary.brokenDelegates})`);
  p(`Exports: SargamApp=${appExports.size}, window=${globalExports.size} (+libs ${libExports.size}) · bare-call names resolved via globals: ${resolvedViaGlobal.size}`);
  p(`Template ids: ${templateIds.size} · JS id refs: ${jsIdRefs.size} · inline handlers: ${inlineHandlers}`);
  p('');
  p(`ERRORS (${errors.length})`);
  p('-'.repeat(92));
  errors.forEach((e, i) => p(`${i + 1}. [${e.cat}] ${e.msg}`));
  if (!errors.length) p('  (none)');
  p('');
  p(`WARNINGS (${warnings.length})`);
  p('-'.repeat(92));
  warnings.forEach((e, i) => p(`${i + 1}. [${e.cat}] ${e.msg}`));
  if (!warnings.length) p('  (none)');
  if (showInfo) {
    p('');
    p(`INFO (${infos.length})`);
    p('-'.repeat(92));
    infos.slice(0, 60).forEach((e, i) => p(`${i + 1}. [${e.cat}] ${e.msg}`));
    if (infos.length > 60) p(`  … ${infos.length - 60} more`);
    p('');
    p('EXPORTED GLOBALS USED AS BARE CALLS (resolved): ' + [...resolvedViaGlobal.keys()].sort().join(', '));
  }
  console.log(out.join('\n'));
  process.exit(errors.length ? 1 : 0);
}

main();
