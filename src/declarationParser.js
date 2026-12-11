'use strict';

// Reads Structured Text source text and extracts the declarations a developer needs while typing:
// function blocks, functions, programs, methods, enumerations, structures and global variable lists.
// The parser is deliberately tolerant: it only looks at declaration lines and ignores code bodies.

const SECTION_KEYWORDS = {
  VAR_INPUT: 'inputs',
  VAR_OUTPUT: 'outputs',
  VAR_IN_OUT: 'inputOutputs',
  VAR_GLOBAL: 'globals',
  VAR_EXTERNAL: 'externals',
  VAR_TEMP: 'locals',
  VAR_STAT: 'locals',
  VAR_INST: 'locals',
  VAR: 'locals',
};

const HEADER_KIND_BY_KEYWORD = {
  FUNCTION_BLOCK: 'functionBlock',
  FUNCTION: 'function',
  PROGRAM: 'program',
  METHOD: 'method',
  INTERFACE: 'interface',
};

const END_KEYWORD_BY_KIND = {
  functionBlock: /^\s*END_FUNCTION_BLOCK\b/i,
  function: /^\s*END_FUNCTION\b/i,
  program: /^\s*END_PROGRAM\b/i,
  method: /^\s*END_METHOD\b/i,
  interface: /^\s*END_INTERFACE\b/i,
};

// Lines that our own exporter writes as bookkeeping; they are not documentation.
const EXPORTER_BOOKKEEPING = /^\s*(kind reported by CODESYS|members of|sub-signature|TYPE \S+: members)/i;

/** Splits a source line into its code part and its trailing // comment (ignores // inside strings). */
function splitCodeAndComment(line) {
  let insideString = false;
  for (let position = 0; position < line.length; position += 1) {
    const character = line[position];
    if (character === "'") {
      insideString = !insideString;
    } else if (!insideString && character === '/' && line[position + 1] === '/') {
      return { code: line.slice(0, position), comment: line.slice(position + 2).trim() };
    }
  }
  return { code: line, comment: '' };
}

/** Replaces (* ... *) block comments with spaces so line numbers stay the same. */
function blankBlockComments(text) {
  return text.replace(/\(\*[\s\S]*?\*\)/g, (match) => match.replace(/[^\n]/g, ' '));
}

