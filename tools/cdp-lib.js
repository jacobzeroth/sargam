// Minimal Chrome DevTools Protocol driver for headless visual testing (no npm deps).
// Requires Node 22+ (global WebSocket + fetch) and a local Chrome install.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

function findChrome() {
  for (const c of CHROME_CANDIDATES) if (fs.existsSync(c)) return c;
  throw new Error('No Chrome/Edge found');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message + ' ' + (msg.error.data || '')));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
        if (this.events.length > 400) this.events.shift();
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, opts = {}) {
    const res = await this.send('Runtime.evaluate', {
      expression, awaitPromise: opts.awaitPromise !== false, returnByValue: true, userGesture: true,
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('Page exception: ' + (d.exception && (d.exception.description || d.exception.value) || d.text));
    }
    return res.result ? res.result.value : undefined;
  }
  async shot(file, opts = {}) {
    const params = { format: 'jpeg', quality: opts.quality || 82 };
    if (opts.fullPage) params.captureBeyondViewport = true;
    if (opts.clip) params.clip = opts.clip;
    const res = await this.send('Page.captureScreenshot', params);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    return file;
  }
  async click(x, y, opts = {}) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async clickSel(sel) {
    const r = await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({block:'center'}); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    if (!r) throw new Error('clickSel: not found ' + sel);
    await this.click(r.x, r.y);
    return r;
  }
  async type(text) {
    for (const ch of text) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    }
  }
  async key(key, code, keyCode) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode || 0, nativeVirtualKeyCode: keyCode || 0 });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode || 0, nativeVirtualKeyCode: keyCode || 0 });
  }
  async resize(w, h) {
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  }
  async waitFor(expr, timeoutMs = 20000, interval = 150) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try { if (await this.eval(expr) === true) return true; } catch (e) { /* retry */ }
      await sleep(interval);
    }
    throw new Error('waitFor timeout: ' + expr);
  }
}

async function launch(opts = {}) {
  const port = opts.port || 9333;
  const width = opts.width || 1600, height = opts.height || 1000;
  const profile = opts.profile || path.join(os.tmpdir(), 'opencode', 'cdp-profile-' + port);
  const args = [
    '--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
    '--window-size=' + width + ',' + height, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--disable-features=Translate,msEdgeTranslate',
    '--force-device-scale-factor=1', '--lang=en-US', 'about:blank',
  ];
  if (opts.headless !== false) args.unshift('--headless=new');
  const proc = spawn(findChrome(), args, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const page = list.find((t) => t.type === 'page');
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) { /* not up yet */ }
    await sleep(150);
  }
  if (!wsUrl) { proc.kill(); throw new Error('Chrome debug port not reachable'); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: opts.dpr || 1, mobile: !!opts.mobile });
  cdp.close = async () => {
    try { await cdp.send('Browser.close'); } catch (e) { /* ignore */ }
    try { proc.kill(); } catch (e) { /* ignore */ }
  };
  cdp.consoleErrors = () => cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')).map((e) => {
    if (e.method === 'Runtime.exceptionThrown') return 'EXC: ' + (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description || e.params.exceptionDetails.text);
    return 'ERR: ' + e.params.args.map((a) => a.value || a.description || '').join(' ');
  });
  cdp.goto = async (url) => { await cdp.send('Page.navigate', { url }); };
  return cdp;
}

module.exports = { launch, sleep };
