import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import express from 'express';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';

const EVIDENCE_DIR = path.resolve(process.cwd(), 'docs/sprint6_3_1_evidence/screenshots');
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

async function run() {
  const tmpDbPath = `/tmp/auravo_sprint631_${Date.now()}.db`;
  fs.copyFileSync(path.resolve('./data/studio.db'), tmpDbPath);
  const db = openDb(tmpDbPath);

  // Create authenticated session for User 1 (creator@auravo.studio, owns Aria & Priya)
  const tok1 = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
    crypto.createHash('sha256').update(tok1).digest('hex'),
    1,
    Date.now() + 3600_000,
  );

  // Also ensure User 2 has a brand for testing Empty Library state
  const brand2 = db.prepare('SELECT id FROM brands WHERE ownerId=2').get() as any;
  if (!brand2) {
    db.prepare('INSERT INTO brands(ownerId, name, niche, country, language) VALUES(?, ?, ?, ?, ?)').run(
      2,
      'Empty Test Brand',
      'Tech',
      'India',
      'English',
    );
  }
  const tok2 = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
    crypto.createHash('sha256').update(tok2).digest('hex'),
    2,
    Date.now() + 3600_000,
  );

  const app = createApp(db);
  // Serve built web/dist static files
  const webDist = path.resolve('./web/dist');
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[Server] Ephemeral acceptance server on ${baseUrl}`);

  const debugPort = 9333;
  const profileDir = `/tmp/auravo_chrome_631_${Date.now()}`;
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
    // Wait for CDP endpoint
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
      const outPath = path.join(EVIDENCE_DIR, filename);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      console.log(`[Shot] ${filename}`);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');

    // Set auth cookie for User 1 and reload
    await send('Network.setCookie', {
      name: 'sid',
      value: tok1,
      url: baseUrl,
      httpOnly: true,
      sameSite: 'Lax',
    });
    await send('Page.navigate', { url: `${baseUrl}/` });
    await sleep(1500);

    // Click Characters tab
    await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const b = btns.find(x => x.textContent && x.textContent.includes('Characters'));
      if (b) b.click();
      return !!b;
    })()`);
    await sleep(1800);

    // 1. Initial Character Studio view (Aria Dev & Priya, SDXL unavailable banner)
    await saveShot('01_character_studio_initial_1440x960.png');
    await evalJs(`window.scrollTo(0, 620)`);
    await sleep(300);
    await saveShot('07_character_library_cards_1440x960.png');
    await evalJs(`window.scrollTo(0, 0)`);
    await sleep(200);
    results.checks.initialCounts = await evalJs(`(() => ({
      hasAria: document.body.innerText.includes('Aria Dev'),
      hasPriya: document.body.innerText.includes('Priya (Candidate 2 Experimental)'),
      hasSdxlNotice: document.body.innerText.includes('SDXL:'),
      previewImgLoaded: Array.from(document.querySelectorAll('img')).every(i => i.complete && i.naturalWidth > 0),
    }))()`);

    // 2. Search & Filter check
    await evalJs(`(() => {
      const inp = document.querySelector('input[aria-label="Search characters"]');
      if (!inp) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'Aria');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(300);
    results.checks.searchAria = await evalJs(`document.body.innerText.includes('1 / 2')`);
    await evalJs(`(() => {
      const inp = document.querySelector('input[aria-label="Search characters"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);

    // 3. Open Dossier for Priya (ID 2) & capture
    await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll('button')).filter(b => b.textContent?.trim() === 'Dossier');
      if (btns[0]) btns[0].click();
    })()`);
    await sleep(500);
    await saveShot('02_character_dossier_priya_1440x960.png');
    results.checks.dossierPriya = await evalJs(`(() => ({
      hasModal: !!document.querySelector('[role="dialog"]'),
      hasModel: document.body.innerText.includes('SDXL_LIGHTNING'),
      hasAsset: document.body.innerText.includes('char_priya_candidate2_sprint613.png'),
    }))()`);

    // Test Reopen in Creator from Dossier
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Reopen in Creator'));
      if (b) b.click();
    })()`);
    await sleep(400);
    results.checks.reopenNoDuplicate = await evalJs(`document.body.innerText.includes('Character Library (2 / 2)')`);

    // 4. Open Side-by-Side Comparison (Aria & Priya)
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Compare Selected'));
      if (b) b.click();
    })()`);
    await sleep(500);
    await saveShot('03_character_comparison_1440x960.png');
    results.checks.comparisonModal = await evalJs(`(() => ({
      hasCompareTitle: document.body.innerText.includes('Side-by-Side Character Comparison'),
      hasBoth: document.body.innerText.includes('Aria Dev') && document.body.innerText.includes('Priya (Candidate 2 Experimental)'),
    }))()`);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('[role="dialog"] button')).find(x => x.textContent?.trim() === 'Close');
      if (b) b.click();
    })()`);
    await sleep(300);

    // 5. Disposable character: missing image state + metadata edit + delete cancel/confirm
    const missingRes = await fetch(`${baseUrl}/api/characters`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `sid=${tok1}` },
      body: JSON.stringify({
        brandId: 1,
        name: 'Disposable Missing Asset',
        description: 'Temp test record',
        appearance: 'Short hair',
        clothingStyle: 'Blue shirt',
        referenceImage: '/api/media/images/nonexistent_missing_631.png',
        generationModel: 'AURAVO_LOCAL_VECTOR_V1',
      }),
    });
    const disposable = await missingRes.json();
    await send('Page.reload', {});
    await sleep(1200);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Characters'));
      if (b) b.click();
    })()`);
    await sleep(1000);
    await saveShot('04_missing_image_state_1440x960.png');
    results.checks.missingImageState = await evalJs(`document.body.innerText.includes('Portrait asset unavailable')`);

    // Test delete cancel then confirm on disposable record
    await evalJs(`(() => {
      const b = document.querySelector('button[aria-label="Delete Disposable Missing Asset"]');
      if (b) b.click();
    })()`);
    await sleep(200);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'Cancel');
      if (b) b.click();
    })()`);
    await sleep(200);
    results.checks.deleteCancelKept = await evalJs(`document.body.innerText.includes('Disposable Missing Asset')`);
    await evalJs(`(() => {
      const b = document.querySelector('button[aria-label="Delete Disposable Missing Asset"]');
      if (b) b.click();
    })()`);
    await sleep(200);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'Confirm');
      if (b) b.click();
    })()`);
    await sleep(600);
    results.checks.deleteConfirmedRemoved = await evalJs(`!document.body.innerText.includes('Disposable Missing Asset')`);

    // 6. Test Motion Studio & Video Studio handoff
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'Motion');
      if (b) b.click();
    })()`);
    await sleep(600);
    results.checks.motionHandoff = await evalJs(`document.body.innerText.includes('Motion Studio')`);

    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Characters'));
      if (b) b.click();
    })()`);
    await sleep(600);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.trim() === 'Video');
      if (b) b.click();
    })()`);
    await sleep(600);
    results.checks.videoHandoff = await evalJs(`document.body.innerText.includes('Video Studio')`);

    // 7. Mobile Responsive Layout (390x844) back on Characters
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Characters'));
      if (b) b.click();
    })()`);
    await sleep(600);
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(500);
    await saveShot('05_character_studio_mobile_390x844.png');
    results.checks.mobileOverflow = await evalJs(`document.documentElement.scrollWidth <= window.innerWidth + 2`);

    // 8. Empty Library state (User 2) at desktop
    await send('Emulation.clearDeviceMetricsOverride');
    await send('Network.setCookie', {
      name: 'sid',
      value: tok2,
      url: baseUrl,
      httpOnly: true,
      sameSite: 'Lax',
    });
    await send('Page.reload', {});
    await sleep(1200);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Characters'));
      if (b) b.click();
    })()`);
    await sleep(800);
    await saveShot('06_empty_library_state_1440x960.png');
    results.checks.emptyLibraryState = await evalJs(`document.body.innerText.includes('No Characters Saved Yet')`);

    ws.close();
    console.log('ACCEPTANCE_RESULTS:', JSON.stringify(results, null, 2));
  } finally {
    try {
      chromeProc.kill('SIGKILL');
    } catch {}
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
