import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { describe, expect, test } from "vitest";
import { editToml, parseToml, type TomlOperation } from "../src/index.js";

function fixture(name: string): string {
  return readFileSync(
    new URL(`fixtures/${name}.toml`, import.meta.url),
    "utf8",
  );
}

function edit(source: string, ...operations: TomlOperation[]): string {
  const output = editToml(source, operations);
  if (typeof output !== "string") throw new Error(output.message);
  expect(() => parse(output)).not.toThrow();
  return output;
}

const skill = { name: "fake.extra", enabled: false };
const skillPath = ["skills", "config"];
const appendSkill: TomlOperation = {
  op: "appendArrayTable",
  path: skillPath,
  value: skill,
};
const removeSkill: TomlOperation = {
  op: "removeArrayTableWhere",
  path: skillPath,
  predicate: (entry) => entry.name === skill.name,
};

describe("parseToml", () => {
  test("returns the value with quoted keys and lossless integers", () => {
    expect(parseToml('["a.b"]\nvalue = 9223372036854775807\n')).toEqual({
      value: { "a.b": { value: 9223372036854775807n } },
    });
  });

  test("reports a safe diagnostic for invalid input", () => {
    const broken = '[mcp_servers.a]\nsecret = "example-sensitive-value';
    const diagnostic = parseToml(broken);
    expect(diagnostic).toEqual({
      code: "TOML_INVALID",
      severity: "error",
      message: expect.stringMatching(/line 2, column \d+/),
    });
    expect(JSON.stringify(diagnostic)).not.toContain("example-sensitive-value");
    expect(editToml(broken, [appendSkill])).toEqual(diagnostic);
  });
});

