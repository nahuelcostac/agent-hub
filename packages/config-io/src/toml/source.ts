import { stringify, type TomlValue } from "smol-toml";
import { type AST, parseTOML } from "toml-eslint-parser";

export type Path = readonly (string | number)[];
export type Range = readonly [number, number];
export type Splice = { range: Range; replacement: string };

export type Assignment = { path: Path; node: AST.TOMLKeyValue };
type Container = {
  path: Path;
  node: AST.TOMLInlineTable | AST.TOMLTable | AST.TOMLTopLevelTable;
};

export function startsWith(path: Path, prefix: Path): boolean {
  return (
    prefix.length <= path.length &&
    prefix.every((key, index) => key === path[index])
  );
}

export function samePath(path: Path, other: Path): boolean {
  return path.length === other.length && startsWith(path, other);
}

function keyParts(key: AST.TOMLKey): string[] {
  return key.keys.map((part) =>
    part.type === "TOMLBare" ? part.name : part.value,
  );
}

function keyText(key: string | number): string {
  const text = String(key);
  return /^[A-Za-z0-9_-]+$/.test(text)
    ? text
    : JSON.stringify(text).replaceAll("\x7f", "\\u007f");
}

export function pathText(path: Path): string {
  return path.map(keyText).join(".");
}

export function valueText(value: TomlValue): string {
  if (Object.is(value, -0)) return "-0.0";

  // The nested array makes smol-toml emit objects as inline values.
  return stringify({ value: [[value]] }).slice(
    "value = [ [ ".length,
    -" ] ]\n".length,
  );
}

export function assignmentText(path: Path, value: TomlValue): string {
  return `${pathText(path)} = ${valueText(value)}`;
}

export class TomlSource {
  readonly eol: string;
  readonly sections: AST.TOMLTable[] = [];
  readonly assignments: Assignment[] = [];
  private readonly root: AST.TOMLTopLevelTable;
  private readonly tokens: AST.Token[];
  private readonly containers: Container[];

  constructor(readonly text: string) {
    this.eol = /\r?\n/.exec(text)?.[0] ?? "\n";
    const ast = parseTOML(text, { tomlVersion: "1.1" });
    this.tokens = ast.tokens;
    this.root = ast.body[0];
    this.containers = [{ path: [], node: this.root }];

    for (const node of this.root.body) {
      if (node.type === "TOMLTable") {
        this.sections.push(node);
        this.containers.push({ path: node.resolvedKey, node });
        for (const row of node.body) this.addAssignment(node.resolvedKey, row);
      } else {
        this.addAssignment([], node);
      }
    }
  }

  private addAssignment(prefix: Path, node: AST.TOMLKeyValue): void {
    const path = [...prefix, ...keyParts(node.key)];
    this.assignments.push({ path, node });
    if (node.value.type === "TOMLInlineTable") {
      this.containers.push({ path, node: node.value });
      for (const row of node.value.body) this.addAssignment(path, row);
    }
  }

  private lineRange([start, end]: Range): Range {
    const lineStart =
      start === 0 ? 0 : this.text.lastIndexOf("\n", start - 1) + 1;
    const nextBreak = this.text.indexOf("\n", end);
    return [lineStart, nextBreak < 0 ? this.text.length : nextBreak + 1];
  }

  headerRange(section: AST.TOMLTable): Range {
    return this.lineRange(section.key.range);
  }

  sectionRows(section: AST.TOMLTable): Range[] {
    return [
      this.headerRange(section),
      ...section.body.map((row) => this.lineRange(row.range)),
    ];
  }

  assignment(path: Path): Assignment | undefined {
    return this.assignments.find((entry) => samePath(entry.path, path));
  }

  inlineParent(path: Path): AST.TOMLInlineTable | undefined {
    const { node } = this.container(path);
    return node.type === "TOMLInlineTable" ? node : undefined;
  }

  private container(path: Path): Container {
    let parent = this.containers[0];
    for (const candidate of this.containers) {
      if (
        candidate.path.length > parent.path.length &&
        candidate.path.length < path.length &&
        startsWith(path, candidate.path)
      ) {
        parent = candidate;
      }
    }
    return parent;
  }

