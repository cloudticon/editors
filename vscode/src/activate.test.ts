import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { changeSetting, grantTrust, mock, reset } from '../test/vscode';
import { ctVersion, findCt, probeCt } from './ct';
import { activate, timing } from './extension';

vi.mock('./ct', async (importActual) => ({
  ...(await importActual<typeof import('./ct')>()),
  findCt: vi.fn(),
  probeCt: vi.fn(),
  ctVersion: vi.fn(),
}));

const CT = '/usr/local/bin/ct';
const INSTALL_URL = 'https://github.com/cloudticon/ct#install';
const RELEASES_URL = 'https://github.com/cloudticon/ct/releases';

interface FakeContext {
  subscriptions: { dispose(): unknown }[];
  extension: { id: string };
  workspaceState: { get(key: string): unknown; update(key: string, value: unknown): Promise<void> };
}

let context: FakeContext;
let workspaceState: Map<string, unknown>;

function newContext(): FakeContext {
  return {
    subscriptions: [],
    extension: { id: 'cloudticon.cloudticon-ct' },
    workspaceState: {
      get: (key) => workspaceState.get(key),
      update: async (key, value) => {
        workspaceState.set(key, value);
      },
    },
  };
}

async function start(ctx: FakeContext = context) {
  await activate(ctx as unknown as vscode.ExtensionContext);
}

function dispose(ctx: FakeContext) {
  for (const d of ctx.subscriptions) d.dispose();
}

const register = () => mock.api.registerContentMappers as ReturnType<typeof vi.fn>;

beforeEach(() => {
  reset();
  timing.ts7PromptDelayMs = 0;
  workspaceState = new Map();
  context = newContext();
  vi.mocked(findCt).mockReset().mockResolvedValue(CT);
  vi.mocked(probeCt).mockReset().mockResolvedValue('ok');
  vi.mocked(ctVersion).mockReset().mockResolvedValue('0.1.0-beta.12');
});

afterEach(() => dispose(context));

