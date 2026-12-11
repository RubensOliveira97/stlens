'use strict';

const vscode = require('vscode');
const path = require('path');
const fs = require('fs/promises');

const { SymbolIndex } = require('./symbolIndex');
const { scanFolder, SOURCE_FILE_PATTERN } = require('./workspaceScanner');
const { resolveChain, listMembers, baseTypeName, BUILT_IN_TYPE_NAMES } = require('./expressionResolver');
const { variablesVisibleAtLine, chainEndingAt, identifierEndFrom, enclosingCall, isInsideVariableSection } = require('./documentContext');
const { parseDocument } = require('./declarationParser');
const { classifyDocument, TOKEN_TYPES, TOKEN_MODIFIERS } = require('./semanticColoring');
const { describeDeclaration, describeVariable, describeMember, memberDetail, variableLine } = require('./documentationText');

const LANGUAGE_ID = 'stlens-structured-text';
const KEYWORDS = [
  'IF', 'THEN', 'ELSE', 'ELSIF', 'END_IF', 'CASE', 'OF', 'END_CASE', 'FOR', 'TO', 'BY', 'DO', 'END_FOR',
  'WHILE', 'END_WHILE', 'REPEAT', 'UNTIL', 'END_REPEAT', 'RETURN', 'EXIT', 'CONTINUE',
  'AND', 'OR', 'XOR', 'NOT', 'MOD', 'TRUE', 'FALSE',
];

const symbolIndex = new SymbolIndex();
let outputChannel;
let statusBarItem;
const parsedDocumentCache = new Map(); // document uri -> { version, declarations }

// ---------------------------------------------------------------------------------------------
// Indexing
// ---------------------------------------------------------------------------------------------

function log(message) {
  outputChannel.appendLine(message);
}

function configuredLibraryFolders() {
  const configured = vscode.workspace.getConfiguration('stlens').get('libraryPaths', []);
  const firstWorkspaceFolder = (vscode.workspace.workspaceFolders || [])[0];
  return configured.map((folder) => (path.isAbsolute(folder) || !firstWorkspaceFolder
    ? folder
    : path.join(firstWorkspaceFolder.uri.fsPath, folder)));
}

async function rebuildIndex() {
  symbolIndex.clear();
  const folders = [
    ...(vscode.workspace.workspaceFolders || []).map((folder) => ({ label: 'workspace', path: folder.uri.fsPath })),
    ...configuredLibraryFolders().map((folder) => ({ label: 'library path', path: folder })),
  ];
  for (const folder of folders) {
    const filesRead = await scanFolder(
      folder.path,
      (filePath, text) => symbolIndex.updateFile(filePath, text, false),
      log,
    );
    log(`Indexed ${filesRead} file(s) from ${folder.label}: ${folder.path}`);
  }
  // Documents that are open and edited override what is on disk.
  for (const document of vscode.workspace.textDocuments) {
    if (document.languageId === LANGUAGE_ID && document.uri.scheme === 'file') {
      symbolIndex.updateFile(document.uri.fsPath, document.getText(), false);
    }
  }
  symbolIndex.rebuildLookups();
  const counts = symbolIndex.countSummary();
  log(`Index ready: ${JSON.stringify(counts)}`);
  const blockCount = (counts.functionBlock || 0) + (counts.function || 0) + (counts.program || 0);
  statusBarItem.text = `$(symbol-structure) ST: ${blockCount} blocks`;
  statusBarItem.tooltip = `STLens index\n${JSON.stringify(counts, null, 1)}\nClick to re-index.`;
  statusBarItem.show();
  semanticTokensChanged.fire();
}

/** Variables visible at a line. The parse of a document is cached until the document changes. */
function scopeAt(document, lineNumber) {
  const key = document.uri.toString();
  let cached = parsedDocumentCache.get(key);
  if (!cached || cached.version !== document.version) {
    cached = { version: document.version, declarations: parseDocument(document.getText()).declarations };
    parsedDocumentCache.set(key, cached);
  }
  return variablesVisibleAtLine(cached.declarations, lineNumber);
}

// ---------------------------------------------------------------------------------------------
// Editor features
// ---------------------------------------------------------------------------------------------

