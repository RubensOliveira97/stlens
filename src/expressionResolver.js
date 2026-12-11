'use strict';

// Works out what a dotted expression such as  inputChannel.eDiagInfo  or  CHANNEL_MODE.DIGITAL
// refers to, so the editor can show hover text and member lists.

const BUILT_IN_TYPE_NAMES = [
  'BOOL', 'BYTE', 'WORD', 'DWORD', 'LWORD', 'SINT', 'USINT', 'INT', 'UINT', 'DINT', 'UDINT', 'LINT', 'ULINT',
  'REAL', 'LREAL', 'TIME', 'LTIME', 'DATE', 'DT', 'DATE_AND_TIME', 'TOD', 'TIME_OF_DAY', 'STRING', 'WSTRING', 'ANY',
];

/**
 * Splits "a.b[2].c^" into [{name:'a', indexCount:0, dereferenceCount:0}, {name:'b', indexCount:1, ...}, ...].
 * Returns null when the text is not a plain member chain.
 */
function splitChain(chainText) {
  const segments = [];
  let remaining = chainText.trim();
  while (remaining.length > 0) {
    const match = remaining.match(/^([A-Za-z_]\w*)((?:\s*\[[^\]]*\]|\^)*)\s*(?:\.\s*|$)/);
    if (!match) return null;
    const suffix = match[2];
    segments.push({
      name: match[1],
      indexCount: (suffix.match(/\[/g) || []).length,
      dereferenceCount: (suffix.match(/\^/g) || []).length,
    });
    remaining = remaining.slice(match[0].length);
  }
  return segments;
}

/** "ARRAY [0..7] OF USINT" with one index applied becomes "USINT". "POINTER TO X" dereferenced becomes "X". */
function applyIndexAndDereference(typeText, indexCount, dereferenceCount) {
  let result = typeText.trim();
  for (let step = 0; step < indexCount; step += 1) {
    const arrayMatch = result.match(/^ARRAY\s*\[[^\]]*\]\s*OF\s+(.+)$/i);
    if (!arrayMatch) return null;
    result = arrayMatch[1].trim();
  }
  for (let step = 0; step < dereferenceCount; step += 1) {
    const pointerMatch = result.match(/^(?:POINTER\s+TO|REFERENCE\s+TO|REF_TO)\s+(.+)$/i);
    if (!pointerMatch) return null;
    result = pointerMatch[1].trim();
  }
  return result;
}

/** Removes "(255)" from STRING(255) and similar so type names can be looked up. */
function baseTypeName(typeText) {
  return typeText.trim().replace(/\(.*\)\s*$/, '').trim();
}

/**
 * Lists everything reachable with a dot after a value of the given declaration:
 * block inputs and outputs, structure fields, enumeration values, methods, and inherited members.
 */
function listMembers(declaration, symbolIndex, visitedNames = new Set()) {
  if (!declaration || visitedNames.has(declaration.name.toLowerCase())) return [];
  visitedNames.add(declaration.name.toLowerCase());
  const members = [];
  const add = (variables, role) => {
    for (const variable of variables) members.push({ ...variable, role, ownerName: declaration.name });
  };
  if (declaration.kind === 'functionBlock' || declaration.kind === 'program' || declaration.kind === 'interface') {
    add(declaration.sections.inputs, 'input');
    add(declaration.sections.outputs, 'output');
    add(declaration.sections.inputOutputs, 'inOut');
    for (const method of declaration.methods) {
      members.push({ name: method.name, typeText: method.returnType, documentation: method.documentation, role: 'method', ownerName: declaration.name, line: method.startLine, method });
    }
  } else if (declaration.kind === 'structure') {
    add(declaration.members, 'field');
  } else if (declaration.kind === 'enumeration') {
    add(declaration.members, 'enumerationValue');
  }
  if (declaration.extendsName) {
    const baseDeclaration = symbolIndex.findDeclaration(declaration.extendsName);
    for (const inherited of listMembers(baseDeclaration, symbolIndex, visitedNames)) {
      if (!members.some((member) => member.name.toLowerCase() === inherited.name.toLowerCase())) members.push(inherited);
    }
  }
  return members;
}

/** Finds a variable by name among the scope's variables, then the global lists. */
function findVariable(name, scopeVariables, symbolIndex) {
  const lowerName = name.toLowerCase();
  const scoped = scopeVariables.find((variable) => variable.name.toLowerCase() === lowerName);
  if (scoped) return { variable: scoped, origin: 'scope' };
  const global = symbolIndex.findGlobalVariable(name);
  if (global) return { variable: global.variable, origin: 'global', listName: global.listName, filePath: global.filePath };
  return null;
}

/**
 * Resolves a chain such as "input.eDiagInfo" and returns what the last segment is:
 *   { kind: 'variable', variable }                     a variable in scope or global
 *   { kind: 'member', member, ownerDeclaration }       a member reached through a dot
 *   { kind: 'declaration', declaration }               a block, enumeration or structure name
 * plus typeText and typeDeclaration, describing the value's type (when known).
 * Returns null when nothing matches.
 */
function resolveChain(chainText, scopeVariables, symbolIndex) {
  const segments = splitChain(chainText);
  if (!segments || segments.length === 0) return null;

  let current = null;
  const first = segments[0];
  const variableMatch = findVariable(first.name, scopeVariables, symbolIndex);
  if (variableMatch) {
    const typeText = applyIndexAndDereference(variableMatch.variable.typeText, first.indexCount, first.dereferenceCount);
    current = { kind: 'variable', variable: variableMatch.variable, origin: variableMatch.origin, typeText };
  } else {
    const declaration = symbolIndex.findDeclaration(first.name);
    if (!declaration) return null;
    current = { kind: 'declaration', declaration, typeText: declaration.name, typeDeclaration: declaration };
  }
  current.typeDeclaration = current.typeDeclaration || (current.typeText ? symbolIndex.findDeclaration(baseTypeName(current.typeText)) : null);

  for (let position = 1; position < segments.length; position += 1) {
    const segment = segments[position];
    const ownerDeclaration = current.typeDeclaration;
    if (!ownerDeclaration) return null;
    const member = listMembers(ownerDeclaration, symbolIndex).find((candidate) => candidate.name.toLowerCase() === segment.name.toLowerCase());
    if (!member) return null;
    const typeText = member.role === 'method'
      ? member.typeText
      : applyIndexAndDereference(member.typeText, segment.indexCount, segment.dereferenceCount);
    current = {
      kind: 'member',
      member,
      ownerDeclaration,
      typeText,
      typeDeclaration: typeText ? symbolIndex.findDeclaration(baseTypeName(typeText)) : null,
    };
  }
  return current;
}

module.exports = { splitChain, resolveChain, listMembers, findVariable, baseTypeName, BUILT_IN_TYPE_NAMES };
