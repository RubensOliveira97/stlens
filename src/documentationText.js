'use strict';

// Builds the text shown in tooltips and in the completion details. Pure functions, no editor API.

const ROLE_LABELS = {
  input: 'input',
  output: 'output',
  inOut: 'in/out',
  field: 'field',
  enumerationValue: 'enumeration value',
  method: 'method',
};

function variableLine(variable) {
  const initial = variable.initialValue ? ` := ${variable.initialValue}` : '';
  return `${variable.name} : ${variable.typeText}${initial}`;
}

/** Markdown for a block, enumeration, structure or global list. */
function describeDeclaration(declaration) {
  const lines = [];
  const header = {
    functionBlock: 'FUNCTION_BLOCK',
    function: 'FUNCTION',
    program: 'PROGRAM',
    method: 'METHOD',
    interface: 'INTERFACE',
    enumeration: 'ENUMERATION',
    structure: 'STRUCT',
    globalVariableList: 'VAR_GLOBAL',
  }[declaration.kind] || declaration.kind;
  const returnPart = declaration.returnType ? ` : ${declaration.returnType}` : '';
  lines.push('```iecst', `${header} ${declaration.name}${returnPart}`);
  const sections = [
    ['VAR_INPUT', declaration.sections.inputs],
    ['VAR_OUTPUT', declaration.sections.outputs],
    ['VAR_IN_OUT', declaration.sections.inputOutputs],
  ];
  for (const [title, variables] of sections) {
    if (variables.length === 0) continue;
    lines.push(title);
    for (const variable of variables) lines.push(`    ${variableLine(variable)};`);
    lines.push('END_VAR');
  }
  if (declaration.kind === 'structure') {
    for (const field of declaration.members) lines.push(`    ${variableLine(field)};`);
  }
  if (declaration.kind === 'enumeration') {
    const preview = declaration.members.slice(0, 12).map((member) => member.name + (member.initialValue ? ` := ${member.initialValue}` : ''));
    lines.push(`    ${preview.join(', ')}${declaration.members.length > 12 ? ', ...' : ''}`);
  }
  lines.push('```');
  if (declaration.documentation) lines.push('', declaration.documentation);
  return lines.join('\n');
}

/** Markdown for a variable or member reached through a dot. */
function describeVariable(variable, extraLabel) {
  const lines = ['```iecst', variableLine(variable), '```'];
  const label = extraLabel ? `*${extraLabel}*` : '';
  if (label) lines.push(label);
  if (variable.documentation) lines.push('', variable.documentation);
  return lines.join('\n');
}

function describeMember(member) {
  const roleLabel = ROLE_LABELS[member.role] || member.role;
  return describeVariable(member, `${roleLabel} of ${member.ownerName}`);
}

/** One-line description for completion lists. */
function memberDetail(member) {
  const roleLabel = ROLE_LABELS[member.role] || member.role;
  const value = member.role === 'enumerationValue' && member.initialValue ? ` = ${member.initialValue}` : '';
  return `${member.typeText || ''}${value}  (${roleLabel})`.trim();
}

module.exports = { describeDeclaration, describeVariable, describeMember, memberDetail, variableLine };
