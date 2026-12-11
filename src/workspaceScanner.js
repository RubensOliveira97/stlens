'use strict';

const fs = require('fs/promises');
const path = require('path');

const MAXIMUM_FOLDERS_VISITED = 20000;
const MAXIMUM_FILE_SIZE_IN_BYTES = 2 * 1024 * 1024;
const SKIPPED_FOLDER_NAMES = new Set(['node_modules', 'bin', 'obj', 'out', 'dist']);
const SOURCE_FILE_PATTERN = /\.(st|iecst)$/i;

/**
 * Finds every Structured Text file below a folder and hands (filePath, text) to the callback.
 * Hidden folders (names starting with a dot) and build folders are skipped.
 * Returns how many files were read.
 */
async function scanFolder(rootFolder, onFileRead, onProblem = () => {}) {
  const pendingFolders = [rootFolder];
  let foldersVisited = 0;
  let filesRead = 0;
  for (const folder of pendingFolders) {
    if (foldersVisited >= MAXIMUM_FOLDERS_VISITED) {
      onProblem(`Stopped after ${MAXIMUM_FOLDERS_VISITED} folders below ${rootFolder}. Narrow the library path or the workspace.`);
      break;
    }
    foldersVisited += 1;
    let entries;
    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch (error) {
      onProblem(`Cannot read folder ${folder}: ${error.message}`);
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED_FOLDER_NAMES.has(entry.name)) pendingFolders.push(fullPath);
      } else if (entry.isFile() && SOURCE_FILE_PATTERN.test(entry.name)) {
        try {
          const details = await fs.stat(fullPath);
          if (details.size > MAXIMUM_FILE_SIZE_IN_BYTES) {
            onProblem(`Skipped ${fullPath}: larger than 2 MB.`);
            continue;
          }
          onFileRead(fullPath, await fs.readFile(fullPath, 'utf8'));
          filesRead += 1;
        } catch (error) {
          onProblem(`Cannot read ${fullPath}: ${error.message}`);
        }
      }
    }
  }
  return filesRead;
}

module.exports = { scanFolder, SOURCE_FILE_PATTERN };