function locationOf(resolved, document, lineNumber) {
  if (resolved.kind === 'declaration') {
    const { declaration } = resolved;
    return new vscode.Location(vscode.Uri.file(declaration.filePath), new vscode.Position(declaration.startLine, 0));
  }
  if (resolved.kind === 'member') {
    const owner = resolved.ownerDeclaration;
    return new vscode.Location(vscode.Uri.file(owner.filePath), new vscode.Position(resolved.member.line || owner.startLine, 0));
  }
  if (resolved.kind === 'variable') {
    if (resolved.origin === 'global') {
      const global = symbolIndex.findGlobalVariable(resolved.variable.name);
      if (global) return new vscode.Location(vscode.Uri.file(global.filePath), new vscode.Position(resolved.variable.line, 0));
    }
    return new vscode.Location(document.uri, new vscode.Position(resolved.variable.line, 0));
  }
  return null;
}

function resolveAtPosition(document, position) {
  const lineText = document.lineAt(position.line).text;
  const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_]\w*/);
  if (!wordRange) return null;
  const chain = chainEndingAt(lineText, identifierEndFrom(lineText, wordRange.end.character));
  if (!chain) return null;
  const { variables } = scopeAt(document, position.line);
  const resolved = resolveChain(chain.chainText, variables, symbolIndex);
  return resolved ? { resolved, wordRange } : null;
}

const hoverProvider = {
  provideHover(document, position) {
    const found = resolveAtPosition(document, position);
    if (!found) return null;
    const { resolved, wordRange } = found;
    let markdown;
    if (resolved.kind === 'declaration') markdown = describeDeclaration(resolved.declaration);
    else if (resolved.kind === 'member') markdown = describeMember(resolved.member);
    else markdown = describeVariable(resolved.variable, resolved.origin === 'global' ? 'global variable' : 'variable');
    // For a variable of a block type, also show the block's signature.
    if (resolved.kind !== 'declaration' && resolved.typeDeclaration && ['functionBlock', 'structure', 'enumeration'].includes(resolved.typeDeclaration.kind)) {
      markdown += `\n\n---\n\n${describeDeclaration(resolved.typeDeclaration)}`;
    }
    return new vscode.Hover(new vscode.MarkdownString(markdown), wordRange);
  },
};

const definitionProvider = {
  provideDefinition(document, position) {
    const found = resolveAtPosition(document, position);
    if (!found) return null;
    return locationOf(found.resolved, document, position.line);
  },
};

function completionKindForRole(role) {
  switch (role) {
    case 'method': return vscode.CompletionItemKind.Method;
    case 'enumerationValue': return vscode.CompletionItemKind.EnumMember;
    case 'field': return vscode.CompletionItemKind.Field;
    default: return vscode.CompletionItemKind.Property;
  }
}

function memberCompletionItem(member) {
  const item = new vscode.CompletionItem(member.name, completionKindForRole(member.role));
  item.detail = memberDetail(member);
  item.documentation = new vscode.MarkdownString(member.documentation || '');
  return item;
}

function completionItemsForCall(callee, scopeVariables) {
  const resolved = resolveChain(callee, scopeVariables, symbolIndex);
  if (!resolved) return [];
  const blockDeclaration = resolved.kind === 'declaration' ? resolved.declaration : resolved.typeDeclaration;
  if (!blockDeclaration || !['functionBlock', 'function', 'program'].includes(blockDeclaration.kind)) return [];
  const items = [];
  const addParameters = (variables, operator, label) => {
    for (const variable of variables) {
      const item = new vscode.CompletionItem(variable.name, vscode.CompletionItemKind.Variable);
      item.insertText = `${variable.name} ${operator} `;
      item.detail = `${variable.typeText}  (${label})`;
      item.documentation = new vscode.MarkdownString(variable.documentation || '');
      item.sortText = `0_${variable.name}`;
      items.push(item);
    }
  };
  addParameters(blockDeclaration.sections.inputs, ':=', 'input');
  addParameters(blockDeclaration.sections.inputOutputs, ':=', 'in/out');
  addParameters(blockDeclaration.sections.outputs, '=>', 'output');
  return items;
}

