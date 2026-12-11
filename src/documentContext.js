'use strict';

// Helpers that look at the text around the cursor: which block the cursor is in,
// which variables are visible there, and what dotted expression the cursor touches.

/** Variables visible at a line: the enclosing method (if any), then the enclosing block. */
function variablesVisibleAtLine(parsedDeclarations, lineNumber) {
  const enclosing = parsedDeclarations
    .filter((declaration) => ['functionBlock', 'function', 'program', 'method'].includes(declaration.kind))
    .filter((declaration) => lineNumber >= declaration.startLine && lineNumber <= declaration.endLine)
    .sort((first, second) => (second.startLine - first.startLine)); // innermost first
  const variables = [];
  for (const declaration of enclosing) {
    const { inputs, outputs, inputOutputs, locals, externals } = declaration.sections;
    const withSection = (list, section) => list.map((variable) => ({ ...variable, section }));
    variables.push(
      ...withSection(inputs, 'input'),
      ...withSection(outputs, 'output'),
      ...withSection(inputOutputs, 'inputOutput'),
      ...withSection(locals, 'local'),
      ...withSection(externals, 'external'),
    );
    // A function's own name holds its return value.
    if (declaration.kind === 'function' && declaration.returnType) {
      variables.push({ name: declaration.name, typeText: declaration.returnType, documentation: 'Return value' });
    }
  }
  return { variables, enclosing };
}

/**
 * Finds the dotted chain that ends at the given column, for example "channel.eDiagInfo".
 * Returns { chainText, startColumn } or null.
 */
function chainEndingAt(lineText, endColumn) {
  let position = endColumn;
  let bracketDepth = 0;
  while (position > 0) {
    const character = lineText[position - 1];
    if (character === ']') {
      bracketDepth += 1;
    } else if (character === '[') {
      if (bracketDepth === 0) break;
      bracketDepth -= 1;
    } else if (bracketDepth === 0 && !/[\w.^]/.test(character)) {
      break;
    }
    position -= 1;
  }
  const chainText = lineText.slice(position, endColumn);
  if (!/^[A-Za-z_]/.test(chainText)) return null;
  return { chainText, startColumn: position };
}

/** Extends a position to the end of the identifier under it. */
function identifierEndFrom(lineText, column) {
  let position = column;
  while (position < lineText.length && /\w/.test(lineText[position])) position += 1;
  return position;
}

/** If the cursor is inside an unclosed "Name(" call on this line, returns the callee chain and parameter number. */
function enclosingCall(lineText, cursorColumn) {
  const before = lineText.slice(0, cursorColumn);
  let depth = 0;
  let insideString = false;
  let commaCount = 0;
  for (let position = before.length - 1; position >= 0; position -= 1) {
    const character = before[position];
    if (character === "'") insideString = !insideString;
    if (insideString) continue;
    if (character === ')') depth += 1;
    else if (character === '(') {
      if (depth === 0) {
        const callee = chainEndingAt(before, position);
        return callee ? { calleeChain: callee.chainText, commaCount } : null;
      }
      depth -= 1;
    } else if (character === ',' && depth === 0) {
      commaCount += 1;
    }
  }
  return null;
}

/** True when the cursor line sits between a VAR... and END_VAR line. */
function isInsideVariableSection(lines, lineNumber) {
  for (let position = lineNumber - 1; position >= 0; position -= 1) {
    if (/^\s*END_VAR\b/i.test(lines[position])) return false;
    if (/^\s*VAR(?:_\w+)?\b/i.test(lines[position])) return true;
  }
  return false;
}

module.exports = { chainEndingAt, identifierEndFrom, enclosingCall, isInsideVariableSection, variablesVisibleAtLine };
