import * as vscode from 'vscode';
import { buildContribution, ctVersion, findCt, probeCt, type ContentMapperContribution } from './ct';
import { readiness } from './state';

const TS7_EXTENSION_ID = 'TypeScriptTeam.native-preview';
const INSTALL_URL = 'https://github.com/cloudticon/ct#install';
const RELEASES_URL = 'https://github.com/cloudticon/ct/releases';
const TS7_PROMPT_SHOWN_KEY = 'ct.ts7PromptShown';

const ENABLE_TS7 = 'Enable TypeScript 7';
const NOT_NOW = 'Not now';
const INSTALL_CT = 'Install ct';
const UPDATE_CT = 'Update ct';
const MANAGE_TRUST = 'Manage Workspace Trust';
const OPEN_SETTING = 'Open Setting';

export const timing = {
  /**
   * How long to wait before offering to turn on TypeScript 7. On its first
   * activation the TypeScript 7 extension turns js/ts.experimental.useTsgo on
   * by itself, without awaiting the write; the prompt must not race it.
   */
  ts7PromptDelayMs: 3000,
};

/** The part of the TypeScript 7 extension's API this extension uses. */
interface Ts7Api {
  registerContentMappers(contributorId: string, contributions: ContentMapperContribution[]): vscode.Disposable;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const controller = new Controller(context);
  context.subscriptions.push(controller);
  await controller.refresh();
}

export function deactivate(): void {}

/**
 * Registers ct's content mapper with the TypeScript 7 extension once nothing
 * blocks it, and tells the user (once) what to fix when something does.
 */
