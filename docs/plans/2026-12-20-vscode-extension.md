# VS Code extension on TypeScript 7 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The repository `cloudticon/editors` whose first editor is VS Code: `.ct` files get colors, IntelliSense, type errors and go-to-definition through the native TypeScript 7.1 language service, with `ct content-mapper` (cloudticon/ct, `docs/superpowers/plans/2026-12-20-ct-content-mapper.md`, merged in ct PR #11) doing all ct-specific work.

**Architecture:** The extension is thin. It declares the `ct` language (grammar reused from `cloudticon/ct-vscode`), depends on the official TypeScript 7 extension (`TypeScriptTeam.native-preview`), finds the user's `ct`, checks it with `ct content-mapper --probe`, and calls `registerContentMappers(context.extension.id, [{ extensions: [".ct"], inferredProjectContribution: { options: {}, manifest: { name: "ct", version, exec: [ctPath, "content-mapper"], dynamicConfig: true } } }])`. No tsserver plugin, no language switching, no `ct types` runs, no tsconfig.json in user repositories.

**Tech Stack:** TypeScript, VS Code extension API, `TypeScriptTeam.native-preview` (TypeScript 7.1 extension API: `registerContentMappers`), esbuild for bundling, vitest, `@vscode/vsce`.

**Spec:** Decisions of the session of 2026-12-20 (below), the content mapper plan's "Verified behaviour", and `docs/spike-2026-12.md` (Task 1, done).

## Global Constraints

- Requires ct with `ct content-mapper --probe` printing `content-mapper 1`.
- Requires TypeScript 7.1 (content mappers are a 7.1 feature) through `TypeScriptTeam.native-preview`.
- The extension never runs `ct` outside a trusted workspace.
- Published under the existing Marketplace ID `cloudticon.cloudticon-ct` (it has no users yet). `cloudticon/ct-vscode` is archived after the first release.
- Every user-facing message names the fix (install link, update link, setting name).

## Decisions

1. **VS Code only for now**; the repository layout (`vscode/`, `e2e/`) leaves room for Neovim/Zed later.
2. **Build new, don't patch** the tsserver-plugin extension.
3. **TypeScript comes from `TypeScriptTeam.native-preview`**, not bundled. It is listed in `extensionPack`, not `extensionDependencies` (amended after the final review): native-preview does not support untrusted workspaces, and a hard dependency on it made VS Code disable this extension in Restricted Mode, breaking Decision 6. The extension checks at runtime that the TS 7 API is there.
4. **ct is the user's installed binary** (`ct.path` setting, else `PATH`). Missing ct → warning with the install link; ct without content-mapper → warning with the update link.
5. **Packages missing from the cache are fetched by the mapper in the background** (the user sees a "downloading" diagnostic). A failure shows the error at the import and is retried automatically.
6. **Untrusted workspace:** `capabilities.untrustedWorkspaces.supported = "limited"`. Colors work; the extension shows one info message explaining that IntelliSense needs trust (content mappers only run in trusted workspaces).
7. **Several ct projects in one folder** work from day one (handled by the mapper, see its Decision 4).
8. **TypeScript 7 is opt-in in VS Code** (`js/ts.experimental.useTsgo`). When a workspace has `.ct` files and TS 7 is off, the extension offers to turn it on for the workspace (one-click prompt, "Enable TypeScript 7" / "Not now"). The spike (Task 1) confirms that the setting works at workspace level; if it only works at user level, the prompt sets it there and says so.
9. **Marketplace only, no Open VSX for now.** Checked 2026-12-20: `TypeScriptTeam.native-preview` is not on Open VSX (only unofficial copies such as `Nsttt.native-preview` 0.2026.3 and `kriya.tsgo`), so the dependency cannot be met there. Full support (IntelliSense, type errors) is in VS Code from the Marketplace. Cursor/VSCodium users who install the `.vsix` get colors only. Revisit when the official extension appears on Open VSX.

## Review Focus

- **TypeScript 7 not enabled**: the user expects a clear message with one-click enabling, not silent plain-text `.ct` files. Covered by `showsEnableTs7Prompt` (Task 2).
- **`ct` on PATH but too old**: the user expects an update hint, not a broken server. Covered by `warnsOnOldCt` (Task 2).
- **Untrusted folder**: colors work, one info message, `ct` is never run. Covered by `doesNotRunCtWhenUntrusted` (Task 2).
- **`js/ts.contentMappers.enabled: false`**: the user expects to be told why IntelliSense is off. Covered by `explainsDisabledContentMappers` (Task 2).
- **Fresh clone with uncached packages**: IntelliSense appears after the download without reload. Covered by e2e `missing-package` (Task 3).

