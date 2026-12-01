import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { SQLitePersistenceAdapter } from '../server/coordinator/persistence.js';
import { ResourceCoordinator } from '../server/coordinator/coordinator.js';

const execFileAsync = promisify(execFile);

const EVIDENCE_DIR = path.resolve(process.cwd(), 'docs/sprint6_4_1_evidence');
const SHOTS_DIR = path.join(EVIDENCE_DIR, 'screenshots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

async function run() {
  const tmpDbPath = `/tmp/auravo_sprint641_${Date.now()}.db`;
  fs.copyFileSync(path.resolve('./data/studio.db'), tmpDbPath);
  const db = openDb(tmpDbPath);

  const persistence = new SQLitePersistenceAdapter(db);
  const coordinator = new ResourceCoordinator({ persistence });

  const tok1 = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
    crypto.createHash('sha256').update(tok1).digest('hex'),
    1,
    Date.now() + 3600_000,
  );

  const app = createApp(db, { providers: { coordinator } });
  const webDist = path.resolve('./web/dist');
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const debugPort = 9341;
  const profileDir = `/tmp/auravo_chrome_641_${Date.now()}`;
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

  const results: Record<string, any> = {
    baseUrl,
    consoleErrors: [],
    pageErrors: [],
    checks: {},
    coordinatorEvents: [],
  };

  // Track coordinator state transitions during export
  const origAcquire = coordinator.acquire.bind(coordinator);
  const origRelease = coordinator.release.bind(coordinator);
  coordinator.acquire = async (...args: any[]) => {
    const res = await (origAcquire as any)(...args);
    results.coordinatorEvents.push({ event: 'ACQUIRED', id: res.id, resourceType: args[0], state: coordinator.getState(), at: new Date().toISOString() });
    return res;
  };
  coordinator.release = async (...args: any[]) => {
    const res = await (origRelease as any)(...args);
    results.coordinatorEvents.push({ event: 'RELEASED', id: args[0], state: coordinator.getState(), at: new Date().toISOString() });
    return res;
  };

  let createdStorageFiles: string[] = [];

  try {
    let wsUrl = '';
    for (let i = 0; i < 40; i++) {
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
      const outPath = path.join(SHOTS_DIR, filename);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      console.log(`[Shot] ${filename}`);
      return outPath;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCookie', { name: 'sid', value: tok1, url: baseUrl, httpOnly: true, sameSite: 'Lax' });
    await send('Page.navigate', { url: `${baseUrl}/` });
    await sleep(1500);

    // 1. Navigate to Video Studio
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Video Studio'));
      if (b) b.click();
    })()`);
    await sleep(1800);
    await saveShot('01_video_studio_setup_1440x960.png');

    // 2. Create disposable project "Sprint 6.4.1 Priya Export"
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('+ New Project'));
      if (b) b.click();
    })()`);
    await sleep(400);
    await evalJs(`document.querySelector('[role="dialog"] input')?.focus()`);
    await send('Input.insertText', { text: 'Sprint 6.4.1 Priya Export' });
    await sleep(250);
    await evalJs(`(() => {
      const b = document.querySelector('[role="dialog"] button[type="submit"]');
      if (b) b.click();
    })()`);
    await sleep(900);

    // 3. Select character #8 (Priya)
    await evalJs(`(() => {
      const sel = document.querySelector('select[aria-label="Select Character"]');
      if (!sel) return false;
      const opt = Array.from(sel.options).find(o => o.value === '8' || o.textContent?.includes('Priya'));
      if (opt) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, opt.value);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      return false;
    })()`);
    await sleep(400);

    // 4. Add a 3rd scene so we have 3 distinguishable scenes
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('+ Add Scene'));
      if (b) b.click();
    })()`);
    await sleep(350);

    // Helper to set React controlled input/select values
    const setSceneFields = async (sceneIndex: number, fields: { title: string; duration: number; camera: string; transition: string; titleText: string; subtitleText: string }) => {
      await evalJs(`(() => {
        const sceneButtons = Array.from(document.querySelectorAll('button')).filter(b => b.textContent?.trim().startsWith('${sceneIndex + 1}. '));
        if (sceneButtons[0]) sceneButtons[0].click();
      })()`);
      await sleep(250);
      await evalJs(`(() => {
        const setVal = (el, val) => {
          if (!el) return;
          const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
          setter.call(el, val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const inspectorHeading = Array.from(document.querySelectorAll('h3')).find(h => h.textContent?.includes('C. Inspector:'));
        const card = inspectorHeading?.closest('.card');
        if (!card) return;
        const inputs = card.querySelectorAll('input');
        // inputs: [0]=Scene Title, [1]=Duration, [2]=Overlay Title Text, [3]=Subtitle Text
        setVal(inputs[0], ${JSON.stringify(fields.title)});
        setVal(inputs[1], ${JSON.stringify(String(fields.duration))});
        setVal(inputs[2], ${JSON.stringify(fields.titleText)});
        setVal(inputs[3], ${JSON.stringify(fields.subtitleText)});
        setVal(card.querySelector('select[aria-label="Camera Movement"]'), ${JSON.stringify(fields.camera)});
        setVal(card.querySelector('select[aria-label="Transition"]'), ${JSON.stringify(fields.transition)});
      })()`);
      await sleep(250);
    };

    await setSceneFields(0, {
      title: 'Scene 1: Intro',
      duration: 2.5,
      camera: 'push_in',
      transition: 'crossfade',
      titleText: 'Scene 1: Meet Priya',
      subtitleText: 'Authentic Photographic Portrait',
    });
    await setSceneFields(1, {
      title: 'Scene 2: Motion',
      duration: 2.5,
      camera: 'pan_right',
      transition: 'fade_black',
      titleText: 'Scene 2: Studio Pan',
      subtitleText: 'Controlled FFmpeg Camera Glide',
    });
    await setSceneFields(2, {
      title: 'Scene 3: Closing',
      duration: 2.5,
      camera: 'pull_out',
      transition: 'cut',
      titleText: 'Scene 3: Auravo Outro',
      subtitleText: 'Zero-Cost Production Export',
    });

    // Set Silent audio (""), Aspect Ratio 9:16, stage_matte
    await evalJs(`(() => {
      const setSel = (sel, val) => {
        if (!sel) return;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, val);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setSel(document.querySelector('select[aria-label="Aspect Ratio"]'), '9:16');
      setSel(document.querySelector('select[aria-label="Canvas Framing"]'), 'stage_matte');
      setSel(document.querySelector('select[aria-label="Background Audio"]'), '');
    })()`);
    await sleep(300);

    // Save project
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Save Project'));
      if (b) b.click();
    })()`);
    await sleep(800);
    await saveShot('02_character_scenes_configured_1440x960.png');

    await evalJs(`window.scrollTo(0, 480)`);
    await sleep(250);
    await saveShot('03_timeline_configured_1440x960.png');
    await evalJs(`window.scrollTo(0, 0)`);
    await sleep(200);

    // 5. Full reload & reopen saved project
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
      const opt = Array.from(sel.options).find(o => o.textContent?.includes('Sprint 6.4.1 Priya Export'));
      if (opt) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, opt.value);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    await sleep(600);
    await saveShot('04_reopened_after_reload_1440x960.png');

    results.checks.reopenedState = await evalJs(`(() => ({
      projectName: document.querySelector('input[aria-label="Project Name"]')?.value,
      characterValue: document.querySelector('select[aria-label="Select Character"]')?.value,
      hasThreeScenes: document.body.innerText.includes('A. Scenes (3/5)'),
      audioValue: document.querySelector('select[aria-label="Background Audio"]')?.value,
    }))()`);

    // 6. Preview Scene 1
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Preview Scene (FFmpeg)'));
      if (b) b.click();
    })()`);
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      const ready = await evalJs(`document.body.innerText.includes('PREVIEW: READY')`);
      if (ready) break;
    }
    await saveShot('05_scene_preview_ready_1440x960.png');

    // 7. Trigger Real Render & Export MP4
    const tExportStart = Date.now();
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent?.includes('Render & Export MP4'));
      if (b) b.click();
    })()`);
    await sleep(400);
    await saveShot('06_export_rendering_status_1440x960.png');

    let exportStatus = 'pending';
    for (let i = 0; i < 90; i++) {
      await sleep(500);
      const state = await evalJs(`(() => {
        const txt = document.body.innerText;
        if (txt.includes('EXPORT: COMPLETED')) return 'completed';
        if (txt.includes('EXPORT: FAILED')) return 'failed';
        return 'running';
      })()`);
      if (state === 'completed' || state === 'failed') {
        exportStatus = state;
        break;
      }
    }
    const exportDurationMs = Date.now() - tExportStart;

    await sleep(800);
    await saveShot('07_export_completed_playback_1440x960.png');

    const exportedDom = await evalJs(`(() => {
      const v = document.querySelector('video');
      return {
        src: v?.getAttribute('src') || null,
        readyState: v?.readyState ?? null,
        videoWidth: v?.videoWidth ?? null,
        videoHeight: v?.videoHeight ?? null,
        duration: v?.duration ?? null,
        bannerText: document.querySelector('[role="status"]')?.textContent || '',
      };
    })()`);

    // Mobile layout check
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(400);
    await saveShot('08_video_studio_mobile_390x844.png');

    // Retrieve exported DB records and copy MP4 to evidence dir
    const savedVideoRow = db.prepare('SELECT * FROM character_videos ORDER BY id DESC LIMIT 1').get() as any;
    const savedProjRow = db.prepare("SELECT * FROM projects WHERE name='Sprint 6.4.1 Priya Export' ORDER BY id DESC LIMIT 1").get() as any;
    const reservations = db.prepare('SELECT id, resourceType, ownerId, status, acquiredAt, releasedAt, failureReason FROM resource_reservations ORDER BY acquiredAt DESC').all() as any[];

    results.checks.exportStatus = exportStatus;
    results.checks.exportDurationMs = exportDurationMs;
    results.checks.exportedDom = exportedDom;
    results.checks.savedVideoRow = savedVideoRow;
    results.checks.savedProjectStatus = savedProjRow?.status;
    results.checks.reservations = reservations;
    results.checks.coordinatorStateAfter = coordinator.getState();

    // Test real authenticated HTTP download from Express route /api/media/videos/:filename
    if (savedVideoRow?.videoUrl) {
      const dlRes = await fetch(`${baseUrl}${savedVideoRow.videoUrl}`, {
        headers: { cookie: `sid=${tok1}` },
      });
      const dlBuf = Buffer.from(await dlRes.arrayBuffer());
      const dlSha = crypto.createHash('sha256').update(dlBuf).digest('hex');
      const evidenceMp4 = path.join(EVIDENCE_DIR, 'sprint6_4_1_exported_video.mp4');
      fs.writeFileSync(evidenceMp4, dlBuf);
      results.checks.httpDownload = {
        status: dlRes.status,
        contentType: dlRes.headers.get('content-type'),
        bytes: dlBuf.length,
        sha256: dlSha,
        matchesDbSha: dlSha === savedVideoRow.sha256,
        evidencePath: 'docs/sprint6_4_1_evidence/sprint6_4_1_exported_video.mp4',
      };

      // Probe exported MP4 with ffprobe
      const { stdout: probeRaw } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_format',
        '-show_streams',
        '-of', 'json',
        evidenceMp4,
      ]);
      results.checks.ffprobe = JSON.parse(probeRaw);

      // Extract representative frames for Scene 1 (0.5s), Scene 2 (3.0s), Scene 3 (5.6s)
      const frameTimes = [
        { sec: '0.5', name: 'frame_scene1_0_5s.png' },
        { sec: '3.0', name: 'frame_scene2_3_0s.png' },
        { sec: '5.6', name: 'frame_scene3_5_6s.png' },
      ];
      const framePaths: string[] = [];
      for (const ft of frameTimes) {
        const fp = path.join(EVIDENCE_DIR, ft.name);
        await execFileAsync('ffmpeg', ['-y', '-ss', ft.sec, '-i', evidenceMp4, '-vframes', '1', fp]);
        framePaths.push(fp);
      }

      // Build side-by-side contact sheet of the 3 scenes
      const sheetPath = path.join(EVIDENCE_DIR, '09_exported_scenes_order_sheet.png');
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', framePaths[0],
        '-i', framePaths[1],
        '-i', framePaths[2],
        '-filter_complex', '[0:v]scale=360:640[f0];[1:v]scale=360:640[f1];[2:v]scale=360:640[f2];[f0][f1][f2]hstack=inputs=3[out]',
        '-map', '[out]',
        '-vframes', '1',
        sheetPath,
      ]);

      // Track temp files in ./data/storage/videos created during this run so we can clean them up cleanly
      const videoFile = path.resolve('./data/storage/videos', path.basename(savedVideoRow.videoUrl));
      const thumbFile = savedVideoRow.thumbnailUrl ? path.resolve('./data/storage/videos', path.basename(savedVideoRow.thumbnailUrl)) : '';
      const contactFile = videoFile.replace(/kinetic_/, 'contact_kinetic_').replace(/\.mp4$/, '.png');
      if (fs.existsSync(videoFile)) createdStorageFiles.push(videoFile);
      if (thumbFile && fs.existsSync(thumbFile)) createdStorageFiles.push(thumbFile);
      if (fs.existsSync(contactFile)) createdStorageFiles.push(contactFile);
    }

    // Also include preview video clip if created on disk in storage
    if (exportedDom?.src && createdStorageFiles.length === 0) {
      const f = path.resolve('./data/storage/videos', path.basename(exportedDom.src));
      if (fs.existsSync(f)) createdStorageFiles.push(f);
    }

    // Write machine-readable telemetry JSON
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'acceptance_telemetry.json'), JSON.stringify(results, null, 2));
    console.log('SPRINT_6_4_1_RESULTS:', JSON.stringify(results.checks, null, 2));

    ws.close();
  } finally {
    try { chromeProc.kill('SIGKILL'); } catch {}
    server.close();
    db.close();
    try { fs.unlinkSync(tmpDbPath); } catch {}
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
    // Remove disposable exported MP4/PNG files written to canonical data/storage/videos during isolated test
    for (const f of createdStorageFiles) {
      if (fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch {}
      }
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
