import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildContribution, ctVersion, findCt, parseCtVersion, probeCt, resolveCtPath } from './ct';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ct-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function script(name: string, body: string): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
  return path;
}

describe('buildContribution', () => {
  it('buildsContribution', () => {
    expect(buildContribution('/usr/local/bin/ct', '0.1.0-beta.12')).toEqual({
      extensions: ['.ct'],
      inferredProjectContribution: {
        options: {},
        manifest: {
          name: 'ct',
          version: '0.1.0-beta.12',
          exec: ['/usr/local/bin/ct', 'content-mapper'],
          dynamicConfig: true,
        },
      },
    });
  });
});

describe('findCt', () => {
  it('usesTheSettingWhenItPointsAtAnExecutable', async () => {
    const ct = await script('my-ct', 'exit 0');
    expect(await findCt(ct, { env: { PATH: '' } })).toBe(ct);
  });

  it('returnsUndefinedWhenTheSettingPointsNowhere', async () => {
    await script('ct', 'exit 0');
    expect(await findCt(join(dir, 'nope'), { env: { PATH: dir } })).toBeUndefined();
  });

  it('looksUpPathWhenTheSettingIsEmpty', async () => {
    const ct = await script('ct', 'exit 0');
    expect(await findCt('', { env: { PATH: ['/does/not/exist', dir].join(':') } })).toBe(ct);
    expect(await findCt(undefined, { env: { PATH: dir } })).toBe(ct);
  });

  it('skipsNonExecutableFilesOnPath', async () => {
    await writeFile(join(dir, 'ct'), 'not executable');
    expect(await findCt('', { env: { PATH: dir } })).toBeUndefined();
  });

  it('returnsUndefinedWhenCtIsNotOnPath', async () => {
    expect(await findCt('', { env: { PATH: dir } })).toBeUndefined();
  });

  it('resolvesARelativeSettingAgainstTheWorkspaceFolder', async () => {
    const ct = await script('ct', 'exit 0');
    const workspaceFolder = join(dir, 'ws');
    expect(await findCt('../ct', { workspaceFolder, env: { PATH: '' } })).toBe(ct);
  });

  it('doesNotResolveARelativeSettingWithoutAWorkspaceFolder', async () => {
    await script('ct', 'exit 0');
    expect(await findCt('ct', { env: { PATH: dir } })).toBeUndefined();
  });
});

describe('resolveCtPath', () => {
  it('keepsAnAbsolutePath', () => {
    expect(resolveCtPath('/opt/ct/bin/ct', '/ws')).toBe('/opt/ct/bin/ct');
  });

  it('resolvesARelativePathAgainstTheWorkspaceFolder', () => {
    expect(resolveCtPath('bin/ct', '/ws')).toBe('/ws/bin/ct');
    expect(resolveCtPath('./tools/../bin/ct', '/ws')).toBe('/ws/bin/ct');
  });

  it('expandsALeadingTilde', () => {
    expect(resolveCtPath('~/go/bin/ct', '/ws')).toBe(join(homedir(), 'go/bin/ct'));
    expect(resolveCtPath('~', undefined)).toBe(homedir());
  });

  it('returnsUndefinedForARelativePathWithoutAWorkspaceFolder', () => {
    expect(resolveCtPath('bin/ct', undefined)).toBeUndefined();
  });
});

describe('probeCt', () => {
  it('acceptsCtWithContentMapper', async () => {
    const ct = await script('ct', '[ "$1 $2" = "content-mapper --probe" ] && echo "content-mapper 1"');
    expect(await probeCt(ct)).toEqual({ status: 'ok' });
  });

  it('reportsOldCtWithoutContentMapper', async () => {
    const ct = await script('ct', 'echo \'Error: unknown command "content-mapper" for "ct"\' >&2; exit 1');
    expect(await probeCt(ct)).toEqual({ status: 'too-old' });
  });

  it('reportsOldCtThatRejectsTheProbeFlag', async () => {
    const ct = await script('ct', 'echo "Error: unknown flag: --probe" >&2; exit 1');
    expect(await probeCt(ct)).toEqual({ status: 'too-old' });
  });

  it('reportsUnexpectedProbeOutputAsTooOld', async () => {
    const ct = await script('ct', 'echo "something else"');
    expect(await probeCt(ct)).toEqual({ status: 'too-old' });
  });

  it('reportsAMissingBinary', async () => {
    expect(await probeCt(join(dir, 'nope'))).toEqual({ status: 'missing' });
  });

  it('reportsAFailingProbeAsFailedWithTheError', async () => {
    const ct = await script('ct', 'echo "panic: something broke" >&2; exit 2');
    const result = await probeCt(ct);
    expect(result.status).toBe('failed');
    expect(result.status === 'failed' && result.error).toContain('panic: something broke');
  });

  it('reportsAProbeThatTimesOutAsFailed', async () => {
    const ct = await script('ct', 'sleep 5');
    const result = await probeCt(ct, 100);
    expect(result.status).toBe('failed');
    expect(result.status === 'failed' && result.error).toContain('timed out');
  });

  it('reportsAKilledProbeAsFailed', async () => {
    const ct = await script('ct', 'kill -9 $$');
    const result = await probeCt(ct);
    expect(result.status).toBe('failed');
    expect(result.status === 'failed' && result.error).toContain('SIGKILL');
  });

  it('reportsASpawnErrorAsFailed', async () => {
    // An executable file the kernel cannot run (no interpreter line, not a binary): ENOEXEC.
    const path = join(dir, 'ct');
    await writeFile(path, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]));
    await chmod(path, 0o755);
    const result = await probeCt(path);
    expect(result.status).toBe('failed');
  });
});

describe('ct version', () => {
  it('parsesCtVersionOutput', () => {
    expect(parseCtVersion('ct version 0.1.0-beta.12\n')).toBe('0.1.0-beta.12');
    expect(parseCtVersion('something else')).toBe('unknown');
    expect(parseCtVersion('')).toBe('unknown');
  });

  it('readsTheVersionFromCt', async () => {
    const ct = await script('ct', '[ "$1" = "--version" ] && echo "ct version 0.1.0-beta.12"');
    expect(await ctVersion(ct)).toBe('0.1.0-beta.12');
  });

  it('fallsBackToUnknownWhenVersionFails', async () => {
    const ct = await script('ct', 'exit 3');
    expect(await ctVersion(ct)).toBe('unknown');
  });
});
