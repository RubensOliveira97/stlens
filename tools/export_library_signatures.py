# -*- coding: utf-8 -*-
# Exports the signatures (blocks, inputs, outputs, comments) of the libraries used by the
# open project into stub .st files, and writes a diagnostic report next to them.
# Read only: changes nothing in the project.
# Run inside CODESYS: Tools > Scripting > Execute Script File
# Prerequisite: open the project and run Build > Build once, so the libraries are loaded.
# Only libraries that the project references are exported. To export more, add them first in
# the project's Library Manager (a scratch project that references every library you want is fine).
from __future__ import print_function

import io
import os
import re

import clr
from System import AppDomain

OUTPUT_FOLDER = os.path.join(os.path.expanduser("~"), "codesys_library_stubs")
DIAGNOSTIC_REPORT_PATH = os.path.join(OUTPUT_FOLDER, "_diagnostic_report.txt")
LIBRARY_PATH_FILTER = ""  # empty = every library of the project; "Standard" = only libraries whose path contains "Standard"
VARIABLE_TYPE_PROPERTY_CANDIDATES = ["TypeString", "TypeName", "Type", "DeclaredType", "DataType"]

diagnostic_lines = []


def log(text):
    diagnostic_lines.append(u"%s" % text)


def safe_get(target_object, property_name, default_value=None):
    try:
        return getattr(target_object, property_name)
    except Exception:
        return default_value


def find_language_model_manager():
    for assembly in AppDomain.CurrentDomain.GetAssemblies():
        assembly_name = assembly.GetName().Name
        if assembly_name not in ("Compiler35180.plugin", "LanguageModelManager.plugin"):
            continue
        for found_type in assembly.GetExportedTypes():
            if found_type.Name != "APEnvironmentFacade":
                continue
            instance_property = found_type.GetProperty("Instance")
            facade_instance = instance_property.GetValue(None, None)
            manager_property = facade_instance.GetType().GetProperty("LanguageModelMgr")
            if manager_property is None:
                continue
            log("Language model manager found through %s" % assembly_name)
            return manager_property.GetValue(facade_instance, None)
    return None


def get_all_signatures(language_model_manager):
    for argument_pair in [(True, True), (False, True), (True, False), (False, False)]:
        try:
            signatures = list(language_model_manager.AllPrecompiledSignatures(*argument_pair))
            log("AllPrecompiledSignatures%s returned %d signatures" % (argument_pair, len(signatures)))
            if signatures:
                return signatures
        except Exception as error:
            log("AllPrecompiledSignatures%s failed: %s" % (argument_pair, error))
    return []


def original_name(code_object, fallback=u"UnknownName"):
    return safe_get(code_object, "OrgName") or safe_get(code_object, "Name") or fallback


def format_initial_value(variable):
    initial_value = safe_get(variable, "Initial")
    if initial_value is None:
        return u""
    initial_text = u"%s" % initial_value
    return u" := " + initial_text if initial_text else u""


def describe_type_of_variable(variable):
    for property_name in VARIABLE_TYPE_PROPERTY_CANDIDATES:
        value = safe_get(variable, property_name)
        if value is not None:
            return u"%s" % value
    return u"UNKNOWN_TYPE"


def format_comment(comment_text):
    if not comment_text:
        return u""
    single_line = re.sub(r"\s+", u" ", u"%s" % comment_text).strip()
    return u"  // " + single_line.replace(u"*)", u"* )")


def format_variable_section(section_keyword, variables):
    if not variables:
        return []
    section_lines = [u"VAR_%s" % section_keyword]
    for variable in variables:
        variable_name = original_name(variable)
        variable_type = describe_type_of_variable(variable)
        comment_text = format_comment(safe_get(variable, "Comment"))
        section_lines.append(u"    %s : %s%s;%s" % (variable_name, variable_type, format_initial_value(variable), comment_text))
    section_lines.append(u"END_VAR")
    return section_lines


def is_method_signature(sub_signature):
    return u"method" in (u"%s" % safe_get(sub_signature, "POUType", u"")).lower()


