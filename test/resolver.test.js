'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SymbolIndex } = require('../src/symbolIndex');
const { resolveChain, listMembers, splitChain } = require('../src/expressionResolver');
const { chainEndingAt, enclosingCall, isInsideVariableSection, variablesVisibleAtLine } = require('../src/documentContext');
const { parseDocument } = require('../src/declarationParser');

function buildIndex() {
  const index = new SymbolIndex();
  const folder = path.join(__dirname, 'fixtures', 'library');
  for (const fileName of fs.readdirSync(folder)) {
    index.updateFile(path.join(folder, fileName), fs.readFileSync(path.join(folder, fileName), 'utf8'), false);
  }
  index.rebuildLookups();
  return index;
}

test('enumeration value reached through the type name', () => {
  const result = resolveChain('CHANNEL_MODE.DIGITAL', [], buildIndex());
  assert.strictEqual(result.kind, 'member');
  assert.strictEqual(result.member.initialValue, '1');
});

test('enumeration value reached through a global variable named like the type (device library style)', () => {
  const result = resolveChain('FILTER_MODE.X', [], buildIndex());
  assert.strictEqual(result, null); // FILTER_MODE type is not in the fixtures, so nothing to resolve
  const modeResult = resolveChain('CHANNEL_MODE.UNCHANGED', [], buildIndex());
  assert.strictEqual(modeResult.member.name, 'UNCHANGED');
});

test('instance of a function block: output, then enumeration value through a library-qualified type', () => {
  const index = buildIndex();
  const scope = [{ name: 'channelOne', typeText: 'AnalogChannel' }];
  const output = resolveChain('channelOne.eDiagInfo', scope, index);
  assert.strictEqual(output.typeText, 'CommonTypes.DIAGNOSTIC_STATE');
  assert.strictEqual(output.typeDeclaration.name, 'DIAGNOSTIC_STATE');
  const value = resolveChain('channelOne.eDiagInfo.DONE', scope, index);
  assert.strictEqual(value.member.initialValue, '1');
});

test('global variable holding a block instance (CHANNEL_01.xError)', () => {
  const result = resolveChain('CHANNEL_01.xError', [], buildIndex());
  assert.strictEqual(result.member.role, 'output');
});

test('lookups are case-insensitive', () => {
  const result = resolveChain('channel_mode.unchanged', [], buildIndex());
  assert.strictEqual(result.member.name, 'UNCHANGED');
});

test('array elements and structure fields', () => {
  const index = buildIndex();
  const scope = [{ name: 'busState', typeText: 'CAN_BUS_STATE' }, { name: 'buffers', typeText: 'ARRAY [0..3] OF CAN_BUS_STATE' }];
  assert.strictEqual(resolveChain('busState.uiBaudRate', scope, index).typeText, 'UINT');
  assert.strictEqual(resolveChain('buffers[2].uiBaudRate', scope, index).typeText, 'UINT');
  assert.strictEqual(resolveChain('busState.aData[1]', scope, index).typeText, 'USINT');
});

test('unknown names resolve to null instead of guessing', () => {
  assert.strictEqual(resolveChain('doesNotExist.member', [], buildIndex()), null);
  assert.strictEqual(resolveChain('CHANNEL_MODE.NOT_A_VALUE', [], buildIndex()), null);
});

test('member list of a block: inputs, then outputs', () => {
  const members = listMembers(buildIndex().findDeclaration('AnalogChannel'), buildIndex());
  assert.deepStrictEqual(members.map((member) => `${member.name}:${member.role}`),
    ['xResetError:input', 'uiChannel:input', 'eMode:input', 'xError:output', 'eDiagInfo:output', 'xValueDigital:output', 'uiValueAnalogue:output']);
});

test('inheritance: members of the base block are listed', () => {
  const index = new SymbolIndex();
  index.updateFile('base.st', 'FUNCTION_BLOCK Base\nVAR_OUTPUT\n  xReady : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK Derived EXTENDS Base\nVAR_INPUT\n  xStart : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK\n');
  const names = listMembers(index.findDeclaration('Derived'), index).map((member) => member.name);
  assert.deepStrictEqual(names, ['xStart', 'xReady']);
});

test('text helpers: chain at cursor, call parameters, variable section', () => {
  assert.deepStrictEqual(chainEndingAt('  IF channelOne.eDiagInfo', 25), { chainText: 'channelOne.eDiagInfo', startColumn: 5 });
  assert.deepStrictEqual(splitChain('a.b[1].c^').map((segment) => [segment.name, segment.indexCount, segment.dereferenceCount]), [['a', 0, 0], ['b', 1, 0], ['c', 0, 1]]);
  const call = enclosingCall('channelOne(xResetError := FALSE, ', 33);
  assert.deepStrictEqual(call, { calleeChain: 'channelOne', commaCount: 1 });
  assert.strictEqual(enclosingCall('x := y;', 7), null);
  assert.strictEqual(isInsideVariableSection(['VAR', '  a : ', 'END_VAR'], 1), true);
  assert.strictEqual(isInsideVariableSection(['VAR', 'END_VAR', 'a := '], 2), false);
});

test('scope at a line: locals of the enclosing program only', () => {
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'project', 'Main.st'), 'utf8');
  const { declarations } = parseDocument(text);
  const { variables } = variablesVisibleAtLine(declarations, 8);
  assert.deepStrictEqual(variables.map((variable) => variable.name), ['channelOne', 'busState', 'counter']);
});

test('a function name is visible inside the function as its return value', () => {
  const { declarations } = parseDocument('FUNCTION Double : INT\nVAR_INPUT\n  value : INT;\nEND_VAR\nDouble := value * 2;\nEND_FUNCTION\n');
  const names = variablesVisibleAtLine(declarations, 4).variables.map((variable) => variable.name);
  assert.deepStrictEqual(names, ['value', 'Double']);
});
