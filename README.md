# Cloudticon editors

Editor support for [ct](https://github.com/cloudticon/ct) packages (`.ct` files): TypeScript IntelliSense, type errors and go-to-definition, served by the native TypeScript 7.1 language service through `ct content-mapper`.

- [`vscode/`](vscode/): the VS Code extension `cloudticon.cloudticon-ct` (preview). See [its README](vscode/README.md) for features, requirements and troubleshooting.

Requirements: VS Code ≥ 1.126 with the TypeScript 7 extension (`TypeScriptTeam.native-preview`, installed with the extension) and TypeScript 7 turned on, and `ct` with `ct content-mapper` on your `PATH`.

## Development

```bash
cd vscode
npm ci
npm test            # unit tests (vitest, mocked vscode)
npm run compile     # type check + bundle to out/extension.js
npx vsce package    # build the .vsix
```
