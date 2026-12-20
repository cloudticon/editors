// Which condition stands between the user and IntelliSense for .ct files.
// No `vscode` import: the caller reads the inputs from the editor.

export type Readiness =
  /** Untrusted workspace: never run ct, explain that trust is needed. */
  | 'untrusted'
  /** `js/ts.contentMappers.enabled` is false: explain the setting. */
  | 'mappers-disabled'
  /** TypeScript 7 (`js/ts.experimental.useTsgo`) is off: offer to turn it on. */
  | 'ts7-off'
  /** Find and check ct, then register the content mapper. */
  | 'ready';

export interface Conditions {
  trusted: boolean;
  contentMappersEnabled: boolean;
  ts7Enabled: boolean;
}

export function readiness({ trusted, contentMappersEnabled, ts7Enabled }: Conditions): Readiness {
  if (!trusted) return 'untrusted';
  if (!contentMappersEnabled) return 'mappers-disabled';
  if (!ts7Enabled) return 'ts7-off';
  return 'ready';
}