class Controller implements vscode.Disposable {
  private readonly log = vscode.window.createOutputChannel('Cloudticon');
  private readonly disposables: vscode.Disposable[] = [this.log];
  private registration: vscode.Disposable | undefined;
  /** Messages already shown in this window, so each appears once. */
  private readonly shown = new Set<string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly context: vscode.ExtensionContext) {
    this.disposables.push(
      vscode.workspace.onDidGrantWorkspaceTrust(() => void this.refresh()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('ct.path')) {
          void this.refresh({ ctPathChanged: true });
        } else if (
          e.affectsConfiguration('js/ts.experimental.useTsgo') ||
          e.affectsConfiguration('typescript.experimental.useTsgo') ||
          e.affectsConfiguration('js/ts.contentMappers.enabled')
        ) {
          void this.refresh();
        }
      }),
    );
  }

  /** Re-evaluates the state; calls run one after another. */
  refresh({ ctPathChanged = false } = {}): Promise<void> {
    const step = async () => {
      if (ctPathChanged) {
        this.unregister();
        this.shown.delete('ct-missing');
        this.shown.delete('ct-too-old');
      }
      await this.update();
    };
    this.queue = this.queue.then(step, step);
    return this.queue.catch((err: unknown) => this.log.appendLine(`error: ${String(err)}`));
  }

  dispose(): void {
    this.unregister();
    for (const d of this.disposables) d.dispose();
  }

  private async update(): Promise<void> {
    if (this.registration) return;
    const jsTs = vscode.workspace.getConfiguration('js/ts');
    const state = readiness({
      trusted: vscode.workspace.isTrusted,
      contentMappersEnabled: jsTs.get<boolean>('contentMappers.enabled', true) !== false,
      ts7Enabled: ts7Enabled(),
    });
    this.log.appendLine(`state: ${state}`);
    switch (state) {
      case 'untrusted':
        this.once('untrusted', () =>
          vscode.window
            .showInformationMessage(
              'IntelliSense for .ct files needs a trusted workspace. Syntax colors work without trust; trust this folder to turn IntelliSense on.',
              MANAGE_TRUST,
            )
            .then((answer) => {
              if (answer === MANAGE_TRUST) void vscode.commands.executeCommand('workbench.trust.manage');
            }),
        );
        return;
      case 'mappers-disabled':
        this.once('mappers-disabled', () =>
          vscode.window
            .showInformationMessage(
              'IntelliSense for .ct files is off because the setting js/ts.contentMappers.enabled is false. Set it to true to turn it on.',
              OPEN_SETTING,
            )
            .then((answer) => {
              if (answer === OPEN_SETTING) {
                void vscode.commands.executeCommand('workbench.action.openSettings', 'js/ts.contentMappers.enabled');
              }
            }),
        );
        return;
      case 'ts7-off':
        await this.offerTs7();
        return;
      case 'ready':
        await this.register();
        return;
    }
  }

  /** Decision 8: offer once per workspace to turn on TypeScript 7. */
  private async offerTs7(): Promise<void> {
    if (this.context.workspaceState.get(TS7_PROMPT_SHOWN_KEY)) return;
    if (!(await hasCtFiles())) return;
    await new Promise((resolve) => setTimeout(resolve, timing.ts7PromptDelayMs));
    if (ts7Enabled()) return; // the refresh queued by the configuration change registers
    await this.context.workspaceState.update(TS7_PROMPT_SHOWN_KEY, true);
    this.log.appendLine('offering to turn on TypeScript 7');
    const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
    // Not awaited: an unanswered prompt must not hold up later refreshes.
    void vscode.window
      .showInformationMessage(
        'IntelliSense for .ct files needs TypeScript 7. Turn it on (setting js/ts.experimental.useTsgo)?',
        ENABLE_TS7,
        NOT_NOW,
      )
      .then(async (answer) => {
        if (answer !== ENABLE_TS7) return;
        const target = hasFolder ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await vscode.workspace.getConfiguration('js/ts').update('experimental.useTsgo', true, target);
        if (!hasFolder) {
          void vscode.window.showInformationMessage(
            'TypeScript 7 was turned on in your user settings (js/ts.experimental.useTsgo), because no folder is open.',
          );
        }
      });
  }

  private async register(): Promise<void> {
    const setting = vscode.workspace.getConfiguration('ct').get<string>('path', '');
    const ctPath = await findCt(setting);
    const probe = ctPath ? await probeCt(ctPath) : 'missing';
    if (!ctPath || probe === 'missing') {
      this.log.appendLine(`ct not found (ct.path: ${JSON.stringify(setting)})`);
      const where = setting?.trim() ? `at ${setting.trim()} (setting ct.path)` : 'on PATH';
      this.warn(
        'ct-missing',
        `ct was not found ${where}. Install ct, or set ct.path, then reload the window to get IntelliSense for .ct files.`,
        INSTALL_CT,
        INSTALL_URL,
      );
      return;
    }
    if (probe === 'too-old') {
      this.log.appendLine(`${ctPath} does not support ct content-mapper`);
      this.warn(
        'ct-too-old',
        `The ct at ${ctPath} does not support ct content-mapper, which IntelliSense for .ct files requires. Update ct to the latest release, then reload the window.`,
        UPDATE_CT,
        RELEASES_URL,
      );
      return;
    }

    const api = (await vscode.extensions.getExtension(TS7_EXTENSION_ID)?.activate()) as Partial<Ts7Api> | undefined;
    if (typeof api?.registerContentMappers !== 'function') {
      this.once('ts7-api', () =>
        vscode.window.showWarningMessage(
          `IntelliSense for .ct files needs the TypeScript 7 extension (${TS7_EXTENSION_ID}) with content mapper support. Install or update it.`,
        ),
      );
      return;
    }
    const version = await ctVersion(ctPath);
    this.registration = api.registerContentMappers(this.context.extension.id, [buildContribution(ctPath, version)]);
    this.log.appendLine(`registered content mapper: ${ctPath} content-mapper (ct ${version})`);
  }

  private unregister(): void {
    this.registration?.dispose();
    this.registration = undefined;
  }

  private warn(key: string, message: string, button: string, url: string): void {
    this.once(key, () =>
      vscode.window.showWarningMessage(message, button).then((answer) => {
        if (answer === button) void vscode.env.openExternal(vscode.Uri.parse(url));
      }),
    );
  }

  private once(key: string, show: () => Thenable<unknown>): void {
    if (this.shown.has(key)) return;
    this.shown.add(key);
    void show();
  }
}

function ts7Enabled(): boolean {
  return (
    vscode.workspace.getConfiguration('js/ts').get<boolean>('experimental.useTsgo') === true ||
    vscode.workspace.getConfiguration('typescript').get<boolean>('experimental.useTsgo') === true
  );
}

async function hasCtFiles(): Promise<boolean> {
  if (vscode.workspace.textDocuments.some((d) => d.languageId === 'ct')) return true;
  return (await vscode.workspace.findFiles('**/*.ct', '**/node_modules/**', 1)).length > 0;
}
