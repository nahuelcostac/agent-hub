import { parse, TomlError, type TomlTable, type TomlValue } from "smol-toml";
import {
  type Assignment,
  assignmentText,
  type Path,
  pathText,
  type Range,
  samePath,
  startsWith,
  TomlSource,
  valueText,
} from "./source.js";

export type { TomlTable, TomlValue } from "smol-toml";

export interface TomlDiagnostic {
  code: "TOML_INVALID" | "TOML_EDIT_FAILED";
  severity: "error";
  message: string;
}

export type TomlParseResult = { value: TomlTable } | TomlDiagnostic;

type KeyPath = readonly string[];

export type TomlOperation = { path: KeyPath } & (
  | { op: "setTable"; value: TomlTable }
  | { op: "mergeTable"; value: TomlTable }
  | { op: "appendArrayTable"; value: TomlTable }
  | { op: "deleteTable" }
  | { op: "setKey"; value: TomlValue }
  | {
      op: "removeArrayTableWhere";
      predicate: (entry: Readonly<TomlTable>) => boolean;
    }
);

export function parseToml(text: string): TomlParseResult {
  try {
    return { value: parse(text, { integersAsBigInt: "asNeeded" }) };
  } catch (error) {
    // The parser error includes source lines, which can contain secrets.
    return {
      code: "TOML_INVALID",
      severity: "error",
      message:
        error instanceof TomlError
          ? `Invalid TOML at line ${error.line}, column ${error.column}.`
          : "Invalid TOML.",
    };
  }
}

class EditError extends Error {}

function isTable(value: TomlValue | undefined): value is TomlTable {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function readPath(root: TomlTable, path: Path): TomlValue | undefined {
  let value: TomlValue | undefined = root;
  for (const key of path) {
    if (typeof key === "number") {
      value = Array.isArray(value) ? value[key] : undefined;
    } else {
      value =
        isTable(value) && Object.hasOwn(value, key) ? value[key] : undefined;
    }
  }
  return value;
}

function checkParent(root: TomlTable, path: KeyPath): void {
  if (path.length === 0)
    throw new EditError("A TOML edit requires a non-empty path.");

  for (let length = 1; length < path.length; length++) {
    const value = readPath(root, path.slice(0, length));
    if (value === undefined) return;
    if (!isTable(value))
      throw new EditError("The TOML path traverses a non-table value.");
  }
}

function tableLines(
  path: KeyPath,
  value: TomlTable,
  header = `[${pathText(path)}]`,
): string[] {
  const rows = [header];
  const children: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    if (isTable(entry)) {
      children.push(...tableLines([...path, key], entry));
    } else {
      rows.push(assignmentText([key], entry));
    }
  }
  return [...rows, ...children];
}

function deletions(ranges: readonly Range[]) {
  return ranges.map((range) => ({ range, replacement: "" }));
}

function topAssignments(entries: Assignment[]): Assignment[] {
  return entries.filter(
    (entry) =>
      !entries.some(
        (other) =>
          other.path.length < entry.path.length &&
          startsWith(entry.path, other.path),
      ),
  );
}

class Editor {
  private source: TomlSource;
  private data: TomlTable;

  constructor(text: string, data: TomlTable) {
    this.source = new TomlSource(text);
    this.data = data;
  }

  get text(): string {
    return this.source.text;
  }

  apply(operation: TomlOperation): void {
    const { path } = operation;
    checkParent(this.data, path);

    switch (operation.op) {
      case "setTable":
        this.setTable(path, operation.value);
        break;
      case "mergeTable":
        this.mergeTable(path, operation.value);
        break;
      case "deleteTable":
        this.deleteTable(path);
        break;
      case "setKey":
        this.setKey(path, operation.value);
        break;
      case "appendArrayTable":
        this.appendArrayTable(path, operation.value);
        break;
      case "removeArrayTableWhere":
        this.removeArrayTableWhere(path, operation.predicate);
        break;
    }
  }

  private update(text: string): void {
    if (text === this.text) return;
    const parsed = parseToml(text);
    if ("code" in parsed)
      throw new EditError("The edit would produce invalid TOML.");
    this.source = new TomlSource(text);
    this.data = parsed.value;
  }

  private subtree(path: KeyPath) {
    const sections = this.source.sections.filter((section) =>
      startsWith(section.resolvedKey, path),
    );
    const assignments = topAssignments(
      this.source.assignments.filter(
        (entry) =>
          startsWith(entry.path, path) &&
          !sections.some((section) =>
            startsWith(entry.path, section.resolvedKey),
          ),
      ),
    );
    return { sections, assignments };
  }

