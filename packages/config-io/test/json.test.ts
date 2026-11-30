import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { editJson, parseJsonStrict, readJsonPath } from "../src/index.js";

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

describe("editJson", () => {
  test("matches the golden file for a single nested change in a large Claude state file", () => {
    const input = fixture("claude-state.input.txt");
    const expected = fixture("claude-state.expected.txt");
    const url = "https://after.example.invalid/mcp";
    expect(input.split("\n").length).toBeGreaterThan(2000);
    expect(
      editJson(input, [
        {
          path: ["mcpServers", "x", "url"],
          value: url,
        },
      ]),
    ).toBe(expected);
    expect(
      editJson(input, [
        {
          path: ["mcpServers", "x"],
          value: { type: "http", url, timeout: 1500 },
        },
      ]),
    ).toBe(expected);
  });

  test.each([
    ["claude-state.input.txt", "  ", "\n"],
    ["claude-four-spaces.txt", "    ", "\r\n"],
    ["claude-tabs.txt", "\t", "\n"],
  ])(
    "preserves the formatting of %s across an add and delete",
    (name, indent, eol) => {
      const input = fixture(name).replaceAll("\n", eol);
      const path = ["mcpServers", "added"];
      const value = { type: "stdio", command: "mock-command" };
      const added = editJson(input, [{ path, value }]);

      const closingLine = `${indent.repeat(2)}}${eol}${indent}},${eol}`;
      const insertion = [
        ",",
        `${indent.repeat(2)}"added": {`,
        `${indent.repeat(3)}"type": "stdio",`,
        `${indent.repeat(3)}"command": "mock-command"`,
        `${indent.repeat(2)}}`,
      ].join(eol);
      const serversStart = input.indexOf(`${eol}${indent}"mcpServers": {`);
      const insertionOffset =
        input.indexOf(closingLine, serversStart) + indent.repeat(2).length + 1;
      expect(added).toBe(
        input.slice(0, insertionOffset) +
          insertion +
          input.slice(insertionOffset),
      );
      if (typeof added !== "string") throw new Error("Expected JSON text.");
      expect(editJson(added, [{ path, value: undefined }])).toBe(input);
    },
  );

  test("edits and reads literal keys with spaces, dots and quotes", () => {
    const project = '/Users/example/Work/Release 1.0/project "demo"';
    const input = JSON.stringify({
      projects: { [project]: { enabled: true } },
    });
    const path = ["projects", project, "enabled"];
    const edited = editJson(input, [{ path, value: false }]);

    expect(edited).toBe(input.replace("true", "false"));
    if (typeof edited !== "string") throw new Error("Expected JSON text.");
    expect(readJsonPath(edited, path)).toEqual({ value: false });
  });

  test.each(["{}", "{ }", "{\n}", '{"a":1}'])(
    "round-trips an insertion in %j",
    (input) => {
      const path = ["new"];
      const added = editJson(input, [{ path, value: { example: 1 } }]);
      if (typeof added !== "string") throw new Error("Expected JSON text.");
      expect(editJson(added, [{ path, value: undefined }])).toBe(input);
    },
  );

  test("preserves neighboring spacing when it deletes a first property or an array item", () => {
    const input = '{\n  "drop": -1,\n  "keep" : [1, 2, 3]\n}';
    expect(
      editJson(input, [
        { path: ["drop"], value: undefined },
        { path: ["keep", 0], value: undefined },
        { path: ["keep", 1], value: undefined },
        { path: ["keep", 1], value: "tail" },
        { path: ["missing", "nested"], value: undefined },
      ]),
    ).toBe('{\n  "keep" : [2,"tail"]\n}');
  });

  test.each([undefined, "", " \t\r\n"])(
    "treats blank or missing input %j as an empty object",
    (input) => {
      expect(parseJsonStrict(input)).toEqual({ value: {} });
      expect(editJson(input, [])).toBe("{}");
      expect(
        editJson(input, [{ path: ["nested", 0, "key"], value: true }]),
      ).toBe('{"nested": [{"key":true}]}');
    },
  );

  test("returns a safe diagnostic after a failed edit in a batch", () => {
    const input = '{"example":"fixture-only-value"}';
    const failure = {
      code: "JSON_EDIT_FAILED",
      severity: "error",
      message: "Could not apply the JSON edit.",
    };
    expect(
      editJson(input, [
        { path: ["first"], value: 1 },
        { path: ["example", "not-an-object"], value: 2 },
      ]),
    ).toEqual(failure);
    expect(editJson(input, [{ path: ["missing", 2], value: true }])).toEqual(
      failure,
    );
    expect(editJson(input, [{ path: ["example"], value: Symbol() }])).toEqual(
      failure,
    );
    expect(
      editJson('{"same":1,"same":2}', [{ path: ["same"], value: 3 }]),
    ).toEqual(failure);
  });
});

describe("strict JSON reads", () => {
  test.each([
    '{"example":"fixture-only-value",}',
    '{"example":"fixture-only-value" /* invalid */}',
    '{"example":"fixture-only-value"} {}',
    '{"example":01}',
  ])("rejects invalid JSON without echoing source", (input) => {
    const diagnostic = {
      code: "JSON_INVALID",
      severity: "error",
      message: "Invalid JSON.",
    };
    expect(parseJsonStrict(input)).toEqual(diagnostic);
    expect(readJsonPath(input, ["example"])).toEqual(diagnostic);
    expect(editJson(input, [{ path: ["example"], value: 1 }])).toEqual(
      diagnostic,
    );
  });

  test("reads only own keys and uses numbers for array indices", () => {
    const input = '{"__proto__":{"value":false},"array":[null]}';
    expect(readJsonPath(input, ["constructor"])).toEqual({ value: undefined });
    expect(readJsonPath(input, ["__proto__", "value"])).toEqual({
      value: false,
    });
    expect(readJsonPath(input, ["array", "0"])).toEqual({ value: undefined });
    expect(readJsonPath(input, ["array", 0])).toEqual({ value: null });
  });
});
