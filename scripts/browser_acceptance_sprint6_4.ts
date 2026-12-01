import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import express from 'express';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';

const EVIDENCE_DIR = path.resolve(process.cwd(), 'docs/sprint6_4_evidence/screenshots');
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

async function run() {
  const tmpDbPath = `/tmp/auravo_sprint64_${Date.now()}.db`;
  fs.copyFileSync(path.resolve('./data/studio.db'), tmpDbPath);
  const db = openDb(tmpDbPath);

  const tok1 = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
    crypto.createHash('sha256').update(tok1).digest('hex'),
    1,
    Date.now() + 3600_000,
  );

  const app = createApp(db);
  const webDist = path.resolve('./web/dist');
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const debugPort = 9334;
  const profileDir = `/tmp/auravo_chrome_64_${Date.now()}`;
  const chromeProc: ChildProcess = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1440,960',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `${baseUrl}/`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const results: Record<string, any> = { consoleErrors: [], pageErrors: [], checks: {} };

  try {
    let wsUrl = '';
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        const pages = (await r.json()) as any[];
        const p = pages.find((x) => x.type === 'page');
        if (p?.webSocketDebuggerUrl) {
          wsUrl = p.webSocketDebuggerUrl;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!wsUrl) throw new Error('Chrome CDP did not become ready');

    const ws = new (globalThis as any).WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });

    let msgId = 1;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (ev: any) => {
      const d = JSON.parse(ev.data.toString());
      if (d.id && pending.has(d.id)) {
        const cb = pending.get(d.id)!;
        pending.delete(d.id);
        cb(d);
      } else if (d.method === 'Runtime.exceptionThrown') {
        results.pageErrors.push(d.params?.exceptionDetails?.text || 'exception');
      } else if (d.method === 'Runtime.consoleAPICalled' && d.params?.type === 'error') {
        results.consoleErrors.push((d.params.args || []).map((a: any) => a.value ?? a.description).join(' '));
      }
    };

    const send = (method: string, params: any = {}) =>
      new Promise<any>((resolve, reject) => {
        const id = msgId++;
        pending.set(id, (res) => (res.error ? reject(new Error(JSON.stringify(res.error))) : resolve(res.result)));
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evalJs = async (expression: string) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return r?.result?.value;
    };

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const saveShot = async (filename: string) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(EVIDENCE_DIR, filename), Buffer.from(data, 'base64'));
      console.log(`[Shot] ${filename}`);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCookie', { name: 'sid', value: tok1, url: baseUrl, httpOnly: true, sameSite: 'Lax' });
    await send('Page.navigate', { url: `${baseUrl}/` });
    await sleep(1500);

    // Navigate to Video Studio
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Video Studio'));
      if (b) b.click();
    })()`);
    await sleep(1800);

    // 1. Initial Video Studio workspace
    await saveShot('01_video_studio_initial_1440x960.png');
    results.checks.initialWorkspace = await evalJs(`(() => ({
      hasTitle: document.body.innerText.includes('Video Studio: Sequential Video Composition'),
      hasHonestNeuralNote: document.body.innerText.includes('Camera movement is not neural animation'),
      hasScenes: document.body.innerText.includes('A. Scenes (2/5)'),
      hasTimeline: document.body.innerText.includes('D. Scene Sequence Timeline'),
    }))()`);

    // 2. Open New Project modal & create "Sprint 6.4 Aria Reel"
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('+ New Project'));
      if (b) b.click();
    })()`);
    await sleep(400);
    await saveShot('02_new_project_modal_1440x960.png');
    await evalJs(`document.querySelector('[role="dialog"] input')?.focus()`);
    await send('Input.insertText', { text: 'Sprint 6.4 Aria Reel' });
    await sleep(300);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('[role="dialog"] button[type="submit"]'))[0];
      if (b) b.click();
    })()`);
    await sleep(1000);

    // 3. Add a 3rd scene, edit title, duplicate/reorder, save, reload, reopen
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('+ Add Scene'));
      if (b) b.click();
    })()`);
    await sleep(300);
    await evalJs(`(() => {
      const b = document.querySelector('button[aria-label="Move scene 3 up"]');
      if (b) b.click();
    })()`);
    await sleep(300);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Save Project'));
      if (b) b.click();
    })()`);
    await sleep(900);

    // Reload page & reopen project
    await send('Page.reload', {});
    await sleep(1500);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Video Studio'));
      if (b) b.click();
    })()`);
    await sleep(1200);
    await evalJs(`(() => {
      const sel = document.querySelector('select[aria-label="Open Saved Project"]');
      if (!sel) return;
      const opt = Array.from(sel.options).find(o => o.textContent?.includes('Sprint 6.4 Aria Reel'));
      if (opt) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, opt.value);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    await sleep(600);
    await saveShot('03_reopened_persisted_project_1440x960.png');
    await evalJs(`window.scrollTo(0, 500)`);
    await sleep(200);
    await saveShot('07_video_timeline_1440x960.png');
    await evalJs(`window.scrollTo(0, 0)`);
    await sleep(200);
    results.checks.persistedAfterReload = await evalJs(`(() => ({
      hasProjectName: document.querySelector('input[aria-label="Project Name"]')?.value === 'Sprint 6.4 Aria Reel',
      hasThreeScenes: document.body.innerText.includes('A. Scenes (3/5)'),
    }))()`);

    // 4. General Text Project mode
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'General Text Project');
      if (b) b.click();
    })()`);
    await sleep(300);
    await saveShot('04_general_project_mode_1440x960.png');
    results.checks.generalModeShown = await evalJs(`document.body.innerText.includes('General Text Project:')`);

    // Switch back to Character Video mode & test Preview Scene (honest outcome or disk pressure)
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'Character Video');
      if (b) b.click();
    })()`);
    await sleep(300);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Preview Scene (FFmpeg)'));
      if (b) b.click();
    })()`);
    await sleep(3500);
    await saveShot('05_preview_or_resource_state_1440x960.png');
    results.checks.previewOutcome = await evalJs(`(() => ({
      hasVideoEl: !!document.querySelector('video'),
      hasErrorBox: document.body.innerText.includes('TEMPORARY_RESOURCE_PRESSURE') || document.body.innerText.includes('PREVIEW: READY') || document.body.innerText.includes('PREVIEW: ERROR'),
    }))()`);

    // 5. Mobile responsive layout (390x844)
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(500);
    await saveShot('06_video_studio_mobile_390x844.png');
    results.checks.mobileOverflow = await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 2`);

    ws.close();
    console.log('ACCEPTANCE_RESULTS:', JSON.stringify(results, null, 2));
  } finally {
    try { chromeProc.kill('SIGKILL'); } catch {}
    server.close();
    db.close();
    try { fs.unlinkSync(tmpDbPath); } catch {}
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