describe('activate', () => {
  it('registersTheContentMapperWhenEverythingIsReady', async () => {
    await start();
    expect(register()).toHaveBeenCalledTimes(1);
    expect(register()).toHaveBeenCalledWith('cloudticon.cloudticon-ct', [
      {
        extensions: ['.ct'],
        inferredProjectContribution: {
          options: {},
          manifest: { name: 'ct', version: '0.1.0-beta.12', exec: [CT, 'content-mapper'], dynamicConfig: true },
        },
      },
    ]);
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it('passesTheCtPathSettingToFindCt', async () => {
    mock.config['ct.path'] = '/opt/ct';
    await start();
    expect(findCt).toHaveBeenCalledWith('/opt/ct');
  });

  it('warnsOnOldCt', async () => {
    vi.mocked(probeCt).mockResolvedValue('too-old');
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce('Update ct' as never);
    await start();
    expect(register()).not.toHaveBeenCalled();
    const [message, button] = vi.mocked(vscode.window.showWarningMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('ct content-mapper');
    expect(message).toContain(CT);
    expect(button).toBe('Update ct');
    await vi.waitFor(() => expect(vscode.env.openExternal).toHaveBeenCalled());
    expect(String(vi.mocked(vscode.env.openExternal).mock.calls[0][0])).toBe(RELEASES_URL);
  });

  it('warnsWhenCtMissing', async () => {
    vi.mocked(findCt).mockResolvedValue(undefined);
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce('Install ct' as never);
    await start();
    expect(probeCt).not.toHaveBeenCalled();
    expect(register()).not.toHaveBeenCalled();
    const [message, button] = vi.mocked(vscode.window.showWarningMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('ct was not found');
    expect(message).toContain('ct.path');
    expect(button).toBe('Install ct');
    await vi.waitFor(() => expect(vscode.env.openExternal).toHaveBeenCalled());
    expect(String(vi.mocked(vscode.env.openExternal).mock.calls[0][0])).toBe(INSTALL_URL);
  });

  it('warnsWhenTheCtPathSettingPointsNowhere', async () => {
    mock.config['ct.path'] = '/opt/missing/ct';
    vi.mocked(findCt).mockResolvedValue(undefined);
    await start();
    const [message] = vi.mocked(vscode.window.showWarningMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('/opt/missing/ct');
    expect(message).toContain('ct.path');
  });

  it('treatsAProbeThatCannotStartCtAsMissing', async () => {
    vi.mocked(probeCt).mockResolvedValue('missing');
    await start();
    expect(register()).not.toHaveBeenCalled();
    const [message, button] = vi.mocked(vscode.window.showWarningMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('ct was not found');
    expect(button).toBe('Install ct');
  });

  it('reRegistersWhenCtPathChanges', async () => {
    await start();
    changeSetting('ct.path', '/opt/ct');
    await vi.waitFor(() => expect(register()).toHaveBeenCalledTimes(2));
    expect(mock.registration.dispose).toHaveBeenCalled();
    expect(findCt).toHaveBeenLastCalledWith('/opt/ct');
  });

  it('doesNotRunCtWhenUntrusted', async () => {
    mock.trusted = false;
    await start();
    expect(findCt).not.toHaveBeenCalled();
    expect(probeCt).not.toHaveBeenCalled();
    expect(ctVersion).not.toHaveBeenCalled();
    expect(register()).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
    const [message] = vi.mocked(vscode.window.showInformationMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('trusted workspace');

    changeSetting('ct.path', '/opt/ct');
    await new Promise((r) => setTimeout(r, 10));
    expect(findCt).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);

    grantTrust();
    await vi.waitFor(() => expect(register()).toHaveBeenCalledTimes(1));
  });

  it('explainsDisabledContentMappers', async () => {
    mock.config['js/ts.contentMappers.enabled'] = false;
    await start();
    expect(findCt).not.toHaveBeenCalled();
    expect(register()).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
    const [message] = vi.mocked(vscode.window.showInformationMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('js/ts.contentMappers.enabled');

    changeSetting('js/ts.contentMappers.enabled', true);
    await vi.waitFor(() => expect(register()).toHaveBeenCalledTimes(1));
  });

  it('showsEnableTs7Prompt', async () => {
    mock.config = {};
    mock.infoAnswer = 'Enable TypeScript 7';
    await start();
    const [message, ...buttons] = vi.mocked(vscode.window.showInformationMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('TypeScript 7');
    expect(buttons).toEqual(['Enable TypeScript 7', 'Not now']);
    await vi.waitFor(() =>
      expect(mock.configUpdate).toHaveBeenCalledWith(
        'js/ts.experimental.useTsgo',
        true,
        vscode.ConfigurationTarget.Workspace,
      ),
    );
    await vi.waitFor(() => expect(register()).toHaveBeenCalledTimes(1));
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
  });

  it('showsTheTs7PromptOncePerWorkspace', async () => {
    mock.config = {};
    mock.infoAnswer = 'Not now';
    await start();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
    expect(mock.configUpdate).not.toHaveBeenCalled();
    expect(register()).not.toHaveBeenCalled();
    expect(findCt).not.toHaveBeenCalled();

    dispose(context);
    context = newContext(); // same workspaceState, next window session
    await start();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
  });

  it('skipsTheTs7PromptWhenTs7TurnsOnMeanwhile', async () => {
    // The TypeScript 7 extension turns the setting on during its first activation.
    mock.config = {};
    timing.ts7PromptDelayMs = 50;
    const started = start();
    await new Promise((r) => setTimeout(r, 10));
    changeSetting('js/ts.experimental.useTsgo', true);
    await started;
    await vi.waitFor(() => expect(register()).toHaveBeenCalledTimes(1));
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(workspaceState.size).toBe(0);
  });

  it('skipsTheTs7PromptWithoutCtFiles', async () => {
    mock.config = {};
    mock.ctFilesInWorkspace = false;
    await start();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(workspaceState.size).toBe(0);
  });

  it('acceptsTheLegacyUseTsgoSetting', async () => {
    mock.config = { 'typescript.experimental.useTsgo': true };
    await start();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(register()).toHaveBeenCalledTimes(1);
  });

  it('enablesTs7InUserSettingsWithoutAFolderAndSaysSo', async () => {
    mock.config = {};
    mock.workspaceFolders = undefined;
    mock.ctFilesInWorkspace = false;
    mock.textDocuments = [{ languageId: 'ct' }];
    mock.infoAnswer = 'Enable TypeScript 7';
    await start();
    await vi.waitFor(() =>
      expect(mock.configUpdate).toHaveBeenCalledWith('js/ts.experimental.useTsgo', true, vscode.ConfigurationTarget.Global),
    );
    await vi.waitFor(() => expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(2));
    const [followUp] = vi.mocked(vscode.window.showInformationMessage).mock.calls[1] as unknown as string[];
    expect(followUp).toContain('user settings');
  });

  it('registersWhenTs7IsTurnedOnLater', async () => {
    mock.config = {};
    mock.infoAnswer = 'Not now';
    await start();
    expect(register()).not.toHaveBeenCalled();
    changeSetting('js/ts.experimental.useTsgo', true);
    await vi.waitFor(() => expect(register()).toHaveBeenCalledTimes(1));
  });

  it('warnsWhenTheTypeScript7ExtensionHasNoContentMapperApi', async () => {
    mock.api = {};
    await start();
    const [message] = vi.mocked(vscode.window.showWarningMessage).mock.calls[0] as unknown as string[];
    expect(message).toContain('TypeScriptTeam.native-preview');
  });
});