/** CODESYS joins multi-line comments with " | ". Turn that back into line breaks for display. */
function formatDocumentation(rawComment) {
  return rawComment
    .replace(/^\|\s*/, '')
    .split(/\s\|\s/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n');
}

/** Finds the first ":=" that is not inside parentheses, brackets or a string. */
function findAssignmentPosition(text) {
  let depth = 0;
  let insideString = false;
  for (let position = 0; position < text.length - 1; position += 1) {
    const character = text[position];
    if (character === "'") insideString = !insideString;
    if (insideString) continue;
    if (character === '(' || character === '[') depth += 1;
    if (character === ')' || character === ']') depth -= 1;
    if (depth === 0 && character === ':' && text[position + 1] === '=') return position;
  }
  return -1;
}

/** Parses "name1, name2 : TYPE := value;" into one variable entry per name. */
function parseVariableLine(code, comment, lineNumber) {
  const declaration = code.trim().replace(/;\s*$/, '');
  const colonMatch = declaration.match(/^([A-Za-z_][\w\s,]*?)(?:\s+AT\s+\S+)?\s*:(?!=)\s*(.+)$/i);
  if (!colonMatch) return [];
  const names = colonMatch[1].split(',').map((name) => name.trim()).filter(Boolean);
  let typeText = colonMatch[2].trim();
  let initialValue = '';
  const assignmentPosition = findAssignmentPosition(typeText);
  if (assignmentPosition >= 0) {
    initialValue = typeText.slice(assignmentPosition + 2).trim();
    typeText = typeText.slice(0, assignmentPosition).trim();
  }
  return names.map((name) => ({
    name,
    typeText,
    initialValue,
    documentation: formatDocumentation(comment),
    line: lineNumber,
  }));
}

function createDeclaration(kind, name, documentation, lineNumber) {
  return {
    kind,
    name,
    documentation,
    returnType: '',
    extendsName: '',
    sections: { inputs: [], outputs: [], inputOutputs: [], locals: [], globals: [], externals: [] },
    members: [], // enumeration values or structure fields
    methods: [],
    startLine: lineNumber,
    endLine: lineNumber,
    parentName: '',
  };
}

/**
 * Parses a whole document.
 * Returns { declarations: [...] } where each declaration carries its line range so that the
 * editor can work out which block the cursor is inside.
 */
function parseDocument(sourceText) {
  const lines = blankBlockComments(sourceText).split(/\r?\n/);
  const declarations = [];
  let pendingDocumentation = [];
  let currentDeclaration = null;
  let currentMethod = null;
  let currentSection = null; // { keyword, target }
  let typeMode = null; // null | 'awaitingBody' | 'structure' | 'enumeration'
  let typeDeclaration = null;

  const finishDeclaration = (declaration, lineNumber) => {
    declaration.endLine = lineNumber;
  };

  for (let lineNumber = 0; lineNumber < lines.length; lineNumber += 1) {
    const { code, comment } = splitCodeAndComment(lines[lineNumber]);
    const trimmedCode = code.trim();

    if (trimmedCode === '') {
      if (comment !== '' && !EXPORTER_BOOKKEEPING.test(comment)) {
        pendingDocumentation.push(formatDocumentation(comment));
      }
      continue;
    }

    // ---- inside TYPE ... END_TYPE -------------------------------------------------
    if (typeMode) {
      if (/^END_TYPE\b/i.test(trimmedCode)) {
        finishDeclaration(typeDeclaration, lineNumber);
        typeMode = null;
        typeDeclaration = null;
        continue;
      }
      if (typeMode === 'awaitingBody') {
        if (/^STRUCT\b/i.test(trimmedCode)) {
          typeMode = 'structure';
          typeDeclaration.kind = 'structure';
          const extendsMatch = trimmedCode.match(/EXTENDS\s+([\w.]+)/i);
          if (extendsMatch) typeDeclaration.extendsName = extendsMatch[1];
        } else if (trimmedCode.startsWith('(')) {
          typeMode = 'enumeration';
          typeDeclaration.kind = 'enumeration';
          const remainder = trimmedCode.slice(1).trim();
          if (remainder) pushEnumerationEntries(typeDeclaration, remainder, comment, lineNumber);
        }
        continue;
      }
      if (typeMode === 'structure') {
        if (/^END_STRUCT\b/i.test(trimmedCode)) continue;
        typeDeclaration.members.push(...parseVariableLine(code, comment, lineNumber));
        continue;
      }
      if (typeMode === 'enumeration') {
        if (trimmedCode.startsWith(')')) continue;
        pushEnumerationEntries(typeDeclaration, trimmedCode, comment, lineNumber);
        continue;
      }
    }

    const typeHeader = trimmedCode.match(/^TYPE\s+([A-Za-z_]\w*)\s*(?::\s*(.*))?$/i);
    if (typeHeader) {
      typeDeclaration = createDeclaration('structure', typeHeader[1], pendingDocumentation.join('\n'), lineNumber);
      declarations.push(typeDeclaration);
      pendingDocumentation = [];
      typeMode = 'awaitingBody';
      const sameLineBody = (typeHeader[2] || '').trim();
      if (/^STRUCT\b/i.test(sameLineBody)) {
        typeMode = 'structure';
      } else if (sameLineBody.startsWith('(')) {
        typeMode = 'enumeration';
        typeDeclaration.kind = 'enumeration';
        const remainder = sameLineBody.slice(1).trim();
        if (remainder) pushEnumerationEntries(typeDeclaration, remainder, comment, lineNumber);
      }
      continue;
    }

    // ---- variable sections ----------------------------------------------------------
    const sectionMatch = trimmedCode.match(/^(VAR_INPUT|VAR_OUTPUT|VAR_IN_OUT|VAR_GLOBAL|VAR_EXTERNAL|VAR_TEMP|VAR_STAT|VAR_INST|VAR)\b/i);
    if (sectionMatch) {
      const sectionKey = SECTION_KEYWORDS[sectionMatch[1].toUpperCase()];
      if (sectionKey === 'globals' && !currentDeclaration) {
        currentDeclaration = createDeclaration('globalVariableList', globalListName(sourceText, lineNumber, lines), pendingDocumentation.join('\n'), lineNumber);
        declarations.push(currentDeclaration);
      }
      pendingDocumentation = [];
      const owner = currentMethod || currentDeclaration;
      currentSection = owner ? owner.sections[sectionKey] : null;
      continue;
    }
    if (/^END_VAR\b/i.test(trimmedCode)) {
      currentSection = null;
      if (currentDeclaration && currentDeclaration.kind === 'globalVariableList') {
        finishDeclaration(currentDeclaration, lineNumber);
        currentDeclaration = null;
      }
      continue;
    }
    if (currentSection) {
      currentSection.push(...parseVariableLine(code, comment, lineNumber));
      continue;
    }

    // ---- block headers -------------------------------------------------------------
    const headerMatch = trimmedCode.match(/^(FUNCTION_BLOCK|FUNCTION|PROGRAM|METHOD|INTERFACE)\b\s*(.*)$/i);
    if (headerMatch) {
      const kind = HEADER_KIND_BY_KEYWORD[headerMatch[1].toUpperCase()];
      const remainder = headerMatch[2].replace(/\b(PUBLIC|PRIVATE|PROTECTED|INTERNAL|ABSTRACT|FINAL)\b\s*/gi, '');
      const nameMatch = remainder.match(/^([A-Za-z_]\w*)\s*(?::\s*([^;]+?))?\s*(?:EXTENDS\s+([\w.]+))?\s*(?:IMPLEMENTS\s+[\w.,\s]+)?;?\s*$/i);
      if (nameMatch) {
        const declaration = createDeclaration(kind, nameMatch[1], pendingDocumentation.join('\n'), lineNumber);
        declaration.returnType = (nameMatch[2] || '').trim();
        declaration.extendsName = nameMatch[3] || '';
        pendingDocumentation = [];
        if (kind === 'method' && currentDeclaration) {
          declaration.parentName = currentDeclaration.name;
          currentDeclaration.methods.push(declaration);
          currentMethod = declaration;
        } else {
          currentDeclaration = declaration;
          currentMethod = null;
        }
        declarations.push(declaration);
        continue;
      }
    }

    // ---- block ends ----------------------------------------------------------------
    if (currentMethod && END_KEYWORD_BY_KIND.method.test(trimmedCode)) {
      finishDeclaration(currentMethod, lineNumber);
      currentMethod = null;
      continue;
    }
    if (currentDeclaration && END_KEYWORD_BY_KIND[currentDeclaration.kind] && END_KEYWORD_BY_KIND[currentDeclaration.kind].test(trimmedCode)) {
      finishDeclaration(currentDeclaration, lineNumber);
      currentDeclaration = null;
      continue;
    }

    // Any other code line (implementation body): documentation does not carry over.
    pendingDocumentation = [];
  }

  // Older exports wrote enumerations as a global list whose members all have the list's own name as type.
  for (const declaration of declarations) {
    const globalVariables = declaration.sections.globals;
    if (declaration.kind === 'globalVariableList' && declaration.name && globalVariables.length > 0
      && globalVariables.every((variable) => variable.typeText.toLowerCase() === declaration.name.toLowerCase())) {
      declaration.kind = 'enumeration';
      declaration.members = globalVariables;
      declaration.sections.globals = [];
    }
  }

  // Blocks without an explicit end keyword extend to the end of the file.
  for (const declaration of declarations) {
    if (declaration.endLine === declaration.startLine && declaration.kind !== 'globalVariableList') {
      declaration.endLine = lines.length;
    }
  }
  return { declarations };
}

function pushEnumerationEntries(declaration, text, comment, lineNumber) {
  const entries = text.replace(/\)\s*[\w.]*\s*;?\s*$/, '').split(',').map((entry) => entry.trim()).filter(Boolean);
  for (const entry of entries) {
    const assignmentPosition = entry.indexOf(':=');
    const name = (assignmentPosition >= 0 ? entry.slice(0, assignmentPosition) : entry).trim();
    if (!/^[A-Za-z_]\w*$/.test(name)) continue;
    declaration.members.push({
      name,
      typeText: declaration.name,
      initialValue: assignmentPosition >= 0 ? entry.slice(assignmentPosition + 2).trim() : '',
      documentation: formatDocumentation(comment),
      line: lineNumber,
    });
  }
}

/** Global variable lists have no name in their text; our exporter writes it in a comment. */
function globalListName(sourceText, lineNumber, lines) {
  for (let lookBack = lineNumber - 1; lookBack >= Math.max(0, lineNumber - 3); lookBack -= 1) {
    const match = lines[lookBack].match(/members of\s+([A-Za-z_]\w*)/i);
    if (match) return match[1];
  }
  return '';
}

module.exports = { parseDocument, formatDocumentation, splitCodeAndComment };