def build_method_lines(method_signature):
    """A METHOD declaration (no body) from a sub-signature of a function block or interface."""
    method_name = original_name(method_signature)
    output_variables = list(safe_get(method_signature, "Outputs", []) or [])
    return_variables = [v for v in output_variables if u"%s" % original_name(v) == u"%s" % method_name]
    header = u"METHOD %s" % method_name
    if return_variables:
        header += u" : " + describe_type_of_variable(return_variables[0])
        output_variables = [v for v in output_variables if v not in return_variables]
    method_lines = []
    method_comment = safe_get(method_signature, "Comment")
    if method_comment:
        method_lines.append(u"// " + re.sub(r"\s+", u" ", u"%s" % method_comment).strip())
    method_lines.append(header)
    method_lines += format_variable_section(u"INPUT", list(safe_get(method_signature, "Inputs", []) or []))
    method_lines += format_variable_section(u"OUTPUT", output_variables)
    method_lines += format_variable_section(u"IN_OUT", list(safe_get(method_signature, "InOuts", []) or []))
    method_lines.append(u"END_METHOD")
    return method_lines


def build_stub_text(signature):
    signature_name = original_name(signature)
    pou_kind = u"%s" % safe_get(signature, "POUType", u"")
    stub_lines = []
    block_comment = safe_get(signature, "Comment")
    if block_comment:
        stub_lines.append(u"// " + re.sub(r"\s+", u" ", u"%s" % block_comment).strip())
    stub_lines.append(u"// kind reported by CODESYS: %s" % pou_kind)
    if pou_kind in ("FunctionBlock", "Function", "Program", "Interface"):
        keyword = {"FunctionBlock": u"FUNCTION_BLOCK", "Function": u"FUNCTION", "Program": u"PROGRAM", "Interface": u"INTERFACE"}[pou_kind]
        output_variables = list(safe_get(signature, "Outputs", []) or [])
        header = u"%s %s" % (keyword, signature_name)
        if pou_kind == "Function":
            # CODESYS stores the return value as an output variable that has the function's own name.
            return_variables = [v for v in output_variables if u"%s" % original_name(v) == u"%s" % signature_name]
            if return_variables:
                header += u" : " + describe_type_of_variable(return_variables[0])
                output_variables = [v for v in output_variables if v not in return_variables]
        stub_lines.append(header)
        stub_lines += format_variable_section(u"INPUT", list(safe_get(signature, "Inputs", []) or []))
        stub_lines += format_variable_section(u"OUTPUT", output_variables)
        stub_lines += format_variable_section(u"IN_OUT", list(safe_get(signature, "InOuts", []) or []))
        for sub_signature in list(safe_get(signature, "SubSignatures", []) or []):
            if is_method_signature(sub_signature):
                stub_lines += build_method_lines(sub_signature)
            else:
                stub_lines.append(u"// sub-signature: %s (%s)" % (original_name(sub_signature), safe_get(sub_signature, "POUType")))
        stub_lines.append(u"END_" + keyword)
    elif pou_kind == "Type":
        # Structures (members are local variables), written as standard TYPE ... STRUCT.
        stub_lines.append(u"TYPE %s :" % signature_name)
        stub_lines.append(u"STRUCT")
        for variable in list(safe_get(signature, "All", []) or []):
            stub_lines.append(u"    %s : %s%s;%s" % (original_name(variable), describe_type_of_variable(variable),
                                                       format_initial_value(variable), format_comment(safe_get(variable, "Comment"))))
        stub_lines.append(u"END_STRUCT")
        stub_lines.append(u"END_TYPE")
    else:
        members = list(safe_get(signature, "All", []) or [])
        is_enumeration = bool(members) and all(describe_type_of_variable(m) == signature_name for m in members)
        if is_enumeration:
            # Enumerations: every member has the enumeration itself as its type.
            stub_lines.append(u"TYPE %s :" % signature_name)
            stub_lines.append(u"(")
            for position, member in enumerate(members):
                separator = u"," if position < len(members) - 1 else u""
                initial_value = format_initial_value(member)
                stub_lines.append(u"    %s%s%s%s" % (original_name(member), initial_value, separator, format_comment(safe_get(member, "Comment"))))
            stub_lines.append(u");")
            stub_lines.append(u"END_TYPE")
        else:
            # Global variable lists and constants.
            stub_lines.append(u"// members of %s" % signature_name)
            stub_lines += format_variable_section(u"GLOBAL", members)
        for sub_signature in list(safe_get(signature, "SubSignatures", []) or []):
            stub_lines.append(u"// sub-signature: %s (%s)" % (original_name(sub_signature), safe_get(sub_signature, "POUType")))
    return u"\n".join(stub_lines) + u"\n"


