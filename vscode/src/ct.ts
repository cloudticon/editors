// Finding and checking the user's ct binary. No `vscode` import: this module
// is covered by plain unit tests.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

export type ProbeResult =
  /** ct answered the probe: it supports `ct content-mapper`. */
  | { status: 'ok' }
  /** ct ran but does not know `ct content-mapper` (or answered something else). */
  | { status: 'too-old' }
  /** ct could not be started at all (missing file, no permission). */
  | { status: 'missing' }
  /** ct did not answer: timed out, was killed, could not be run, or failed for another reason. */
  | { status: 'failed'; error: string };

/** The contribution passed to the TypeScript 7 extension's registerContentMappers. */
export interface ContentMapperContribution {
  extensions: string[];
  inferredProjectContribution: {
    options: Record<string, never>;
    manifest: {
      name: string;
      version: string;
      exec: string[];
      dynamicConfig: boolean;
    };
  };
}

const PROBE_OUTPUT = 'content-mapper 1';
const TIMEOUT_MS = 10_000;

/**
 * Turns the `ct.path` setting into an absolute path: a leading `~` is the home
 * directory and a relative path is resolved against the first workspace folder.
 * Returns undefined for a relative path when no folder is open.
 */
export function resolveCtPath(setting: string, workspaceFolder: string | undefined): string | undefined {
  let path = setting.trim();
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) path = join(homedir(), path.slice(2));
  if (isAbsolute(path)) return resolve(path);
  return workspaceFolder ? resolve(workspaceFolder, path) : undefined;
}

export interface FindCtOptions {
  /** The first workspace folder, for a relative `ct.path`. */
  workspaceFolder?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Returns the absolute path of the ct binary to use: the `ct.path` setting when
 * it is set (or undefined when it does not point at an executable), else `ct`
 * on PATH.
 */
export async function findCt(
  setting: string | undefined,
  { workspaceFolder, env = process.env }: FindCtOptions = {},
): Promise<string | undefined> {
  if (setting?.trim()) {
    const path = resolveCtPath(setting, workspaceFolder);
    return path && (await isExecutable(path)) ? path : undefined;
  }
  const names =
    process.platform === 'win32'
      ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean).map((ext) => `ct${ext.toLowerCase()}`)
      : ['ct'];
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Runs `ct content-mapper --probe`; a ct that supports it prints `content-mapper 1`. */
export async function probeCt(path: string, timeoutMs = TIMEOUT_MS): Promise<ProbeResult> {
  const result = await run(path, ['content-mapper', '--probe'], timeoutMs);
  if (result.notStarted) return { status: 'missing' };
  if (result.ok) return result.stdout.trim() === PROBE_OUTPUT ? { status: 'ok' } : { status: 'too-old' };
  // Cobra: `Error: unknown command "content-mapper" for "ct"` (or an unknown --probe flag).
  if (result.exited && /unknown (command|flag)/i.test(result.stdout + result.stderr)) return { status: 'too-old' };
  return { status: 'failed', error: result.error };
}

/** Returns X from `ct version X`, or "unknown". */
export function parseCtVersion(stdout: string): string {
  return /^ct version (\S+)/m.exec(stdout)?.[1] ?? 'unknown';
}

export async function ctVersion(path: string): Promise<string> {
  const result = await run(path, ['--version']);
  return result.ok ? parseCtVersion(result.stdout) : 'unknown';
}

export function buildContribution(ctPath: string, ctVersion: string): ContentMapperContribution {
  return {
    extensions: ['.ct'],
    inferredProjectContribution: {
      options: {},
      manifest: {
        name: 'ct',
        version: ctVersion,
        exec: [ctPath, 'content-mapper'],
        dynamicConfig: true,
      },
    },
  };
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

interface RunResult {
  ok: boolean;
  /** The process could not be started at all (missing file, no permission). */
  notStarted: boolean;
  /** The process ran and exited by itself (with any exit code). */
  exited: boolean;
  stdout: string;
  stderr: string;
  /** What went wrong, for messages and the log; empty when ok. */
  error: string;
}

type ExecError = Error & { code?: string | number | null; killed?: boolean; signal?: NodeJS.Signals | null };

function run(path: string, args: string[], timeoutMs = TIMEOUT_MS): Promise<RunResult> {
  return new Promise((done) => {
    execFile(path, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const error = err as ExecError | null;
      const out = String(stdout);
      const errOut = String(stderr);
      if (!error) {
        done({ ok: true, notStarted: false, exited: true, stdout: out, stderr: errOut, error: '' });
        return;
      }
      const spawnCode = typeof error.code === 'string' ? error.code : undefined;
      const exited = typeof error.code === 'number' && !error.signal;
      let message: string;
      if (spawnCode) message = error.message;
      else if (error.killed && error.signal) message = `timed out after ${timeoutMs} ms (killed with ${error.signal})`;
      else if (error.signal) message = `killed by ${error.signal}`;
      else message = `exit code ${error.code}${errOut.trim() ? `: ${errOut.trim().split('\n')[0]}` : ''}`;
      done({
        ok: false,
        notStarted: spawnCode !== undefined && ['ENOENT', 'EACCES', 'ENOTDIR'].includes(spawnCode),
        exited,
        stdout: out,
        stderr: errOut,
        error: message,
      });
    });
  });
}
