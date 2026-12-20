# Cloudticon editors

Editor support for [ct](https://github.com/cloudticon/ct) packages (`.ct` files): TypeScript IntelliSense, type errors and go-to-definition, served by the native TypeScript 7.1 language service through `ct content-mapper`.

- [`vscode/`](vscode/): the VS Code extension `cloudticon.cloudticon-ct` (preview). See [its README](vscode/README.md) for features, requirements and troubleshooting.

## Requirements

- VS Code 1.126 or newer.
- The TypeScript 7 extension [`TypeScriptTeam.native-preview`](https://marketplace.visualstudio.com/items?itemName=TypeScriptTeam.native-preview). It is installed together with this extension as part of its extension pack, and it turns TypeScript 7 on at its first run. If it is still off, the extension offers to turn it on.
- `ct` with `ct content-mapper` (a ct release newer than v0.1.0-beta.3, see [releases](https://github.com/cloudticon/ct/releases)) on your `PATH`, or its location in the `ct.path` setting.
- A trusted workspace: IntelliSense runs `ct`. Colors work without trust.

Troubleshooting (one entry per message the extension shows) is in the [extension README](vscode/README.md#troubleshooting).

## Cursor, VSCodium and other editors

The extension is published on the VS Code Marketplace only, not on Open VSX: `TypeScriptTeam.native-preview` is not on Open VSX yet, so the extension pack cannot install it there. Installing the `.vsix` from a [GitHub release](https://github.com/cloudticon/editors/releases) in Cursor or VSCodium gives syntax colors only. This will be revisited when the official TypeScript 7 extension appears on Open VSX.

## Development

```bash
cd vscode
npm ci              # npm 11 or newer is needed to regenerate package-lock.json
npm test            # unit tests (vitest, mocked vscode)
npm run compile     # type check + bundle to out/extension.js
npx vsce package    # build the .vsix (do not commit it)
```

End-to-end tests start a real VS Code with the TypeScript 7 extension and a real `ct`:

```bash
cd vscode
CT_BIN=/path/to/ct npm run test:e2e              # macOS / Windows
CT_BIN=/path/to/ct xvfb-run -a npm run test:e2e  # Linux (needs xvfb)
```

## Releasing (owner)

The workflow `.github/workflows/release.yml` runs on a `v*` tag: it checks that the tag equals `vscode/package.json` `version`, runs the tests, packages the `.vsix`, publishes it to the Marketplace as `cloudticon.cloudticon-ct` and attaches it to the GitHub release.

1. Once: add the secret `VSCE_PAT` to `cloudticon/editors`. It is an Azure DevOps personal access token of a member of the `cloudticon` Marketplace publisher, created with **Organization: All accessible organizations** and the scope **Marketplace › Manage** (a token limited to one organization is rejected with 401).
2. Bump `version` in `vscode/package.json` and merge it to `master`.
3. Tag the commit `vX.Y.Z` (the same version) on `master` and push the tag.
4. After the first release: archive `cloudticon/ct-vscode` on GitHub, after adding a README pointer to `cloudticon/editors`.
