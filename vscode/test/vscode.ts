// Hand-written stand-in for the `vscode` module, wired in by the alias in
// vitest.config.mjs. Tests drive it through `mock` and `reset()`.
import { vi } from 'vitest';

type Listener<T> = (value: T) => unknown;

export class EventEmitter<T> {
  private listeners: Listener<T>[] = [];
  event = (listener: Listener<T>) => {
    this.listeners.push(listener);
    return new Disposable(() => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    });
  };
  fire(value: T) {
    for (const l of [...this.listeners]) l(value);
  }
}

export class Disposable {
  constructor(private readonly callOnDispose?: () => void) {}
  dispose() {
    this.callOnDispose?.();
  }
}

export enum ConfigurationTarget {
  Global = 1,
  Workspace = 2,
  WorkspaceFolder = 3,
}

export const Uri = {
  parse: (value: string) => ({ toString: () => value, fsPath: value.replace(/^file:\/\//, '') }),
};

const trustGranted = new EventEmitter<void>();
const configurationChanged = new EventEmitter<{ affectsConfiguration(section: string): boolean }>();
const extensionsChanged = new EventEmitter<void>();

export const mock = {
  trusted: true,
  /** Settings by full key, e.g. "js/ts.experimental.useTsgo". */
  config: {} as Record<string, unknown>,
  workspaceFolders: [{ uri: Uri.parse('file:///ws') }] as unknown[] | undefined,
  ctFilesInWorkspace: true,
  textDocuments: [] as { languageId: string }[],
  registration: { dispose: vi.fn() },
  api: { registerContentMappers: vi.fn() } as Record<string, unknown>,
  /** Whether the TypeScript 7 extension is in the extension host (getExtension finds it). */
  ts7Installed: true,
  /** Makes the TypeScript 7 extension's activate() reject with this error. */
  ts7ActivateError: undefined as Error | undefined,
  output: { appendLine: vi.fn(), show: vi.fn(), dispose: vi.fn() },
  configUpdate: vi.fn(),
  /** Answer the next information message with this button title. */
  infoAnswer: undefined as string | undefined,
};

export const window = {
  showInformationMessage: vi.fn(async () => mock.infoAnswer),
  showWarningMessage: vi.fn(async () => undefined),
  createOutputChannel: vi.fn(() => mock.output),
};

export const workspace = {
  get isTrusted() {
    return mock.trusted;
  },
  get workspaceFolders() {
    return mock.workspaceFolders;
  },
  get textDocuments() {
    return mock.textDocuments;
  },
  getConfiguration: (section: string) => ({
    get: (key: string, defaultValue?: unknown) => mock.config[`${section}.${key}`] ?? defaultValue,
    update: (key: string, value: unknown, target: ConfigurationTarget) =>
      mock.configUpdate(`${section}.${key}`, value, target),
  }),
  findFiles: vi.fn(async () => (mock.ctFilesInWorkspace ? [Uri.parse('file:///ws/main.ct')] : [])),
  onDidGrantWorkspaceTrust: trustGranted.event,
  onDidChangeConfiguration: configurationChanged.event,
};

export const extensions = {
  getExtension: vi.fn((id: string) =>
    id === 'TypeScriptTeam.native-preview' && mock.ts7Installed
      ? {
          activate: async () => {
            if (mock.ts7ActivateError) throw mock.ts7ActivateError;
            return mock.api;
          },
        }
      : undefined,
  ),
  onDidChange: extensionsChanged.event,
};

export const env = { openExternal: vi.fn(async () => true) };
export const commands = { executeCommand: vi.fn(async () => undefined) };

/** Sets a setting and fires onDidChangeConfiguration for it. */
export function changeSetting(key: string, value: unknown) {
  mock.config[key] = value;
  configurationChanged.fire({ affectsConfiguration: (s) => key === s || key.startsWith(`${s}.`) });
}

export function grantTrust() {
  mock.trusted = true;
  trustGranted.fire();
}

/** Sets whether the TypeScript 7 extension is present and fires extensions.onDidChange. */
export function changeExtensions(ts7Installed: boolean) {
  mock.ts7Installed = ts7Installed;
  extensionsChanged.fire();
}

export function reset() {
  vi.clearAllMocks();
  // Drop answers queued with mockResolvedValueOnce that a failed test left behind.
  window.showInformationMessage.mockReset().mockImplementation(async () => mock.infoAnswer);
  window.showWarningMessage.mockReset().mockImplementation(async () => undefined);
  mock.trusted = true;
  mock.config = { 'js/ts.experimental.useTsgo': true };
  mock.workspaceFolders = [{ uri: Uri.parse('file:///ws') }];
  mock.ctFilesInWorkspace = true;
  mock.textDocuments = [];
  mock.registration = { dispose: vi.fn() };
  mock.api = { registerContentMappers: vi.fn(() => mock.registration) };
  mock.configUpdate = vi.fn(async (key: string, value: unknown) => changeSetting(key, value));
  mock.infoAnswer = undefined;
  mock.ts7Installed = true;
  mock.ts7ActivateError = undefined;
  mock.output = { appendLine: vi.fn(), show: vi.fn(), dispose: vi.fn() };
}