  private setTable(path: KeyPath, value: TomlTable): void {
    const { sections, assignments } = this.subtree(path);
    if (assignments.length || this.source.inlineParent(path)) {
      this.setKey(path, value);
      return;
    }

    const exact = sections.find(
      (section) =>
        section.kind === "standard" && samePath(section.resolvedKey, path),
    );
    const anchor = exact ?? sections[0];
    if (!anchor) {
      this.append(tableLines(path, value).join(this.source.eol));
      return;
    }

    const range = this.source.headerRange(anchor);
    const header = this.text.slice(...range);
    const lines = tableLines(
      path,
      value,
      exact ? header.replace(/\r?\n$/, "") : undefined,
    );
    const endOfLine = /\r?\n$/.exec(header)?.[0] ?? "";
    const rows = sections.flatMap((section) =>
      this.source.sectionRows(section).slice(section === anchor ? 1 : 0),
    );
    this.update(
      this.source.splice([
        { range, replacement: lines.join(this.source.eol) + endOfLine },
        ...deletions(rows),
      ]),
    );
  }

  private mergeTable(path: KeyPath, value: TomlTable): void {
    if (readPath(this.data, path) === undefined) {
      this.setTable(path, value);
      return;
    }
    if (!isTable(readPath(this.data, path))) {
      throw new EditError("The TOML path does not identify a table.");
    }

    for (const [key, entry] of Object.entries(value)) {
      const child = [...path, key];
      if (isTable(entry)) {
        if (isTable(readPath(this.data, child))) this.mergeTable(child, entry);
        else this.setTable(child, entry);
      } else {
        this.setKey(child, entry);
      }
    }
  }

  private deleteTable(path: KeyPath): void {
    const value = readPath(this.data, path);
    if (value === undefined) return;
    if (!isTable(value))
      throw new EditError("The TOML path does not identify a table.");

    const { sections, assignments } = this.subtree(path);
    const rows = [
      ...sections.flatMap((section) => this.source.sectionRows(section)),
      ...this.source.assignmentRows(assignments),
    ];
    this.update(this.source.splice(deletions(rows)));
  }

  private setKey(path: KeyPath, value: TomlValue): void {
    const previous = readPath(this.data, path);
    if (Object.is(previous, value)) return;
    const exact = this.source.assignment(path);
    if (exact) {
      const replacement = valueText(value);
      if (previous !== undefined && valueText(previous) === replacement) return;
      this.update(
        this.source.splice([{ range: exact.node.value.range, replacement }]),
      );
      return;
    }

    const { sections, assignments } = this.subtree(path);
    const rows = [
      ...sections.flatMap((section) => this.source.sectionRows(section)),
      ...this.source.assignmentRows(assignments),
    ];
    const insertion = this.source.insertAssignment(path, value, rows);
    this.update(this.source.splice([...deletions(rows), insertion]));
  }

  private arrayEntries(path: KeyPath) {
    const entries = this.source.sections.filter(
      (section) =>
        section.kind === "array" &&
        section.resolvedKey.length === path.length + 1 &&
        startsWith(section.resolvedKey, path),
    );
    if (entries.length === 0 && readPath(this.data, path) !== undefined) {
      throw new EditError(
        "The TOML path does not identify an array declared with double brackets.",
      );
    }
    return entries;
  }

  private appendArrayTable(path: KeyPath, value: TomlTable): void {
    this.arrayEntries(path);
    const rows = [`[[${pathText(path)}]]`];
    for (const [key, entry] of Object.entries(value)) {
      rows.push(assignmentText([key], entry));
    }
    this.append(rows.join(this.source.eol));
  }

  private removeArrayTableWhere(
    path: KeyPath,
    predicate: (entry: Readonly<TomlTable>) => boolean,
  ): void {
    const matches = this.arrayEntries(path).filter((section) => {
      const value = readPath(this.data, section.resolvedKey);
      return isTable(value) && predicate(value);
    });
    const rows = this.source.sections
      .filter((section) =>
        matches.some((entry) =>
          startsWith(section.resolvedKey, entry.resolvedKey),
        ),
      )
      .flatMap((section) => this.source.sectionRows(section));
    this.update(this.source.splice(deletions(rows)));
  }

  private append(block: string): void {
    this.update(
      this.source.splice([this.source.insertBlock(this.text.length, block)]),
    );
  }
}

/** Apply operations in order. On failure, return a diagnostic without a partial edit. */
export function editToml(
  text: string,
  operations: readonly TomlOperation[],
): string | TomlDiagnostic {
  const parsed = parseToml(text);
  if ("code" in parsed) return parsed;
  if (operations.length === 0) return text;

  // smol-toml accepts a leading BOM. The position parser expects BOM-free text.
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  try {
    const editor = new Editor(text.slice(bom.length), parsed.value);
    for (const operation of operations) editor.apply(operation);
    return bom + editor.text;
  } catch (error) {
    return {
      code: "TOML_EDIT_FAILED",
      severity: "error",
      message:
        error instanceof EditError
          ? error.message
          : "Could not apply the TOML edit.",
    };
  }
}
