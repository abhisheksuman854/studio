import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type PythonRuntimeSource =
  | 'ENV_AURAVO_PYTHON_BIN'
  | 'AURAVO_MANAGED_VENV'
  | 'PROJECT_LOCAL_VENV'
  | 'PLATFORM_DISCOVERY'
  | 'UNAVAILABLE';

export type PythonRuntimeStatus = 'AVAILABLE' | 'MISSING_MODULES' | 'UNAVAILABLE';

export interface PythonRuntimeResolution {
  available: boolean;
  status: PythonRuntimeStatus;
  executablePath: string | null;
  redactedPath: string | null;
  version: string | null;
  arch: string;
  source: PythonRuntimeSource;
  requiredModules: string[];
  presentModules: string[];
  missingModules: string[];
  mpsAvailable: boolean;
  cudaAvailable: boolean;
  diagnosticReason: string;
}

export interface PythonProbeConfig {
  requiredModules?: string[];
  probeGpu?: boolean;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export function redactHomePath(p: string | null | undefined): string | null {
  if (!p) return null;
  const home = os.homedir();
  if (home && p.startsWith(home)) {
    return '~' + p.slice(home.length);
  }
  return p;
}

function buildCandidateList(
  env: NodeJS.ProcessEnv,
  cwd: string,
): Array<{ path: string; source: PythonRuntimeSource }> {
  const candidates: Array<{ path: string; source: PythonRuntimeSource }> = [];
  const home = env.HOME || os.homedir() || '';

  if (env.AURAVO_PYTHON_BIN && env.AURAVO_PYTHON_BIN.trim()) {
    candidates.push({
      path: env.AURAVO_PYTHON_BIN.trim(),
      source: 'ENV_AURAVO_PYTHON_BIN',
    });
  }

  if (env.AURAVO_VENV_DIR && env.AURAVO_VENV_DIR.trim()) {
    const venvDir = env.AURAVO_VENV_DIR.trim();
    const binSub = process.platform === 'win32' ? path.join('Scripts', 'python.exe') : path.join('bin', 'python');
    candidates.push({
      path: path.join(venvDir, binSub),
      source: 'AURAVO_MANAGED_VENV',
    });
  }

  if (home) {
    candidates.push({
      path: path.join(home, '.local', 'share', 'auravo', 'venvs', 'phase2a', 'bin', 'python'),
      source: 'AURAVO_MANAGED_VENV',
    });
  }

  for (const rel of ['.venv/bin/python', '.venv/bin/python3', 'venv/bin/python', '.venv/Scripts/python.exe']) {
    candidates.push({
      path: path.resolve(cwd, rel),
      source: 'PROJECT_LOCAL_VENV',
    });
  }

  if (home) {
    candidates.push(
      { path: path.join(home, '.pyenv', 'versions', '3.10.6', 'bin', 'python3'), source: 'PLATFORM_DISCOVERY' },
      { path: path.join(home, '.pyenv', 'shims', 'python3'), source: 'PLATFORM_DISCOVERY' },
    );
  }

  if (process.platform === 'darwin') {
    candidates.push(
      { path: '/opt/homebrew/bin/python3', source: 'PLATFORM_DISCOVERY' },
      { path: '/usr/local/bin/python3', source: 'PLATFORM_DISCOVERY' },
      { path: '/usr/bin/python3', source: 'PLATFORM_DISCOVERY' },
    );
  } else if (process.platform === 'linux') {
    candidates.push(
      { path: '/usr/local/bin/python3', source: 'PLATFORM_DISCOVERY' },
      { path: '/usr/bin/python3', source: 'PLATFORM_DISCOVERY' },
    );
  }

  candidates.push({ path: 'python3', source: 'PLATFORM_DISCOVERY' });
  return candidates;
}

async function probeSingleExecutable(
  exePath: string,
  source: PythonRuntimeSource,
  requiredModules: string[],
  probeGpu: boolean,
  timeoutMs: number,
): Promise<PythonRuntimeResolution | null> {
  // For non-bare paths, verify existence first
  if (exePath.includes(path.sep) || exePath.includes('/')) {
    if (!fs.existsSync(exePath)) return null;
  }

  const probeScript = [
    'import json, os, platform, sys',
    'if sys.platform == "darwin" and not platform.mac_ver()[0]:',
    '    platform.mac_ver = lambda *a, **k: ("14.5.0", ("", "", ""), "arm64")',
    'os.environ.setdefault("HF_HUB_OFFLINE", "1")',
    'os.environ.setdefault("HF_HUB_DISABLE_XET", "1")',
    `mods = ${JSON.stringify(requiredModules)}`,
    'present, missing = [], []',
    'for m in mods:',
    '    try:',
    '        __import__(m)',
    '        present.append(m)',
    '    except Exception:',
    '        missing.append(m)',
    'mps_avail = False',
    'cuda_avail = False',
    probeGpu
      ? [
          'try:',
          '    import torch',
          '    mps_avail = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())',
          '    cuda_avail = bool(torch.cuda.is_available())',
          'except Exception:',
          '    pass',
        ].join('\n')
      : 'pass',
    'print(json.dumps({',
    '    "version": platform.python_version(),',
    '    "arch": platform.machine(),',
    '    "present": present,',
    '    "missing": missing,',
    '    "mps": mps_avail,',
    '    "cuda": cuda_avail',
    '}))',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(exePath, ['-c', probeScript], {
      env: {
        ...process.env,
        HF_HUB_OFFLINE: '1',
        HF_HUB_DISABLE_XET: '1',
      },
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
    });
    const parsed = JSON.parse(stdout.trim());
    const missing: string[] = Array.isArray(parsed.missing) ? parsed.missing : [];
    const present: string[] = Array.isArray(parsed.present) ? parsed.present : [];
    const ok = missing.length === 0;
    return {
      available: ok,
      status: ok ? 'AVAILABLE' : 'MISSING_MODULES',
      executablePath: exePath,
      redactedPath: redactHomePath(exePath),
      version: parsed.version || null,
      arch: parsed.arch || process.arch,
      source,
      requiredModules,
      presentModules: present,
      missingModules: missing,
      mpsAvailable: Boolean(parsed.mps),
      cudaAvailable: Boolean(parsed.cuda),
      diagnosticReason: ok
        ? `Python ${parsed.version} (${source}) verified`
        : `Python ${parsed.version} (${source}) missing modules: ${missing.join(', ')}`,
    };
  } catch {
    return null;
  }
}

export async function resolvePythonRuntime(
  config: PythonProbeConfig = {},
): Promise<PythonRuntimeResolution> {
  const requiredModules = config.requiredModules ?? [];
  const probeGpu = config.probeGpu ?? false;
  const timeoutMs = config.timeoutMs ?? (probeGpu ? 5000 : 2500);
  const env = config.env ?? process.env;
  const cwd = config.cwd ?? process.cwd();

  const candidates = buildCandidateList(env, cwd);
  const seen = new Set<string>();
  let partialMatch: PythonRuntimeResolution | null = null;

  for (const cand of candidates) {
    if (seen.has(cand.path)) continue;
    seen.add(cand.path);

    const result = await probeSingleExecutable(
      cand.path,
      cand.source,
      requiredModules,
      probeGpu,
      timeoutMs,
    );
    if (!result) continue;

    if (result.available) {
      return result;
    }
    if (!partialMatch) {
      partialMatch = result;
    }
  }

  if (partialMatch) {
    return partialMatch;
  }

  return {
    available: false,
    status: 'UNAVAILABLE',
    executablePath: null,
    redactedPath: null,
    version: null,
    arch: process.arch,
    source: 'UNAVAILABLE',
    requiredModules,
    presentModules: [],
    missingModules: [...requiredModules],
    mpsAvailable: false,
    cudaAvailable: false,
    diagnosticReason: 'No compatible Python runtime found',
  };
}