def log_structure_of_each_kind(signatures):
    already_logged_kinds = {}
    for signature in signatures:
        pou_kind = u"%s" % safe_get(signature, "POUType", u"")
        library_path = u"%s" % (safe_get(signature, "LibraryPath") or u"")
        if LIBRARY_PATH_FILTER and LIBRARY_PATH_FILTER.lower() not in library_path.lower():
            continue
        if already_logged_kinds.get(pou_kind, 0) >= 3:
            continue
        already_logged_kinds[pou_kind] = already_logged_kinds.get(pou_kind, 0) + 1
        log("")
        log("Kind %s sample: %s (library %s)" % (pou_kind, original_name(signature), library_path))
        log("  signature members: " + ", ".join(m for m in dir(signature) if not m.startswith("_")))
        for collection_name in ["Inputs", "Outputs", "Locals", "Constant", "Statics", "All", "SubSignatures"]:
            collection = list(safe_get(signature, collection_name, []) or [])
            names = [u"%s" % original_name(item) for item in collection[:8]]
            log("  %s: %d items %s" % (collection_name, len(collection), names))


def log_variable_structure_once(signatures):
    for signature in signatures:
        variables = list(safe_get(signature, "Inputs", []) or safe_get(signature, "Outputs", []) or [])
        if not variables:
            continue
        sample_variable = variables[0]
        log("")
        log("Sample variable of %s: members available:" % safe_get(signature, "Name"))
        log(", ".join(dir(sample_variable)))
        for property_name in VARIABLE_TYPE_PROPERTY_CANDIDATES + ["Comment", "DocuComment", "Name"]:
            log("  %s = %r" % (property_name, safe_get(sample_variable, property_name, "<missing>")))
        return


def main():
    if not os.path.isdir(OUTPUT_FOLDER):
        os.makedirs(OUTPUT_FOLDER)
    language_model_manager = find_language_model_manager()
    if language_model_manager is None:
        log("Could not reach the language model manager.")
        return
    signatures = get_all_signatures(language_model_manager)
    log_variable_structure_once(signatures)
    log_structure_of_each_kind(signatures)
    exported_count = 0
    library_names_found = set()
    written_paths = set()
    for signature in signatures:
        library_path = u"%s" % (safe_get(signature, "LibraryPath") or u"")
        if not library_path:
            continue
        library_names_found.add(library_path)
        if LIBRARY_PATH_FILTER and LIBRARY_PATH_FILTER.lower() not in library_path.lower():
            continue
        library_folder_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", library_path)[:80]
        library_folder = os.path.join(OUTPUT_FOLDER, library_folder_name)
        if not os.path.isdir(library_folder):
            os.makedirs(library_folder)
        stub_base_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", u"%s" % safe_get(signature, "Name", u"unknown"))
        stub_path = os.path.join(library_folder, stub_base_name + ".st")
        if stub_path.lower() in written_paths:
            # Same name twice in one library (for example an enumeration and a global list): keep both.
            kind_suffix = re.sub(r"[^A-Za-z0-9]+", "", u"%s" % safe_get(signature, "POUType", u"")) or u"duplicate"
            stub_path = os.path.join(library_folder, u"%s__%s.st" % (stub_base_name, kind_suffix))
        written_paths.add(stub_path.lower())
        with io.open(stub_path, "w", encoding="utf-8") as stub_file:
            stub_file.write(build_stub_text(signature))
        exported_count += 1
    log("")
    log("Stub files written: %d" % exported_count)
    log("Library paths seen:")
    for library_path in sorted(library_names_found):
        log("  " + library_path)


try:
    main()
except Exception as error:
    log("Unexpected failure: %s" % error)

if not os.path.isdir(OUTPUT_FOLDER):
    os.makedirs(OUTPUT_FOLDER)
with io.open(DIAGNOSTIC_REPORT_PATH, "w", encoding="utf-8") as report_file:
    report_file.write(u"\n".join(diagnostic_lines))
print("Done. See " + DIAGNOSTIC_REPORT_PATH)
