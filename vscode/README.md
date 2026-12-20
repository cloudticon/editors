# Cloudticon for VS Code

> **Preview.** Expect changes between releases.

Language support for [ct](https://github.com/cloudticon/ct) packages (`.ct` files): Kubernetes manifests written in TypeScript.

## Features

- **Syntax colors** for `.ct` files, everywhere (also in untrusted folders).
- **IntelliSense from TypeScript 7**: completion, hover, signature help, type errors and go-to-definition, including into imported packages such as `github.com/cloudticon/k8s@master`.
- **Typed `Values` and `Release`** from your `values.json` / `values.yaml`, and `dev.ct` globals only in `dev.ct`.
- **Imports just work**: packages that are not in ct's cache yet are downloaded in the background (you see a "downloading …" diagnostic at the import) and IntelliSense picks them up without a reload. Several ct projects in one folder are fine.

All ct-specific work is done by your installed `ct` (`ct content-mapper`), which the TypeScript 7 language service runs for `.ct` files. You don't need a `tsconfig.json` or `node_modules` in your project.

## Requirements

- **VS Code 1.126 or newer.**
- **The TypeScript 7 extension** ([`TypeScriptTeam.native-preview`](https://marketplace.visualstudio.com/items?itemName=TypeScriptTeam.native-preview)). It is installed together with this extension, as part of its extension pack. If you uninstall or disable it, syntax colors keep working and the extension tells you that IntelliSense needs it.
- **TypeScript 7 turned on** (setting `js/ts.experimental.useTsgo`). When a folder has `.ct` files and TypeScript 7 is off, the extension offers to turn it on for the workspace with one click.
- **ct with `ct content-mapper`** on your `PATH`, or set **`ct.path`** to the binary. Check with `ct content-mapper --probe`, which prints `content-mapper 1`. A ct release newer than v0.1.0-beta.3 is needed ([releases](https://github.com/cloudticon/ct/releases)); [install ct](https://github.com/cloudticon/ct#install).
- **A trusted workspace.** IntelliSense runs `ct`, so it only works in folders you trust.

Cursor and VSCodium (Open VSX): this extension is published on the VS Code Marketplace only. The TypeScript 7 extension is Marketplace-only too, so installing the `.vsix` from a [GitHub release](https://github.com/cloudticon/editors/releases) gives syntax colors only.

## Settings

| Setting | Default | Description |
|---|---|---|
| `ct.path` | empty | Path to the `ct` binary. Empty: find `ct` on `PATH`. A leading `~` is your home directory; a relative path is resolved against the first workspace folder. |

## Troubleshooting

Each message the extension shows, and what to do:

- **"IntelliSense for .ct files needs TypeScript 7. Turn it on (setting js/ts.experimental.useTsgo)?"** Click **Enable TypeScript 7** to set `js/ts.experimental.useTsgo` to `true` for this workspace. It is asked once per workspace; you can also set the setting yourself.
- **"TypeScript 7 was turned on in your user settings … because no folder is open."** With no folder open there are no workspace settings, so the setting went to your user settings. Set `js/ts.experimental.useTsgo` back to `false` there to undo it.
- **"IntelliSense for .ct files needs a trusted workspace."** The folder is in Restricted Mode, where VS Code also disables the TypeScript 7 extension. Trust it (**Manage Workspace Trust**) and IntelliSense starts without a reload.
- **"IntelliSense for .ct files is off because the setting js/ts.contentMappers.enabled is false."** Set `js/ts.contentMappers.enabled` to `true` (**Open Setting**).
- **"ct was not found on PATH" / "ct was not found at … (setting ct.path)"** [Install ct](https://github.com/cloudticon/ct#install), or point `ct.path` at it, then reload the window.
- **"The ct at … does not support ct content-mapper"** Your ct is too old. [Update ct](https://github.com/cloudticon/ct/releases) to the latest release, then reload the window.
- **"ct did not answer `ct content-mapper --probe`: …"** ct was found but timed out, was killed or failed when the extension checked it. The message and the **Cloudticon** output channel show the error; run `ct content-mapper --probe` in a terminal to see what happens, then reload the window.
- **"IntelliSense for .ct files needs the TypeScript 7 extension (TypeScriptTeam.native-preview) with content mapper support."** Install, enable or update the TypeScript 7 extension. IntelliSense starts as soon as it is available.
- **"Cloudticon: could not start .ct IntelliSense — see the Cloudticon output channel"** Something failed while starting IntelliSense (for example the TypeScript 7 extension did not activate). **Show Output** opens the channel with the error.

The **Cloudticon** output channel (View → Output) shows which `ct` was found and whether the content mapper was registered. Errors inside `.ct` files (for example a failed package download) appear as diagnostics at the import and are retried automatically.

## License

MIT
