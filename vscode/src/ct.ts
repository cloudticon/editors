// Finding and checking the user's ct binary. No `vscode` import: this module
// is covered by plain unit tests.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export type ProbeResult = 'ok' | 'too-old' | 'missing';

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
 * Returns the ct binary to use: the `ct.path` setting when it is set (or
 * undefined when it does not point at an executable), else `ct` on PATH.
 */
export async function findCt(
  setting: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const configured = setting?.trim();
  if (configured) {
    const path = configured.startsWith('~/') ? join(homedir(), configured.slice(2)) : configured;
    return (await isExecutable(path)) ? path : undefined;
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
export async function probeCt(path: string): Promise<ProbeResult> {
  const result = await run(path, ['content-mapper', '--probe']);
  if (result.notStarted) return 'missing';
  return result.ok && result.stdout.trim() === PROBE_OUTPUT ? 'ok' : 'too-old';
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
  stdout: string;
}

function run(path: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(path, args, { timeout: TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      resolve({
        ok: !error,
        notStarted: typeof code === 'string' && ['ENOENT', 'EACCES', 'ENOTDIR'].includes(code),
        stdout: String(stdout),
      });
    });
  });
}
