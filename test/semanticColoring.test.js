'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SymbolIndex } = require('../src/symbolIndex');
const { parseDocument } = require('../src/declarationParser');
const { variablesVisibleAtLine } = require('../src/documentContext');
const { classifyDocument, maskCommentsAndStrings } = require('../src/semanticColoring');

const index = new SymbolIndex();
const libraryFolder = path.join(__dirname, 'fixtures', 'library');
for (const fileName of fs.readdirSync(libraryFolder)) {
  index.updateFile(path.join(libraryFolder, fileName), fs.readFileSync(path.join(libraryFolder, fileName), 'utf8'), false);
}
index.rebuildLookups();

function classify(text) {
  const { declarations } = parseDocument(text);
  const lines = text.split(/\r?\n/);
  const tokens = classifyDocument(lines, (lineNumber) => variablesVisibleAtLine(declarations, lineNumber).variables, index);
  return tokens.map((token) => `${lines[token.line].substr(token.column, token.length)}:${token.tokenType}${token.modifiers.length ? '+' + token.modifiers.join('+') : ''}`);
}

test('names in comments and strings are not coloured', () => {
  const result = classify("FUNCTION_BLOCK Demo\nVAR\n  counter : INT;\nEND_VAR\n// counter CHANNEL_MODE\n(* counter\n counter *)\ntext := 'counter';\nEND_FUNCTION_BLOCK");
  assert.deepStrictEqual(result.filter((entry) => entry.startsWith('counter')), ['counter:variable']);
});

test('inputs and outputs of the current block are parameters, locals are variables', () => {
  const result = classify('FUNCTION_BLOCK Demo\nVAR_INPUT\n  xStart : BOOL;\nEND_VAR\nVAR_OUTPUT\n  xDone : BOOL;\nEND_VAR\nVAR\n  step : INT;\nEND_VAR\nxDone := xStart;\nEND_FUNCTION_BLOCK');
  assert.ok(result.includes('xStart:parameter') && result.includes('xDone:parameter') && result.includes('step:variable'));
});

test('library names: enumeration, enumeration value, function block, function', () => {
  const result = classify('PROGRAM P\nVAR\n  channel : AnalogChannel;\n  rate : UINT;\nEND_VAR\nrate := BAUDRATE_TO_UINT(1);\nchannel.eMode := CHANNEL_MODE.UNCHANGED;\nEND_PROGRAM');
  for (const expected of ['AnalogChannel:class', 'BAUDRATE_TO_UINT:function', 'CHANNEL_MODE:enum', 'UNCHANGED:enumMember', 'eMode:property', 'channel:variable']) {
    assert.ok(result.includes(expected), `missing ${expected} in ${result.join(' ')}`);
  }
});

test('hex and time literals are not read as names', () => {
  const result = classify('PROGRAM P\nVAR\n  FF : INT;\n  s : INT;\nEND_VAR\nFF := 16#FF;\ns := 5;\nEND_PROGRAM');
  assert.strictEqual(result.filter((entry) => entry.startsWith('FF')).length, 2); // the declaration and the assignment, not the literal
});

test('masking keeps columns and handles multi-line block comments', () => {
  const masked = maskCommentsAndStrings(['a (* b', 'c *) d', "e 'f' g // h"]);
  assert.deepStrictEqual(masked, ['a     ', '     d', 'e     g     ']);
});