---

### Task 1: Spike in real VS Code — done

Results in `docs/spike-2026-12.md`. Consequences for the tasks below: `engines.vscode` is `^1.126.0`; the TS 7 prompt writes `js/ts.experimental.useTsgo: true` at workspace scope (scope `window`); there is no separate content-mapper permission prompt to explain, only `js/ts.contentMappers.enabled` and workspace trust.

### Task 2: Extension

**Files (repo `cloudticon/editors`):**
- Create: `vscode/package.json`, `vscode/src/extension.ts`, `vscode/src/ct.ts`, `vscode/src/ct.test.ts`, `vscode/src/activate.test.ts`, `vscode/syntaxes/ct.tmLanguage.json` and `vscode/language-configuration.json` and `vscode/media/*` (copied from ct-vscode), `vscode/build.mjs`, `.github/workflows/ci.yml`

**Interfaces:**
- Produces: `findCt(setting: string | undefined): Promise<string | undefined>`; `probeCt(path: string): Promise<"ok" | "too-old" | "missing">` (runs `ct content-mapper --probe`, expects `content-mapper 1`); `buildContribution(ctPath: string, ctVersion: string): ContentMapperContribution`.

- [ ] **Step 1:** Write vitest tests with the `vscode` module mocked: `buildsContribution` (exact object from Architecture), `warnsOnOldCt`, `warnsWhenCtMissing`, `doesNotRunCtWhenUntrusted`, `explainsDisabledContentMappers`, `showsEnableTs7Prompt` (Decision 8: prompt shown once per workspace when `.ct` files exist and TS 7 is off; "Enable" writes `js/ts.experimental.useTsgo: true` at workspace scope).
- [ ] **Step 2:** Run `npm test`, see FAIL. Implement. Run, see PASS.
- [ ] **Step 3:** `package.json`: `contributes.languages` (`id: "ct"`, `.ct`, icon), `grammars`, `configuration` (`ct.path`), `extensionPack` (see Decision 3), `capabilities.untrustedWorkspaces`. No `typescriptServerPlugins`.
- [ ] **Step 4:** Commit `Add VS Code extension for ct on TypeScript 7`.

### Task 3: End-to-end check in real VS Code

**Files:** `vscode/test/e2e/run.mjs` (downloads VS Code stable and the linux-x64 `TypeScriptTeam.native-preview` package, installs it into a scratch extensions dir, runs `@vscode/test-electron` with `--disable-workspace-trust` and user setting `js/ts.experimental.useTsgo: true`), `vscode/test/e2e/suite.js`, `vscode/test/e2e/fixtures/{single,multi,dev,missing-package}/…`, CI job under `xvfb-run`.

- [ ] **Step 1:** Port the spike (`docs/spike-2026-12.md`) into a test runner that loads the real extension from `vscode/` with `ct.path` set to a ct built from cloudticon/ct master.
- [ ] **Step 2:** Assertions per fixture: `single`: language id stays `ct`, hover on `Values` shows `CtValues`, completion after `Values.` lists the values keys, definition of an imported factory lands in the package cache, only the one deliberate diagnostic; `multi`: two projects with different `Values` types; `dev`: `dev` is undefined in `main.ct` and defined in `dev.ct`; `missing-package` (empty `CT_CACHE_DIR`, real public `github.com/cloudticon/k8s-factories@master`): a `ct` diagnostic code 99001 first, then resolved within 60 s.
- [ ] **Step 3:** CI builds ct from cloudticon/ct master (Go) and runs the e2e under `xvfb-run`. Commit `Add end-to-end tests in real VS Code`.

### Task 4: Release and handover

- [ ] Release workflow (tag `v*`): `vsce package`, publish to Marketplace as `cloudticon.cloudticon-ct` (not Open VSX, Decision 9); attach the `.vsix` to the GitHub release.
- [ ] README: requirements (VS Code, TypeScript 7.1 extension, ct ≥ the release with content-mapper, workspace trust), troubleshooting (each warning from Task 2).
- [ ] After the first release, archive `cloudticon/ct-vscode` with a README pointer to editors.
