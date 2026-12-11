# STLens for CODESYS

Tooltips, autocomplete, parameter help, go-to-definition and semantic colours for IEC 61131-3
**Structured Text** (`.st`) in VS Code and Cursor, including blocks from vendor libraries (CAA, Standard, device and fieldbus libraries)
that CODESYS keeps in binary `.library` files.

> STLens is an independent project. It is not affiliated with, endorsed by or approved by CODESYS Group.

No network access, no code execution, no runtime dependencies. About 1,500 lines of plain JavaScript you can read in an evening.

## Why

Editing exported CODESYS projects (for example with [cds-text-sync](https://github.com/ArthurkaX/cds-text-sync)) in an
editor like VS Code or Cursor gives you text files, but the editor knows nothing about library blocks such as`TON`, `CTU` or a fieldbus library. Library contents live in encrypted or binary files that no editor can read.

STLens solves it in two steps:

1. A small script runs **inside CODESYS** and writes the library signatures (blocks, inputs, outputs, enumerations,
   structures, comments) as declaration-only `.st` files ("stubs").
2. The extension indexes those stubs plus your project's `.st` files and answers the editor's questions.

## Features

| You do | You get |
| --- | --- |
| Hover over a name | type, direction (input / output), description from the library |
| Type `instance.` | inputs, outputs and methods of the block |
| Type `CHANNEL_MODE.` or `instance.eMode.` | enumeration values with their number and description |
| Type `instance(` | parameter list, with `name := ` for inputs and `name => ` for outputs |
| Type `:` in a `VAR` section | data types, blocks and enumerations |
| Ctrl+click or F12 on a name | opens the declaration (the stub file for library blocks) |
| Just read your code | names coloured by kind: block, function, parameter, variable, property, enumeration, enumeration value |

Lookups are case-insensitive, as in IEC 61131-3. Inheritance (`EXTENDS`), arrays, pointers and library-qualified
type names (`CommonTypes.DIAGNOSTIC_STATE`) are followed.

## Setup

### 1. Install

- **VS Code:** Extensions panel > search "STLens for CODESYS".
- **Cursor** (Open VSX): same search, or Extensions panel > `...` > **Install from VSIX...** with a `.vsix` file.

### 2. Export the library stubs from CODESYS

1. Open your project in CODESYS and run **Build > Build** once, so the libraries are loaded.
2. **Tools > Scripting > Execute Script File...** and pick `tools/export_library_signatures.py`
   (from this repository).
3. The stubs are written to `~/codesys_library_stubs/`, one subfolder per library, with a
   `_diagnostic_report.txt` next to them.

The script exports the libraries the open project references. To get libraries that are installed but unused, add them
to a scratch project's Library Manager first. Set `LIBRARY_PATH_FILTER` at the top of the script to export only some
(for example `"Standard"`). The script is read-only: it changes nothing in your project.

### 3. Point the extension at the stubs

Open **Settings (JSON)** and add:

```json
"stlens.libraryPaths": ["C:/Users/you/codesys_library_stubs"]
```

Relative paths are resolved from the first workspace folder.

### 4. Check

Open a `.st` file. The status bar shows `ST: <number> blocks` when the index is ready. Click it to re-index after
exporting again.

## Commands

Open the command palette (Ctrl+Shift+P):

- **STLens: Re-index declarations**
- **STLens: Show index summary** (counts per kind, and the log in the Output panel)

## Limits

- It helps while you type; it does **not** check your code for errors.
- Names are looked up by their last part, so `CommonTypes.DIAGNOSTIC_STATE` is found as `DIAGNOSTIC_STATE`.
  If two libraries declare the same name, the first one found wins.
- Another Structured Text extension may also claim `.st` files. Pick one with **Change Language Mode**
  (bottom right).
- The exporter reads an internal CODESYS API (3.5.18.0 tested). Other versions may need adjustments.

## Privacy and security

- The extension reads only `.st` / `.iecst` files in your workspace and in the configured stub folders (2 MB limit per
  file). It writes nothing and makes no network connections.
- It has no dependencies, so there is nothing else to audit. You can unzip the `.vsix` and read every file.

## Development

```
npm test                      # Node 18 or newer, nothing to install
npx @vscode/vsce package --no-dependencies   # builds the .vsix
```

| File | Role |
| --- | --- |
| `src/declarationParser.js` | reads declarations (blocks, enumerations, structures, methods) from `.st` text |
| `src/symbolIndex.js` | stores declarations from all files |
| `src/expressionResolver.js` | follows `a.b[1].c` to the declaration it refers to |
| `src/semanticColoring.js` | decides the colour class of every name |
| `src/extension.js` | connects it all to the editor |
| `tools/export_library_signatures.py` | the CODESYS-side exporter |

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