describe("editToml", () => {
  test("adds an MCP server with a subtable and removes it byte for byte", () => {
    const before = fixture("withComments");
    const path = ["mcp_servers", "x"];
    const added = edit(before, {
      op: "setTable",
      path,
      value: { command: "fake-extra", env: { REGION: "example" } },
    });
    expect(added).toBe(fixture("withComments.addedServer"));
    expect(edit(added, { op: "deleteTable", path })).toBe(before);
  });

  test("deletes an existing MCP server and its env subtable", () => {
    const source = fixture("withComments");
    expect(
      edit(source, { op: "deleteTable", path: ["mcp_servers", "a"] }),
    ).toBe(fixture("withComments.removedServer"));
  });

  test("replaces the table and its children while keeping surrounding comments", () => {
    const source = [
      "# MCP definition",
      '[mcp_servers."fake.a"]  # Keep header spelling.',
      "command = 'old'",
      "[features]",
      "enabled = true # Unrelated.",
      '[mcp_servers."fake.a".env]',
      'OLD = "example"',
      "[projects.'/tmp/other']",
      "trust_level = 'trusted'",
      "",
    ].join("\n");
    const path = ["mcp_servers", "fake.a"];
    const output = edit(source, {
      op: "setTable",
      path,
      value: { command: "fake-new", env: { NEW: "example" } },
    });
    expect(output).toBe(
      [
        "# MCP definition",
        '[mcp_servers."fake.a"]  # Keep header spelling.',
        'command = "fake-new"',
        '[mcp_servers."fake.a".env]',
        'NEW = "example"',
        "[features]",
        "enabled = true # Unrelated.",
        "[projects.'/tmp/other']",
        "trust_level = 'trusted'",
        "",
      ].join("\n"),
    );
  });

  test("merges subtables and inline tables without changing unknown keys or their formatting", () => {
    const source = fixture("withComments");
    const output = edit(
      source,
      {
        op: "mergeTable",
        path: ["mcp_servers", "a"],
        value: { env: { LOG_LEVEL: "warn" } },
      },
      {
        op: "mergeTable",
        path: ["mcp_servers", "inline.example"],
        value: { env: { REGION: "next", ADDED: "example" } },
      },
    );
    expect(output).toBe(
      source
        .replace("LOG_LEVEL = 'debug'", 'LOG_LEVEL = "warn"')
        .replace(
          'REGION = "example", FLAG',
          'ADDED = "example", REGION = "next", FLAG',
        ),
    );
  });

  test("changes a quoted project key by editing only the value", () => {
    const source = fixture("withComments");
    const path = ["projects", "/Users/someone/path with spaces", "trust_level"];
    expect(edit(source, { op: "setKey", path, value: "untrusted" })).toBe(
      source.replace('trust_level = "trusted"', 'trust_level = "untrusted"'),
    );
    expect(edit(source, { op: "setKey", path, value: "trusted" })).toBe(source);
  });

  test("keeps the formatting and comment of an unchanged array", () => {
    const source = fixture("withComments");
    expect(
      edit(source, {
        op: "setKey",
        path: ["mcp_servers", "a", "args"],
        value: ["--stdio", "--quiet"],
      }),
    ).toBe(source);
  });

  test("quotes new keys with dots, spaces, double quotes and backslashes", () => {
    const key = 'service." /\\lab';
    const path = ["mcp_servers", key];
    const output = edit(
      "",
      { op: "setTable", path, value: { enabled: false } },
      { op: "setKey", path: [...path, "some.key"], value: { 'a"b': 1 } },
    );
    expect(output).toContain(`[mcp_servers.${JSON.stringify(key)}]`);
    expect(parse(output)).toEqual({
      mcp_servers: { [key]: { enabled: false, "some.key": { 'a"b': 1 } } },
    });
  });

  test("updates a dotted declaration and removes only its inline subtable", () => {
    const source =
      '[a]\n"x.y" . child = { left = 1, keep = true, right = 2 } # keep\n';
    const path = ["a", "x.y", "child"];
    const output = edit(
      source,
      { op: "setTable", path: [...path, "left"], value: { nested: 3 } },
      { op: "setTable", path: [...path, "right"], value: { nested: 4 } },
      { op: "deleteTable", path: [...path, "left"] },
      { op: "deleteTable", path: [...path, "right"] },
    );
    expect(output).toBe('[a]\n"x.y" . child = {  keep = true  } # keep\n');
  });

  test("inserts keys using the original indentation and newline style", () => {
    const source =
      "\uFEFF[a]\r\n  value = 1 # Preserve spacing.\r\n# Next table.\r\n[b]\r\nx = 1";
    expect(
      edit(source, { op: "setKey", path: ["a", "enabled"], value: false }),
    ).toBe(
      source.replace("# Next table.", "  enabled = false\r\n# Next table."),
    );
  });

  test.each(["withComments", "withoutFinalNewline"])(
    "appends and removes a skill byte for byte in %s",
    (name) => {
      const source = fixture(name);
      const before = parse(source).skills;
      const appended = edit(source, appendSkill);
      expect(appended.startsWith(source)).toBe(true);
      expect(parse(appended).skills).toEqual({
        config: [...(before as { config: unknown[] }).config, skill],
      });
      expect(appended.endsWith("\n")).toBe(source.endsWith("\n"));
      expect(edit(appended, removeSkill)).toBe(source);
    },
  );

  test.each([
    "",
    "# Just a comment",
    "[skills]\r\nother = true\r\n",
    "model = 'example'  ",
  ])("creates and removes the first skill entry in %j", (source) => {
    expect(edit(edit(source, appendSkill), removeSkill)).toBe(source);
  });

  test("removes each matching array entry with its nested sections", () => {
    const source = [
      "[[skills.config]]",
      'name = "fake.extra"',
      "[skills.config.settings]",
      "active = false",
      "",
      "# Keep this independent table.",
      "[features]",
      "enabled = true",
      "[[skills.config.settings.more]]",
      "option = 1",
      "",
      "[[skills.config]]",
      'name = "keep"',
      "[skills.config.settings]",
      "active = true",
      "",
      "[[skills.config]]",
      'name = "fake.extra"',
    ].join("\r\n");
    const output = edit(source, removeSkill);
    expect(output).toBe(
      [
        "",
        "# Keep this independent table.",
        "[features]",
        "enabled = true",
        "",
        "[[skills.config]]",
        'name = "keep"',
        "[skills.config.settings]",
        "active = true",
        "",
      ].join("\r\n"),
    );
    expect(parse(output).skills).toEqual({
      config: [{ name: "keep", settings: { active: true } }],
    });
  });

  test("keeps a multiline value containing header-like text when deleting another table", () => {
    const source =
      'title = """\n[mcp_servers.fake]\ntext\n"""\n[mcp_servers.fake]\nkey = true';
    expect(
      edit(source, { op: "deleteTable", path: ["mcp_servers", "fake"] }),
    ).toBe('title = """\n[mcp_servers.fake]\ntext\n"""');
  });

  test("replaces rows at EOF without adding a final newline", () => {
    expect(
      edit('[a]\r\ncommand = "old"', {
        op: "setTable",
        path: ["a"],
        value: { command: "new" },
      }),
    ).toBe('[a]\r\ncommand = "new"');
  });

  test("does not expose edits when a later operation conflicts with the document", () => {
    const source = "[skills]\nconfig = [] # Keep this declaration.\n";
    expect(
      editToml(source, [
        { op: "setKey", path: ["model"], value: "example" },
        appendSkill,
      ]),
    ).toMatchObject({
      code: "TOML_EDIT_FAILED",
      severity: "error",
    });
    expect(edit(source, { op: "deleteTable", path: ["absent"] })).toBe(source);
    expect(edit(source, { ...removeSkill, path: ["absent"] })).toBe(source);
  });
});
