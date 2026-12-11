'use strict';
// Loads the real extension code against a small fake of the editor API, then asks the providers
// the same questions the editor would ask: hover, completion, definition and signature help.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');
const fs = require('fs');

const libraryFolder = path.join(__dirname, 'fixtures', 'library');
const projectFile = path.join(__dirname, 'fixtures', 'project', 'Main.st');

const registeredProviders = {};
const fakeVscode = {
  StatusBarAlignment: { Left: 1 },
  CompletionItemKind: { Method: 1, EnumMember: 2, Field: 3, Property: 4, Variable: 5, Keyword: 6, Enum: 7, Class: 8, Function: 9 },
  MarkdownString: class { constructor(value) { this.value = value; } },
  CompletionItem: class { constructor(label, kind) { this.label = label; this.kind = kind; } },
  Hover: class { constructor(contents, range) { this.contents = contents; this.range = range; } },
  Location: class { constructor(uri, position) { this.uri = uri; this.position = position; } },
  Position: class { constructor(line, character) { this.line = line; this.character = character; } },
  Uri: { file: (fsPath) => ({ fsPath, scheme: 'file', toString: () => `file://${fsPath}` }) },
  SignatureInformation: class { constructor(label, documentation) { this.label = label; this.documentation = documentation; } },
  ParameterInformation: class { constructor(label, documentation) { this.label = label; this.documentation = documentation; } },
  SignatureHelp: class {},
  EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
  SemanticTokensLegend: class { constructor(tokenTypes, tokenModifiers) { this.tokenTypes = tokenTypes; this.tokenModifiers = tokenModifiers; } },
  SemanticTokensBuilder: class {
    constructor() { this.tokens = []; }
    push(line, column, length, tokenType, modifiers) { this.tokens.push({ line, column, length, tokenType, modifiers }); }
    build() { return this.tokens; }
  },
  window: {
    createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
    createStatusBarItem: () => ({ show() {}, dispose() {} }),
  },
  languages: {
    registerHoverProvider: (selector, provider) => { registeredProviders.hover = provider; return { dispose() {} }; },
    registerDefinitionProvider: (selector, provider) => { registeredProviders.definition = provider; return { dispose() {} }; },
    registerCompletionItemProvider: (selector, provider) => { registeredProviders.completion = provider; return { dispose() {} }; },
    registerDocumentSemanticTokensProvider: (selector, provider) => { registeredProviders.semanticTokens = provider; return { dispose() {} }; },
    registerSignatureHelpProvider: (selector, provider) => { registeredProviders.signature = provider; return { dispose() {} }; },
  },
  commands: { registerCommand: () => ({ dispose() {} }) },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: path.dirname(projectFile) } }],
    textDocuments: [],
    getConfiguration: () => ({ get: (key, fallback) => (key === 'libraryPaths' ? [libraryFolder] : fallback) }),
    onDidChangeTextDocument: () => ({ dispose() {} }),
    onDidChangeConfiguration: () => ({ dispose() {} }),
    createFileSystemWatcher: () => ({ onDidCreate() {}, onDidChange() {}, onDidDelete() {}, dispose() {} }),
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, ...rest) {
  return request === 'vscode' ? fakeVscode : originalLoad.call(this, request, ...rest);
};

/** A minimal text document: enough of the editor's document API for the providers. */
function fakeDocument(text, filePath) {
  const lines = text.split(/\r?\n/);
  return {
    uri: fakeVscode.Uri.file(filePath),
    version: 1,
    languageId: 'stlens-structured-text',
    getText: () => text,
    lineAt: (line) => ({ text: lines[line] }),
    getWordRangeAtPosition(position, pattern) {
      const lineText = lines[position.line];
      for (const match of lineText.matchAll(new RegExp(pattern.source, 'g'))) {
        if (position.character >= match.index && position.character <= match.index + match[0].length) {
          return { start: { line: position.line, character: match.index }, end: { line: position.line, character: match.index + match[0].length } };
        }
      }
      return undefined;
    },
  };
}

const extension = require('../src/extension');

test('activate registers providers and indexes the workspace and library folder', async () => {
  const context = { subscriptions: [] };
  extension.activate(context);
  await new Promise((resolve) => setTimeout(resolve, 300)); // indexing runs asynchronously
  assert.ok(registeredProviders.hover && registeredProviders.completion && registeredProviders.definition && registeredProviders.signature);
  assert.ok(extension._testing.symbolIndex.findDeclaration('AnalogChannel'));
  assert.ok(extension._testing.symbolIndex.findDeclaration('Main'));
});

const documentText = [
  'PROGRAM Main',
  'VAR',
  '    channelOne : AnalogChannel;',
  'END_VAR',
  'channelOne.eDiagInfo := DIAGNOSTIC_STATE.DONE;',
  'channelOne(xResetError := FALSE, ',
  'channelOne.',
  'channelOne.eDiagInfo.',
  'CHANNEL_MODE.',
  'END_PROGRAM',
].join('\n');
const document = fakeDocument(documentText, projectFile);
const at = (line, character) => new fakeVscode.Position(line, character);