  insertAssignment(
    path: Path,
    value: TomlValue,
    removed: readonly Range[],
  ): Splice {
    const { path: prefix, node } = this.container(path);
    const rowText = assignmentText(path.slice(prefix.length), value);
    const rows = node.body.filter(
      (row): row is AST.TOMLKeyValue =>
        row.type === "TOMLKeyValue" &&
        !removed.some(
          ([start, end]) => start <= row.range[0] && row.range[1] <= end,
        ),
    );

    if (node.type === "TOMLInlineTable") {
      // Insert before an original entry so comments and trailing commas remain in place.
      const offset = rows[0]?.range[0] ?? node.range[0] + 1;
      const replacement = rows.length === 0 ? rowText : `${rowText}, `;
      return { range: [offset, offset], replacement };
    }

    const lastRow = rows.at(-1);
    if (lastRow) {
      const indentation = this.text.slice(
        this.lineRange(lastRow.range)[0],
        lastRow.range[0],
      );
      return this.insertBlock(
        this.lineRange(lastRow.range)[1],
        indentation + rowText,
      );
    }

    const offset =
      node.type === "TOMLTable"
        ? this.headerRange(node)[1]
        : this.root.body.length
          ? 0
          : this.text.length;
    return this.insertBlock(offset, rowText);
  }

  insertBlock(offset: number, block: string): Splice {
    const atUnterminatedEnd =
      offset === this.text.length && offset > 0 && !this.text.endsWith("\n");
    return {
      range: [offset, offset],
      replacement: atUnterminatedEnd
        ? `${this.eol}${block}`
        : `${block}${this.eol}`,
    };
  }

  assignmentRows(entries: readonly Assignment[]): Range[] {
    const removed = new Set(entries.map(({ node }) => node));
    const inlineTables = new Set<AST.TOMLInlineTable>();
    const ranges: Range[] = [];
    for (const { node } of entries) {
      if (node.parent.type === "TOMLInlineTable") {
        inlineTables.add(node.parent);
        ranges.push(node.range);
      } else {
        ranges.push(this.lineRange(node.range));
      }
    }

    for (const table of inlineTables) {
      const lastKept = table.body.reduce(
        (last, node, index) => (removed.has(node) ? last : index),
        -1,
      );
      for (const [index, node] of table.body.entries()) {
        const nextStart = table.body[index + 1]?.range[0] ?? table.range[1];
        const comma = this.tokens.find(
          (token) =>
            token.type === "Punctuator" &&
            token.value === "," &&
            node.range[1] <= token.range[0] &&
            token.range[1] <= nextStart,
        );
        if (
          comma &&
          (removed.has(node) ||
            (index === lastKept && index < table.body.length - 1))
        ) {
          ranges.push(comma.range);
        }
      }
    }
    return ranges;
  }

  splice(edits: readonly Splice[]): string {
    const ordered = [...edits].sort(
      (left, right) =>
        left.range[0] - right.range[0] || left.range[1] - right.range[1],
    );
    // At EOF without a final newline, the separator belongs to the final block.
    let tail = this.text.length;
    if (!this.text.endsWith("\n")) {
      let lastRemoval: Splice | undefined;
      for (let index = ordered.length - 1; index >= 0; index--) {
        const edit = ordered[index];
        if (edit.replacement || edit.range[1] !== tail) break;
        lastRemoval = edit;
        tail = edit.range[0];
      }
      if (lastRemoval) {
        const index = ordered.indexOf(lastRemoval);
        const previous = ordered[index - 1];
        if (previous?.range[1] === tail) {
          ordered[index - 1] = {
            ...previous,
            replacement: previous.replacement.replace(/\r?\n$/, ""),
          };
        } else if (tail > 0 && this.text[tail - 1] === "\n") {
          const beforeSeparator =
            this.text[tail - 2] === "\r" ? tail - 2 : tail - 1;
          ordered[index] = {
            range: [beforeSeparator, lastRemoval.range[1]],
            replacement: "",
          };
        }
      }
    }

    let result = "";
    let offset = 0;
    for (const {
      range: [start, end],
      replacement,
    } of ordered) {
      if (start < offset) throw new RangeError("Overlapping TOML edits.");
      result += this.text.slice(offset, start) + replacement;
      offset = end;
    }
    return result + this.text.slice(offset);
  }
}
