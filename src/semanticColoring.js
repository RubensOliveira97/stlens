'use strict';

// Decides the colour class of every name in a document ("this is a function block", "this is an
// input parameter", "this is an enumeration value"). The editor turns the class into a colour
// using the active colour theme. Pure logic: no editor API in this file, so it is easy to test.

const { resolveChain } = require('./expressionResolver');
const { chainEndingAt } = require('./documentContext');

const TOKEN_TYPES = ['class', 'function', 'method', 'variable', 'parameter', 'property', 'enumMember', 'enum', 'struct', 'interface', 'namespace'];
const TOKEN_MODIFIERS = ['declaration', 'static'];

const TOKEN_TYPE_OF_DECLARATION_KIND = {
  functionBlock: 'class',
  function: 'function',
  program: 'function',
  method: 'method',
  interface: 'interface',
  enumeration: 'enum',
  structure: 'struct',
  globalVariableList: 'namespace',
};

/**
 * Replaces comments and string contents by spaces (keeping every column in place) so that names
 * inside them are not coloured. Block comments may span several lines.
 */
function maskCommentsAndStrings(lines) {
  let insideBlockComment = false;
  return lines.map((lineText) => {
    const characters = lineText.split('');
    let insideString = false;
    for (let column = 0; column < characters.length; column += 1) {
      const character = characters[column];
      const next = characters[column + 1];
      if (insideBlockComment) {
        if (character === '*' && next === ')') {
          characters[column] = ' ';
          characters[column + 1] = ' ';
          column += 1;
          insideBlockComment = false;
        } else {
          characters[column] = ' ';
        }
      } else if (insideString) {
        if (character === '$') { // escape sequence such as $' or $N
          characters[column] = ' ';
          if (column + 1 < characters.length) characters[column + 1] = ' ';
          column += 1;
        } else {
          if (character === "'") insideString = false;
          characters[column] = ' ';
        }
      } else if (character === '/' && next === '/') {
        for (let rest = column; rest < characters.length; rest += 1) characters[rest] = ' ';
        break;
      } else if (character === '(' && next === '*') {
        characters[column] = ' ';
        characters[column + 1] = ' ';
        column += 1;
        insideBlockComment = true;
      } else if (character === "'") {
        insideString = true;
        characters[column] = ' ';
      }
    }
    return characters.join('');
  });
}

function tokenTypeOfResolved(resolved) {
  if (resolved.kind === 'declaration') {
    return { tokenType: TOKEN_TYPE_OF_DECLARATION_KIND[resolved.declaration.kind] || 'class', modifiers: [] };
  }
  if (resolved.kind === 'member') {
    const { member } = resolved;
    if (member.role === 'method') return { tokenType: 'method', modifiers: [] };
    if (member.role === 'enumerationValue') return { tokenType: 'enumMember', modifiers: [] };
    return { tokenType: 'property', modifiers: [] };
  }
  // A variable: parameters of the current block are coloured differently from its local variables.
  // Some device libraries declare global variables named like their enumeration (FILTER_MODE : FILTER_MODE);
  // for colouring they count as the enumeration itself.
  if (resolved.origin === 'global' && resolved.typeDeclaration && resolved.typeDeclaration.kind === 'enumeration'
    && resolved.typeDeclaration.name.toLowerCase() === resolved.variable.name.toLowerCase()) {
    return { tokenType: 'enum', modifiers: [] };
  }
  if (resolved.origin === 'global') return { tokenType: 'variable', modifiers: ['static'] };
  const { section } = resolved.variable;
  if (section === 'input' || section === 'output' || section === 'inputOutput') return { tokenType: 'parameter', modifiers: [] };
  return { tokenType: 'variable', modifiers: [] };
}

/**
 * Returns [{ line, column, length, tokenType, modifiers }] in document order.
 * scopeVariablesAt(lineNumber) must return the variables visible at that line.
 */
function classifyDocument(lines, scopeVariablesAt, symbolIndex) {
  const maskedLines = maskCommentsAndStrings(lines);
  const tokens = [];
  maskedLines.forEach((maskedText, lineNumber) => {
    if (!/[A-Za-z_]/.test(maskedText)) return;
    let scopeVariables = null; // looked up only for lines that need it
    for (const match of maskedText.matchAll(/[A-Za-z_]\w*/g)) {
      const column = match.index;
      if (column > 0 && /[\w#]/.test(maskedText[column - 1])) continue; // part of a number such as 16#FF or T#5s
      if (scopeVariables === null) scopeVariables = scopeVariablesAt(lineNumber);
      const chain = chainEndingAt(maskedText, column + match[0].length);
      if (!chain) continue;
      const resolved = resolveChain(chain.chainText, scopeVariables, symbolIndex);
      if (!resolved) continue;
      const { tokenType, modifiers } = tokenTypeOfResolved(resolved);
      tokens.push({ line: lineNumber, column, length: match[0].length, tokenType, modifiers });
    }
  });
  return tokens;
}

module.exports = { classifyDocument, maskCommentsAndStrings, TOKEN_TYPES, TOKEN_MODIFIERS };