function typeCompletionItems() {
  const items = [];
  for (const typeName of BUILT_IN_TYPE_NAMES) items.push(new vscode.CompletionItem(typeName, vscode.CompletionItemKind.Keyword));
  for (const declaration of symbolIndex.allDeclarations()) {
    if (!['functionBlock', 'enumeration', 'structure', 'interface'].includes(declaration.kind)) continue;
    const item = new vscode.CompletionItem(declaration.name, declaration.kind === 'enumeration' ? vscode.CompletionItemKind.Enum : vscode.CompletionItemKind.Class);
    item.documentation = new vscode.MarkdownString(declaration.documentation || '');
    items.push(item);
  }
  return items;
}

const completionProvider = {
  provideCompletionItems(document, position) {
    const lineText = document.lineAt(position.line).text;
    const textBeforeCursor = lineText.slice(0, position.character);
    const { variables } = scopeAt(document, position.line);

    // 1. After a dot: members of whatever is to the left.
    const dotMatch = textBeforeCursor.match(/\.([A-Za-z_]\w*)?$/);
    if (dotMatch) {
      const chain = chainEndingAt(textBeforeCursor, textBeforeCursor.length - dotMatch[0].length);
      const resolved = chain && resolveChain(chain.chainText, variables, symbolIndex);
      const ownerDeclaration = resolved && resolved.typeDeclaration;
      return ownerDeclaration ? listMembers(ownerDeclaration, symbolIndex).map(memberCompletionItem) : [];
    }

    // 2. After ":" in a variable section: types only.
    const lines = document.getText().split(/\r?\n/);
    if (/:\s*[\w.]*$/.test(textBeforeCursor) && !/:=/.test(textBeforeCursor) && isInsideVariableSection(lines, position.line)) {
      return typeCompletionItems();
    }

    // 3. Inside a call: parameter names, plus everything else below.
    const items = [];
    const call = enclosingCall(lineText, position.character);
    if (call) items.push(...completionItemsForCall(call.calleeChain, variables));

    // 4. Everything visible: variables in scope, global variables, blocks, types, keywords.
    for (const variable of variables) {
      const item = new vscode.CompletionItem(variable.name, vscode.CompletionItemKind.Variable);
      item.detail = variable.typeText;
      item.documentation = new vscode.MarkdownString(variable.documentation || '');
      items.push(item);
    }
    for (const global of symbolIndex.allGlobalVariables()) {
      const item = new vscode.CompletionItem(global.variable.name, vscode.CompletionItemKind.Variable);
      item.detail = `${global.variable.typeText}  (global, ${global.listName})`;
      item.documentation = new vscode.MarkdownString(global.variable.documentation || '');
      item.sortText = `5_${global.variable.name}`;
      items.push(item);
    }
    for (const declaration of symbolIndex.allDeclarations()) {
      const kind = declaration.kind === 'function' ? vscode.CompletionItemKind.Function
        : declaration.kind === 'enumeration' ? vscode.CompletionItemKind.Enum : vscode.CompletionItemKind.Class;
      const item = new vscode.CompletionItem(declaration.name, kind);
      item.detail = declaration.kind + (declaration.returnType ? ` : ${declaration.returnType}` : '');
      item.documentation = new vscode.MarkdownString(declaration.documentation || '');
      item.sortText = `6_${declaration.name}`;
      items.push(item);
    }
    for (const keyword of KEYWORDS) {
      const item = new vscode.CompletionItem(keyword, vscode.CompletionItemKind.Keyword);
      item.sortText = `9_${keyword}`;
      items.push(item);
    }
    return items;
  },
};

