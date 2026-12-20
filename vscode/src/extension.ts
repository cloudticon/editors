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
const SHOW_OUTPUT = 'Show Output';

export const timing = {
  /**
   * How long to wait before offering to turn on TypeScript 7. On its first
   * activation the TypeScript 7 extension turns js/ts.experimental.useTsgo on
   * by itself, without awaiting the write; the prompt must not race it.
   */
  ts7PromptDelayMs: 3000,
  /**
   * How long to wait for the TypeScript 7 extension to appear in the extension
   * host before warning that it is missing. VS Code enables it only after
   * workspace trust is granted (it does not support Restricted Mode), so it can
   * show up shortly after our own refresh; extensions.onDidChange then retries.
   */
  ts7ExtensionGraceMs: 5000,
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
  private disposed = false;
  /** Waiting for the TypeScript 7 extension to appear: 'over' once the grace period ended. */
  private ts7Grace: 'none' | 'waiting' | 'over' = 'none';
  private ts7GraceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.disposables.push(
      vscode.workspace.onDidGrantWorkspaceTrust(() => void this.refresh()),
      vscode.extensions.onDidChange(() => void this.refresh()),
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
        this.shown.delete('ct-failed');
      }
      await this.update();
    };
    this.queue = this.queue.then(step, step);
    return this.queue.catch((err: unknown) => {
      this.log.appendLine(`error: ${err instanceof Error && err.stack ? err.stack : String(err)}`);
      this.once('start-error', () =>
        vscode.window
          .showWarningMessage(
            'Cloudticon: could not start .ct IntelliSense — see the Cloudticon output channel',
            SHOW_OUTPUT,
          )
          .then((answer) => {
            if (answer === SHOW_OUTPUT) this.log.show();
          }),
      );
    });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.ts7GraceTimer);
    this.unregister();
    for (const d of this.disposables) d.dispose();
  }

  private async update(): Promise<void> {
    if (this.disposed || this.registration) return;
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
    if (this.disposed) return;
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
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const ctPath = await findCt(setting, { workspaceFolder });
    const probe = ctPath ? await probeCt(ctPath) : { status: 'missing' as const };
    if (!ctPath || probe.status === 'missing') {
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
    if (probe.status === 'failed') {
      this.log.appendLine(`${ctPath} content-mapper --probe failed: ${probe.error}`);
      this.once('ct-failed', () =>
        vscode.window.showWarningMessage(`ct did not answer \`ct content-mapper --probe\`: ${probe.error}`),
      );
      return;
    }
    if (probe.status === 'too-old') {
      this.log.appendLine(`${ctPath} does not support ct content-mapper`);
      this.warn(
        'ct-too-old',
        `The ct at ${ctPath} does not support ct content-mapper, which IntelliSense for .ct files requires. Update ct to the latest release, then reload the window.`,
        UPDATE_CT,
        RELEASES_URL,
      );
      return;
    }

    const ts7 = vscode.extensions.getExtension(TS7_EXTENSION_ID);
    if (!ts7) {
      this.ts7Absent();
      return;
    }
    let api: Partial<Ts7Api> | undefined;
    try {
      api = (await ts7.activate()) as Partial<Ts7Api> | undefined;
    } catch (err) {
      throw new Error(`activating ${TS7_EXTENSION_ID} failed: ${String(err)}`, { cause: err });
    }
    if (this.disposed) return;
    if (typeof api?.registerContentMappers !== 'function') {
      this.log.appendLine(`${TS7_EXTENSION_ID} has no registerContentMappers API`);
      this.warnTs7Missing();
      return;
    }
    const version = await ctVersion(ctPath);
    this.registration = api.registerContentMappers(this.context.extension.id, [buildContribution(ctPath, version)]);
    this.log.appendLine(`registered content mapper: ${ctPath} content-mapper (ct ${version})`);
  }

  /**
   * The TypeScript 7 extension is not in the extension host. It may still
   * appear (VS Code enables it after trust is granted, or the user installs
   * it): extensions.onDidChange refreshes then. Warn only when it is still
   * absent after the grace period.
   */
  private ts7Absent(): void {
    this.log.appendLine(`${TS7_EXTENSION_ID} is not installed or not enabled`);
    if (this.ts7Grace === 'over') {
      this.warnTs7Missing();
      return;
    }
    if (this.ts7Grace === 'waiting') return;
    this.ts7Grace = 'waiting';
    this.ts7GraceTimer = setTimeout(() => {
      this.ts7Grace = 'over';
      if (!this.disposed) void this.refresh();
    }, timing.ts7ExtensionGraceMs);
  }

  private warnTs7Missing(): void {
    this.once('ts7-api', () =>
      vscode.window.showWarningMessage(
        `IntelliSense for .ct files needs the TypeScript 7 extension (${TS7_EXTENSION_ID}) with content mapper support. Install or update it.`,
      ),
    );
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
