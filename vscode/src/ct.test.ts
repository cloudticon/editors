import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildContribution, ctVersion, findCt, parseCtVersion, probeCt } from './ct';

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
    expect(await findCt(ct, { PATH: '' })).toBe(ct);
  });

  it('returnsUndefinedWhenTheSettingPointsNowhere', async () => {
    await script('ct', 'exit 0');
    expect(await findCt(join(dir, 'nope'), { PATH: dir })).toBeUndefined();
  });

  it('looksUpPathWhenTheSettingIsEmpty', async () => {
    const ct = await script('ct', 'exit 0');
    expect(await findCt('', { PATH: ['/does/not/exist', dir].join(':') })).toBe(ct);
    expect(await findCt(undefined, { PATH: dir })).toBe(ct);
  });

  it('skipsNonExecutableFilesOnPath', async () => {
    await writeFile(join(dir, 'ct'), 'not executable');
    expect(await findCt('', { PATH: dir })).toBeUndefined();
  });

  it('returnsUndefinedWhenCtIsNotOnPath', async () => {
    expect(await findCt('', { PATH: dir })).toBeUndefined();
  });
});

describe('probeCt', () => {
  it('acceptsCtWithContentMapper', async () => {
    const ct = await script('ct', '[ "$1 $2" = "content-mapper --probe" ] && echo "content-mapper 1"');
    expect(await probeCt(ct)).toBe('ok');
  });

  it('reportsOldCtWithoutContentMapper', async () => {
    const ct = await script('ct', 'echo \'Error: unknown command "content-mapper" for "ct"\' >&2; exit 1');
    expect(await probeCt(ct)).toBe('too-old');
  });

  it('reportsUnexpectedProbeOutputAsTooOld', async () => {
    const ct = await script('ct', 'echo "something else"');
    expect(await probeCt(ct)).toBe('too-old');
  });

  it('reportsAMissingBinary', async () => {
    expect(await probeCt(join(dir, 'nope'))).toBe('missing');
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