const signatureHelpProvider = {
  provideSignatureHelp(document, position) {
    const lineText = document.lineAt(position.line).text;
    const call = enclosingCall(lineText, position.character);
    if (!call) return null;
    const { variables } = scopeAt(document, position.line);
    const resolved = resolveChain(call.calleeChain, variables, symbolIndex);
    if (!resolved) return null;
    const blockDeclaration = resolved.kind === 'declaration' ? resolved.declaration : resolved.typeDeclaration;
    if (!blockDeclaration || !['functionBlock', 'function', 'program'].includes(blockDeclaration.kind)) return null;
    const parameters = [...blockDeclaration.sections.inputs, ...blockDeclaration.sections.inputOutputs];
    const parameterLabels = parameters.map((parameter) => `${parameter.name} : ${parameter.typeText}`);
    const label = `${blockDeclaration.name}(${parameterLabels.join(', ')})`;
    const signature = new vscode.SignatureInformation(label, new vscode.MarkdownString(blockDeclaration.documentation || ''));
    signature.parameters = parameters.map((parameter, order) => new vscode.ParameterInformation(
      parameterLabels[order],
      new vscode.MarkdownString(parameter.documentation || ''),
    ));
    const help = new vscode.SignatureHelp();
    help.signatures = [signature];
    help.activeSignature = 0;
    help.activeParameter = Math.min(call.commaCount, Math.max(parameters.length - 1, 0));
    return help;
  },
};

// Colours: every name gets a class (block, function, parameter, variable, enumeration value...)
// and the colour theme decides the colour. Recomputed whenever the index changes.
const semanticTokensChanged = new vscode.EventEmitter();
const semanticTokensLegend = new vscode.SemanticTokensLegend(TOKEN_TYPES, TOKEN_MODIFIERS);
const semanticTokensProvider = {
  onDidChangeSemanticTokens: semanticTokensChanged.event,
  provideDocumentSemanticTokens(document) {
    const lines = document.getText().split(/\r?\n/);
    const tokens = classifyDocument(lines, (lineNumber) => scopeAt(document, lineNumber).variables, symbolIndex);
    const builder = new vscode.SemanticTokensBuilder(semanticTokensLegend);
    for (const token of tokens) {
      const modifierBits = token.modifiers.reduce((bits, name) => bits | (1 << TOKEN_MODIFIERS.indexOf(name)), 0);
      builder.push(token.line, token.column, token.length, TOKEN_TYPES.indexOf(token.tokenType), modifierBits);
    }
    return builder.build();
  },
};

// ---------------------------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------------------------

function activate(context) {
  outputChannel = vscode.window.createOutputChannel('STLens for CODESYS');
  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  statusBarItem.command = 'stlens.reindex';
  context.subscriptions.push(outputChannel, statusBarItem);

  const selector = [{ language: LANGUAGE_ID }];
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(selector, hoverProvider),
    vscode.languages.registerDefinitionProvider(selector, definitionProvider),
    vscode.languages.registerCompletionItemProvider(selector, completionProvider, '.'),
    vscode.languages.registerSignatureHelpProvider(selector, signatureHelpProvider, '(', ','),
    vscode.languages.registerDocumentSemanticTokensProvider(selector, semanticTokensProvider, semanticTokensLegend),
    vscode.commands.registerCommand('stlens.reindex', () => rebuildIndex()),
    vscode.commands.registerCommand('stlens.showIndexSummary', () => {
      outputChannel.show(true);
      log(`Current index: ${JSON.stringify(symbolIndex.countSummary())}`);
    }),
  );

  // Keep the index in step with unsaved edits (waits 300 ms after the last keystroke).
  let pendingTimer;
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
    const { document } = event;
    if (document.languageId !== LANGUAGE_ID || document.uri.scheme !== 'file') return;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      symbolIndex.updateFile(document.uri.fsPath, document.getText());
      semanticTokensChanged.fire();
    }, 300);
  }));

  // Keep the index in step with files that change on disk (for example after a CODESYS export or git pull).
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.{st,iecst}');
  const reloadFromDisk = async (uri) => {
    try {
      symbolIndex.updateFile(uri.fsPath, await fs.readFile(uri.fsPath, 'utf8'));
    } catch (error) {
      log(`Cannot read ${uri.fsPath}: ${error.message}`);
    }
  };
  watcher.onDidCreate(reloadFromDisk);
  watcher.onDidChange(reloadFromDisk);
  watcher.onDidDelete((uri) => symbolIndex.removeFile(uri.fsPath));
  context.subscriptions.push(watcher);

  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('stlens')) rebuildIndex();
  }));

  rebuildIndex().catch((error) => log(`Indexing failed: ${error.stack || error}`));
}

function deactivate() {}

module.exports.activate = activate;
module.exports.deactivate = deactivate;
module.exports._testing = { symbolIndex, SOURCE_FILE_PATTERN, baseTypeName };
