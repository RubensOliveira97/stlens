'use strict';

const { parseDocument } = require('./declarationParser');

/** Removes a library namespace prefix: "CommonTypes.DIAGNOSTIC_STATE" becomes "DIAGNOSTIC_STATE". */
function lastNameSegment(qualifiedName) {
  const segments = qualifiedName.split('.');
  return segments[segments.length - 1];
}

/**
 * Remembers every declaration found in every known file and answers lookups by name.
 * Names are case-insensitive, as in IEC 61131-3.
 */
class SymbolIndex {
  constructor() {
    this.declarationsByFile = new Map(); // file path -> declarations
    this.declarationsByName = new Map(); // lower-case name -> declarations
    this.globalVariablesByName = new Map(); // lower-case name -> { variable, listName, filePath }
  }

  /** Pass rebuildLookups = false while loading many files, then call rebuildLookups() once. */
  updateFile(filePath, sourceText, rebuildLookups = true) {
    this.declarationsByFile.delete(filePath);
    const { declarations } = parseDocument(sourceText);
    for (const declaration of declarations) {
      declaration.filePath = filePath;
      for (const method of declaration.methods) method.filePath = filePath;
    }
    this.declarationsByFile.set(filePath, declarations);
    if (rebuildLookups) this.rebuildLookups();
    return declarations.length;
  }

  removeFile(filePath) {
    if (this.declarationsByFile.delete(filePath)) this.rebuildLookups();
  }

  clear() {
    this.declarationsByFile.clear();
    this.rebuildLookups();
  }

  rebuildLookups() {
    this.declarationsByName.clear();
    this.globalVariablesByName.clear();
    for (const [filePath, declarations] of this.declarationsByFile) {
      for (const declaration of declarations) {
        if (declaration.kind === 'method') continue;
        if (declaration.kind === 'globalVariableList') {
          for (const variable of declaration.sections.globals) {
            const key = variable.name.toLowerCase();
            if (!this.globalVariablesByName.has(key)) {
              this.globalVariablesByName.set(key, { variable, listName: declaration.name, filePath });
            }
          }
          continue;
        }
        if (!declaration.name) continue;
        const key = declaration.name.toLowerCase();
        if (!this.declarationsByName.has(key)) this.declarationsByName.set(key, []);
        this.declarationsByName.get(key).push(declaration);
      }
    }
  }

  /** Finds a block, enumeration or structure by name; accepts "Library.Name". */
  findDeclaration(name) {
    if (!name) return null;
    const candidates = this.declarationsByName.get(lastNameSegment(name).toLowerCase());
    return candidates && candidates.length > 0 ? candidates[0] : null;
  }

  findGlobalVariable(name) {
    return this.globalVariablesByName.get(name.toLowerCase()) || null;
  }

  allDeclarations() {
    const everything = [];
    for (const declarations of this.declarationsByName.values()) everything.push(...declarations);
    return everything;
  }

  allGlobalVariables() {
    return Array.from(this.globalVariablesByName.values());
  }

  countSummary() {
    const counts = {};
    for (const declaration of this.allDeclarations()) counts[declaration.kind] = (counts[declaration.kind] || 0) + 1;
    counts.globalVariables = this.globalVariablesByName.size;
    counts.files = this.declarationsByFile.size;
    return counts;
  }
}

module.exports = { SymbolIndex, lastNameSegment };
