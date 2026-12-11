'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseDocument } = require('../src/declarationParser');

const readFixture = (relativePath) => fs.readFileSync(path.join(__dirname, 'fixtures', relativePath), 'utf8');

test('function block: sections, types, initial values and comments', () => {
  const [block] = parseDocument(readFixture('library/ANALOG_CHANNEL.st')).declarations;
  assert.strictEqual(block.kind, 'functionBlock');
  assert.strictEqual(block.name, 'AnalogChannel');
  assert.match(block.documentation, /Configures one input channel/);
  assert.deepStrictEqual(block.sections.inputs.map((variable) => variable.name), ['xResetError', 'uiChannel', 'eMode']);
  assert.strictEqual(block.sections.inputs[2].initialValue, 'CHANNEL_MODE.UNCHANGED');
  assert.strictEqual(block.sections.outputs[1].typeText, 'CommonTypes.DIAGNOSTIC_STATE');
  assert.strictEqual(block.sections.outputs[3].documentation, 'Measured value.\n[mV] for voltage measurement modes');
});

test('function: return type from the header', () => {
  const [functionDeclaration] = parseDocument(readFixture('library/BAUDRATE_TO_UINT.st')).declarations;
  assert.strictEqual(functionDeclaration.kind, 'function');
  assert.strictEqual(functionDeclaration.returnType, 'UINT');
  assert.strictEqual(functionDeclaration.sections.inputs[0].name, 'baudrate');
});

test('enumeration: values, numbers (including 16#) and per-value comments', () => {
  const [enumeration] = parseDocument(readFixture('library/CHANNEL_MODE.st')).declarations;
  assert.strictEqual(enumeration.kind, 'enumeration');
  assert.deepStrictEqual(enumeration.members.map((member) => member.name), ['UNCHANGED', 'DIGITAL', 'VOLTAGE_10V', 'MONITOR']);
  assert.strictEqual(enumeration.members[3].initialValue, '16#7FFF');
  assert.match(enumeration.members[1].documentation, /Digital input/);
});

test('structure: fields and array types', () => {
  const [structure] = parseDocument(readFixture('library/CAN_BUS_STATE.st')).declarations;
  assert.strictEqual(structure.kind, 'structure');
  assert.strictEqual(structure.members[1].typeText, 'ARRAY [0..7] OF USINT');
});

test('global list is named from the exporter comment', () => {
  const [globalList] = parseDocument(readFixture('library/IO_CHANNELS.st')).declarations;
  assert.strictEqual(globalList.kind, 'globalVariableList');
  assert.strictEqual(globalList.name, 'IO_CHANNELS');
  assert.strictEqual(globalList.sections.globals[0].typeText, 'AnalogChannel');
});

test('older exports: global list whose members all have the list name as type becomes an enumeration', () => {
  const text = '// members of COLOUR\nVAR_GLOBAL\n    OFF : COLOUR := 0;\n    RED : COLOUR;\nEND_VAR\n';
  const [declaration] = parseDocument(text).declarations;
  assert.strictEqual(declaration.kind, 'enumeration');
  assert.strictEqual(declaration.members.length, 2);
});

test('project file: program with local variables and an implementation body', () => {
  const [program] = parseDocument(readFixture('project/Main.st')).declarations;
  assert.strictEqual(program.kind, 'program');
  assert.deepStrictEqual(program.sections.locals.map((variable) => variable.name), ['channelOne', 'busState', 'counter']);
  assert.ok(program.endLine >= 10);
});

test('several names on one line, STRING(n), pointers and block comments', () => {
  const text = 'FUNCTION_BLOCK Demo\nVAR_INPUT\n  first, second : STRING(15) := \'a:=b\'; (* ignored *)\n  pointerToData : POINTER TO USINT;\nEND_VAR\nEND_FUNCTION_BLOCK\n';
  const [block] = parseDocument(text).declarations;
  assert.deepStrictEqual(block.sections.inputs.map((variable) => variable.name), ['first', 'second', 'pointerToData']);
  assert.strictEqual(block.sections.inputs[0].typeText, 'STRING(15)');
  assert.strictEqual(block.sections.inputs[0].initialValue, "'a:=b'");
});

test('methods inside a function block are attached to it', () => {
  const text = 'FUNCTION_BLOCK Motor\nVAR_INPUT\n  xEnable : BOOL;\nEND_VAR\nMETHOD PUBLIC Start : BOOL\nVAR_INPUT\n  speed : REAL;\nEND_VAR\nStart := TRUE;\nEND_METHOD\nEND_FUNCTION_BLOCK\n';
  const [block] = parseDocument(text).declarations;
  assert.strictEqual(block.methods.length, 1);
  assert.strictEqual(block.methods[0].name, 'Start');
  assert.strictEqual(block.methods[0].returnType, 'BOOL');
  assert.strictEqual(block.methods[0].sections.inputs[0].name, 'speed');
});