test('hover on an output of a block instance shows its type and comment', () => {
  const hover = registeredProviders.hover.provideHover(document, at(4, 15)); // inside "eDiagInfo"
  assert.ok(hover, 'expected a hover');
  assert.match(hover.contents.value, /eDiagInfo : CommonTypes\.DIAGNOSTIC_STATE/);
  assert.match(hover.contents.value, /output of AnalogChannel/);
});

test('hover on an enumeration value shows its number and description', () => {
  const hover = registeredProviders.hover.provideHover(document, at(4, 42)); // "DONE"
  assert.match(hover.contents.value, /DONE : DIAGNOSTIC_STATE := 1/);
  assert.match(hover.contents.value, /finished successfully/);
});

test('hover on the block instance shows the variable and the block signature', () => {
  const hover = registeredProviders.hover.provideHover(document, at(2, 6)); // "channelOne" in declaration
  assert.match(hover.contents.value, /FUNCTION_BLOCK AnalogChannel/);
  assert.match(hover.contents.value, /Configures one input channel/);
});

test('completion after a dot lists inputs and outputs', () => {
  const items = registeredProviders.completion.provideCompletionItems(document, at(6, 11));
  const labels = items.map((item) => item.label);
  assert.deepStrictEqual(labels.slice(0, 3), ['xResetError', 'uiChannel', 'eMode']);
  assert.ok(labels.includes('eDiagInfo'));
});

test('completion after a dot on an output of enumeration type lists the enumeration values', () => {
  const items = registeredProviders.completion.provideCompletionItems(document, at(7, 21));
  assert.deepStrictEqual(items.map((item) => item.label), ['INACTIVE', 'DONE', 'OPEN_CIRCUIT']);
  assert.match(items[1].detail, /= 1/);
});

test('completion after the type name lists the modes (CHANNEL_MODE.)', () => {
  const items = registeredProviders.completion.provideCompletionItems(document, at(8, 13));
  assert.deepStrictEqual(items.map((item) => item.label), ['UNCHANGED', 'DIGITAL', 'VOLTAGE_10V', 'MONITOR']);
});

test('inside a call, parameter names are offered with := and =>', () => {
  const items = registeredProviders.completion.provideCompletionItems(document, at(5, 33));
  const xError = items.find((item) => item.label === 'xError');
  assert.strictEqual(xError.insertText, 'xError => ');
  assert.strictEqual(items.find((item) => item.label === 'uiChannel').insertText, 'uiChannel := ');
});

test('type completion after a colon in a variable section', () => {
  const typeDocument = fakeDocument('PROGRAM P\nVAR\n    a : \nEND_VAR\nEND_PROGRAM', projectFile);
  const labels = registeredProviders.completion.provideCompletionItems(typeDocument, at(2, 8)).map((item) => item.label);
  assert.ok(labels.includes('BOOL') && labels.includes('AnalogChannel') && labels.includes('CHANNEL_MODE'));
  assert.ok(!labels.includes('IF'));
});

test('signature help shows block parameters and follows the comma count', () => {
  const help = registeredProviders.signature.provideSignatureHelp(document, at(5, 33));
  assert.match(help.signatures[0].label, /^AnalogChannel\(xResetError : BOOL, uiChannel : UINT, eMode : CHANNEL_MODE\)$/);
  assert.strictEqual(help.activeParameter, 1);
});

test('go to definition of a member points to the library file and line', () => {
  const location = registeredProviders.definition.provideDefinition(document, at(4, 15));
  assert.ok(location.uri.fsPath.endsWith('ANALOG_CHANNEL.st'));
  assert.strictEqual(location.position.line, 10); // line of eDiagInfo in ANALOG_CHANNEL.st (counting from 0)
});

test('colouring: block, parameter-free variable, output property and enumeration value get different classes', () => {
  const { TOKEN_TYPES } = require('../src/semanticColoring');
  const tokens = registeredProviders.semanticTokens.provideDocumentSemanticTokens(document);
  const typeNameAt = (line, column) => {
    const token = tokens.find((candidate) => candidate.line === line && candidate.column === column);
    return token && TOKEN_TYPES[token.tokenType];
  };
  assert.strictEqual(typeNameAt(2, 4), 'variable');   // channelOne (declaration)
  assert.strictEqual(typeNameAt(2, 17), 'class');      // AnalogChannel (function block type)
  assert.strictEqual(typeNameAt(4, 0), 'variable');    // channelOne
  assert.strictEqual(typeNameAt(4, 11), 'property');   // eDiagInfo
  assert.strictEqual(typeNameAt(4, 24), 'enum');       // DIAGNOSTIC_STATE
  assert.strictEqual(typeNameAt(4, 41), 'enumMember'); // DONE
});
