import {
  applyEdits,
  type Edit,
  modify,
  type Node,
  parseTree,
} from "jsonc-parser";

type JsonPath = readonly (string | number)[];

export interface JsonEdit {
  path: JsonPath;
  value: unknown;
}

export interface JsonEditOptions {
  insertSpaces?: boolean;
  tabSize?: number;
  eol?: string;
}

export interface JsonDiagnostic {
  code: "JSON_INVALID" | "JSON_EDIT_FAILED";
  severity: "error";
  message: string;
}

export type JsonReadResult = { value: unknown } | JsonDiagnostic;

const emptyJson = /^[ \t\r\n]*$/;

export function parseJsonStrict(text = ""): JsonReadResult {
  try {
    return {
      value: JSON.parse(emptyJson.test(text) ? "{}" : text),
    };
  } catch {
    // JSON.parse errors can include fragments of the input.
    return {
      code: "JSON_INVALID",
      severity: "error",
      message: "Invalid JSON.",
    };
  }
}

export function readJsonPath(
  text: string | undefined,
  path: JsonPath,
): JsonReadResult {
  const parsed = parseJsonStrict(text);
  if ("code" in parsed) return parsed;

  let { value } = parsed;
  for (const key of path) {
    if (
      Array.isArray(value) &&
      typeof key === "number" &&
      Number.isSafeInteger(key) &&
      Object.hasOwn(value, key)
    ) {
      value = value[key];
    } else if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof key === "string" &&
      Object.hasOwn(value, key)
    ) {
      value = (value as Record<string, unknown>)[key];
    } else {
      return { value: undefined };
    }
  }
  return { value };
}

function detectIndent(text: string, options: JsonEditOptions): string {
  const firstIndent = /^(\t+| +)(?=\S)/m.exec(text)?.[0];
  if (!(options.insertSpaces ?? !firstIndent?.startsWith("\t"))) return "\t";
  return " ".repeat(options.tabSize ?? (firstIndent?.length === 4 ? 4 : 2));
}

function end(node: Node): number {
  return node.offset + node.length;
}

function lineIndent(text: string, offset: number): string {
  const start =
    Math.max(text.lastIndexOf("\n", offset), text.lastIndexOf("\r", offset)) +
    1;
  return /^[ \t]*/.exec(text.slice(start))?.[0] ?? "";
}

function spansLines(text: string, node: Node): boolean {
  return /[\r\n]/.test(text.slice(node.offset, end(node)));
}

function locate(root: Node, path: JsonPath) {
  let parent = root;
  for (const [index, key] of path.entries()) {
    let node: Node | undefined;
    if (typeof key === "number") {
      if (
        !Number.isSafeInteger(key) ||
        key < 0 ||
        parent.type !== "array" ||
        key > (parent.children?.length ?? 0)
      ) {
        throw new Error();
      }
      node = parent.children?.[key];
    } else {
      if (parent.type !== "object") throw new Error();
      const properties = parent.children?.filter(
        (property) => property.children?.[0]?.value === key,
      );
      if (properties && properties.length > 1) throw new Error();
      node = properties?.[0]?.children?.[1];
    }
    if (index === path.length - 1 || !node) {
      return { parent, node, key, index };
    }
    parent = node;
  }
  throw new Error();
}

function deletion(parent: Node, node: Node): Edit {
  const entry = parent.type === "object" ? (node.parent as Node) : node;
  const siblings = parent.children ?? [];
  const index = siblings.indexOf(entry);
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  // Keep the whitespace before the surviving first entry and before the closing delimiter.
  const start = previous
    ? end(previous)
    : next
      ? entry.offset
      : parent.offset + 1;
  const stop = !previous && next ? next.offset : end(entry);
  return { offset: start, length: stop - start, content: "" };
}

function applyOperation(
  text: string,
  operation: JsonEdit,
  indent: string,
  eol: string,
): string {
  const root = parseTree(text);
  if (!root) throw new Error();

  const { parent, node, key, index } = locate(root, operation.path);
  if (operation.value === undefined) {
    if (!node) return text;
    return applyEdits(text, [deletion(parent, node)]);
  }

  // Validate array segments in new containers before modify builds the missing subtree.
  for (const segment of operation.path.slice(index + 1)) {
    if (typeof segment === "number" && segment !== 0) throw new Error();
  }

  const [edit] = modify(text, [...operation.path], operation.value, {});
  if (!edit) throw new Error();
  const comma = !node && edit.content.startsWith(",") ? "," : "";
  const property =
    !node && typeof key === "string" ? `${JSON.stringify(key)}: ` : "";
  const rawValue = edit.content.slice(comma.length + property.length);
  const parsedValue: unknown = JSON.parse(rawValue);
  const multiline = spansLines(text, parent);
  const whitespace = node
    ? lineIndent(text, node.offset)
    : lineIndent(text, parent.offset) + indent;
  const value = multiline
    ? JSON.stringify(parsedValue, null, indent).replaceAll(
        "\n",
        eol + whitespace,
      )
    : rawValue;
  const separator = !node && multiline ? eol + whitespace : "";
  return applyEdits(text, [
    { ...edit, content: comma + separator + property + value },
  ]);
}

/** Apply edits in order. On failure, return a diagnostic without partial text. */
export function editJson(
  text: string | undefined,
  edits: readonly JsonEdit[],
  options: JsonEditOptions = {},
): string | JsonDiagnostic {
  let result = text === undefined || emptyJson.test(text) ? "{}" : text;
  const parsed = parseJsonStrict(result);
  if ("code" in parsed) return parsed;

  try {
    const indent = detectIndent(result, options);
    const eol = options.eol ?? /\r\n|\n|\r/.exec(text ?? "")?.[0] ?? "\n";
    for (const edit of edits)
      result = applyOperation(result, edit, indent, eol);
    if ("code" in parseJsonStrict(result)) throw new Error();
    return result;
  } catch {
    return {
      code: "JSON_EDIT_FAILED",
      severity: "error",
      message: "Could not apply the JSON edit.",
    };
  }
}
