// End-to-end runner: real VS Code + the real TypeScript 7 extension + a real
// `ct content-mapper`, one fresh VS Code launch per fixture.
//
//   CT_BIN=/path/to/ct npm run test:e2e
//
// Env: CT_BIN (required), NATIVE_PREVIEW_VERSION (default 1.1.0),
// VSCODE_VERSION (default stable), E2E_FIXTURES (comma separated subset).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';

const here = dirname(fileURLToPath(import.meta.url));
const extensionRoot = resolve(here, '../..');
const cacheRoot = join(extensionRoot, '.vscode-test');
const nativePreviewVersion = process.env.NATIVE_PREVIEW_VERSION || '1.1.0';
const ctBin = process.env.CT_BIN ? resolve(process.env.CT_BIN) : '';
if (!ctBin || !existsSync(ctBin)) {
  console.error('Set CT_BIN to a ct binary that supports `ct content-mapper`.');
  process.exit(2);
}

// Package cache seed: fixtures other than missing-package import this factory
// from a stub, so they need no network.
const stubFactories = `export function webApp(opts: { name: string; image: string; port: number }): void {}\n`;

const platform = { linux: 'linux', darwin: 'darwin', win32: 'win32' }[process.platform];
const targetPlatform = `${platform}-${process.arch}`;

async function downloadNativePreview(dest) {
  const url =
    `https://marketplace.visualstudio.com/_apis/public/gallery/publishers/TypeScriptTeam/` +
    `vsextensions/native-preview/${nativePreviewVersion}/vspackage?targetPlatform=${targetPlatform}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`downloading native-preview ${nativePreviewVersion}: HTTP ${res.status}`);
  let body = Buffer.from(await res.arrayBuffer());
  if (body[0] === 0x1f && body[1] === 0x8b) body = gunzipSync(body); // the Marketplace gzips the vsix
  writeFileSync(dest, body);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

const vscodeExecutablePath = await downloadAndUnzipVSCode({
  cachePath: cacheRoot,
  version: process.env.VSCODE_VERSION || 'stable',
});
const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);

const extensionsDir = join(cacheRoot, `extensions-native-preview-${nativePreviewVersion}`);
const hasNativePreview = (dir) =>
  existsSync(dir) && readdirSync(dir).some((n) => n.startsWith('typescriptteam.native-preview-'));
if (!hasNativePreview(extensionsDir)) {
  // Install into a temp dir and rename on success, so a failed install never leaves a half-filled cache.
  rmSync(extensionsDir, { recursive: true, force: true });
  mkdirSync(cacheRoot, { recursive: true });
  const installDir = `${extensionsDir}.tmp`;
  rmSync(installDir, { recursive: true, force: true });
  const vsix = join(cacheRoot, `native-preview-${nativePreviewVersion}-${targetPlatform}.vsix`);
  await downloadNativePreview(vsix);
  run(cli, [...cliArgs, '--extensions-dir', installDir, '--install-extension', vsix]);
  if (!readdirSync(installDir).some((n) => n.startsWith('typescriptteam.native-preview-'))) {
    throw new Error(`native-preview was not installed into ${installDir}`);
  }
  renameSync(installDir, extensionsDir);
}

const fixturesDir = join(here, 'fixtures');
const only = process.env.E2E_FIXTURES?.split(',').filter(Boolean);
const available = readdirSync(fixturesDir);
const unknown = (only ?? []).filter((f) => !available.includes(f));
if (unknown.length) {
  console.error(`Unknown fixture(s): ${unknown.join(', ')}. Available: ${available.join(', ')}`);
  process.exit(2);
}
const fixtures = available.filter((f) => !only?.length || only.includes(f));
if (!fixtures.length) {
  console.error('No fixtures selected.');
  process.exit(2);
}
const failures = [];

for (const fixture of fixtures) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), `ct-e2e-${fixture}-`)));
  const workspace = join(scratch, 'workspace');
  const cacheDir = join(scratch, 'ct-cache');
  const userData = join(scratch, 'user-data');
  cpSync(join(fixturesDir, fixture), workspace, { recursive: true });
  mkdirSync(cacheDir);
  mkdirSync(join(scratch, 'tmp'));
  if (fixture !== 'missing-package') {
    const pkg = join(cacheDir, 'github.com', 'cloudticon', 'k8s-factories@master');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'index.ct'), stubFactories);
  }
  mkdirSync(join(userData, 'User'), { recursive: true });
  writeFileSync(
    join(userData, 'User', 'settings.json'),
    JSON.stringify({ 'js/ts.experimental.useTsgo': true, 'ct.path': ctBin, 'telemetry.telemetryLevel': 'off' }, null, 2),
  );

  console.log(`\n=== fixture: ${fixture}`);
  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: extensionRoot,
      extensionTestsPath: join(here, 'suite.js'),
      extensionTestsEnv: { TMPDIR: join(scratch, 'tmp'), CT_CACHE_DIR: cacheDir, E2E_FIXTURE: fixture, E2E_WORKSPACE: workspace },
      launchArgs: [
        workspace,
        '--extensions-dir', extensionsDir,
        '--user-data-dir', userData,
        '--disable-workspace-trust',
        '--disable-gpu',
        '--no-sandbox',
      ],
    });
    console.log(`PASS ${fixture}`);
  } catch (err) {
    console.error(`FAIL ${fixture}: ${err?.message ?? err}`);
    failures.push(fixture);
  } finally {
    if (process.env.E2E_KEEP) console.log(`kept ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true });
  }
}

console.log(`\n${fixtures.length - failures.length}/${fixtures.length} fixtures passed`);
process.exit(failures.length ? 1 : 0);
