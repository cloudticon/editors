# Cloudticon editors

Editor support for [ct](https://github.com/cloudticon/ct) packages (`.ct` files): TypeScript IntelliSense, type errors and go-to-definition, served by the native TypeScript 7.1 language service through `ct content-mapper`.

- `vscode/`: the VS Code extension (in progress, see `docs/plans/`).

Requirements: VS Code ≥ 1.126 with the TypeScript 7 extension (`TypeScriptTeam.native-preview`), and `ct` with `ct content-mapper` on your `PATH`.
