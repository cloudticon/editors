// Runs inside VS Code's extension host (loaded by @vscode/test-electron).
// One fixture per launch, chosen by E2E_FIXTURE.
const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`  ${m}`);

async function waitFor(what, fn, timeoutMs = 60_000, intervalMs = 250) {
  const start = Date.now();
  let last;
  for (;;) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what} (last: ${last && last.message ? last.message : JSON.stringify(last)})`);
    }
    await sleep(intervalMs);
  }
}

async function open(workspace, ...rel) {
  const uri = vscode.Uri.file(path.join(workspace, ...rel));
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc, { preview: false });
  return { uri, doc };
}

/** Position of `needle` in the document; `offset` moves inside or past it. */
function at(doc, needle, offset = 0) {
  const lines = doc.getText().split('\n');
  const line = lines.findIndex((l) => l.includes(needle));
  assert.notEqual(line, -1, `${needle} not found in ${doc.fileName}`);
  return new vscode.Position(line, lines[line].indexOf(needle) + offset);
}

const hoverText = (hovers) =>
  (hovers || []).flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
const labels = (list) => list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
const codeOf = (d) => (d.code && typeof d.code === 'object' ? d.code.value : d.code);
const summary = (uri) =>
  vscode.languages.getDiagnostics(uri).map((d) => `${d.range.start.line + 1}:${d.source}:${codeOf(d)} ${d.message.split('\n')[0]}`);

const hoverAt = (uri, pos) => vscode.commands.executeCommand('vscode.executeHoverProvider', uri, pos);
const completeAt = (uri, pos) => vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, pos);
const definitionAt = (uri, pos) => vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, pos);

/** Waits until hover at pos has text containing `part`; returns the text. */
async function waitHover(uri, pos, part) {
  return waitFor(`hover containing ${part}`, async () => {
    const t = hoverText(await hoverAt(uri, pos));
    return t.includes(part) ? t : false;
  });
}

/** Diagnostics are push-based: give the server a moment to settle, then read. */
async function settledDiagnostics(uri) {
  await sleep(3000);
  return vscode.languages.getDiagnostics(uri);
}

const fixtures = {
  async single(ws, cache) {
    const { uri, doc } = await open(ws, 'main.ct');
    assert.equal(doc.languageId, 'ct');

    const hover = await waitHover(uri, at(doc, 'Values;', 1), 'CtValues');
    log(`hover Values: ${hover.replace(/\s+/g, ' ').slice(0, 60)}`);

    const names = labels(await completeAt(uri, at(doc, 'Values.port', 'Values.'.length)));
    assert.ok(names.includes('name') && names.includes('port'), `completion after "Values.": ${names.slice(0, 8)}`);
    log(`completion after Values.: ${names.slice(0, 4).join(', ')}`);

    const defs = await definitionAt(uri, at(doc, 'webApp', 2));
    const files = defs.map((d) => (d.uri || d.targetUri).fsPath);
    assert.ok(files.length > 0 && files.every((f) => f.startsWith(cache)), `definition outside the package cache: ${files}`);
    log(`definition: ${files[0]}`);

    const diags = await settledDiagnostics(uri);
    assert.equal(diags.length, 1, `expected the one deliberate diagnostic, got: ${summary(uri).join(' | ')}`);
    assert.equal(diags[0].range.start.line, at(doc, 'bad').line);
    assert.equal(diags[0].source, 'ts');
    log(`diagnostic: ${summary(uri)[0]}`);

    assert.equal(doc.languageId, 'ct', 'language id changed');
  },

  async multi(ws) {
    const a = await open(ws, 'a', 'main.ct');
    const b = await open(ws, 'b', 'main.ct');
    await waitHover(a.uri, at(a.doc, 'Values.alphaOnly', 1), 'CtValues');
    await waitHover(b.uri, at(b.doc, 'Values.betaOnly', 1), 'CtValues');

    const aNames = labels(await completeAt(a.uri, at(a.doc, 'Values.alphaOnly', 'Values.'.length)));
    const bNames = labels(await completeAt(b.uri, at(b.doc, 'Values.betaOnly', 'Values.'.length)));
    assert.ok(aNames.includes('alphaOnly') && !aNames.includes('betaOnly'), `a: ${aNames}`);
    assert.ok(bNames.includes('betaOnly') && !bNames.includes('alphaOnly'), `b: ${bNames}`);
    log(`a completes ${aNames.join(',')}; b completes ${bNames.join(',')}`);

    // number = alphaOnly(number) and string = betaOnly(string): clean only if each project has its own Values type.
    await settledDiagnostics(a.uri);
    assert.deepEqual(summary(a.uri), [], 'a/main.ct diagnostics');
    assert.deepEqual(summary(b.uri), [], 'b/main.ct diagnostics');
    log('no diagnostics in either project');
  },

  async dev(ws) {
    const main = await open(ws, 'main.ct');
    const dev = await open(ws, 'dev.ct');
    const hover = await waitHover(dev.uri, at(dev.doc, 'dev(', 1), 'function dev');
    log(`hover dev in dev.ct: ${hover.replace(/\s+/g, ' ').slice(0, 60)}`);

    const mainDiag = await waitFor('"dev" undefined in main.ct', () =>
      vscode.languages.getDiagnostics(main.uri).find((d) => codeOf(d) === 2304 && d.message.includes("'dev'")),
    );
    log(`main.ct: ${mainDiag.message}`);
    await settledDiagnostics(dev.uri);
    assert.deepEqual(summary(dev.uri), [], 'dev.ct diagnostics');
  },

  async 'missing-package'(ws) {
    // TEMPORARY: warm-up workaround for a lost stamp-touch race in ct's content
    // mapper. A download that finishes before TypeScript has registered its
    // watcher on the mapper's stamp file is never noticed, so the import stays
    // at "downloading" forever. This is being fixed in cloudticon/ct (the mapper
    // will re-touch the stamp with backoff until TypeScript reopens). Once a ct
    // with that fix is on master, delete warmup.ct, the warm-up lines and the
    // sleep below, and open main.ct directly.
    // The 2 s sleep gives TypeScript time to register the stamp watcher after
    // the project opened (the hover only proves the project answers requests).
    const warm = await open(ws, 'warmup.ct');
    await waitHover(warm.uri, at(warm.doc, 'Values', 1), 'CtValues');
    await sleep(2000);
    const { uri, doc } = await open(ws, 'main.ct');
    const t0 = Date.now();
    const seen = [];
    const isDownloading = (d) => d.source === 'ct' && codeOf(d) === 99001;
    const first = await waitFor('ct diagnostic 99001', () => {
      const diags = vscode.languages.getDiagnostics(uri);
      return diags.find(isDownloading);
    }, 30_000, 100);
    seen.push(`t=${((Date.now() - t0) / 1000).toFixed(1)}s ${first.message.split('\n')[0]}`);
    assert.equal(first.range.start.line, at(doc, 'k8s-factories').line, 'diagnostic is not on the import');

    await waitFor('package resolved (no 99001, no TS2307) with the deliberate error left', () => {
      const diags = vscode.languages.getDiagnostics(uri);
      const pending = diags.some((d) => isDownloading(d) || codeOf(d) === 2307);
      if (pending || !diags.some((d) => d.message.includes('not assignable'))) throw new Error(summary(uri).join(' | '));
      return true;
    }, 60_000, 250);
    seen.push(`t=${((Date.now() - t0) / 1000).toFixed(1)}s resolved`);
    seen.forEach(log);

    const diags = await settledDiagnostics(uri);
    assert.equal(diags.length, 1, `after download: ${summary(uri).join(' | ')}`);
    await waitHover(uri, at(doc, 'Values.port', 1), 'CtValues');
  },
};

exports.run = async function run() {
  const fixture = process.env.E2E_FIXTURE;
  assert.ok(fixtures[fixture], `unknown fixture ${fixture}`);
  await fixtures[fixture](process.env.E2E_WORKSPACE, process.env.CT_CACHE_DIR);
};
