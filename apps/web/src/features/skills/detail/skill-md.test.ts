import { describe, expect, test } from "vitest";
import {
  parseSkillDocument,
  safeExternalHttpUrl,
  safeUrlTransform,
} from "./skill-md.js";

describe("parseSkillDocument", () => {
  test("extracts YAML frontmatter and markdown body with BOM and CRLF", () => {
    const doc = parseSkillDocument(
      "\uFEFF---\r\nname: demo\r\ntags:\r\n  - git\r\n  - cli\r\n---\r\n\r\n# Hello\r\n",
    );
    expect(doc.hasFrontmatter).toBe(true);
    expect(doc.frontmatterInvalid).toBe(false);
    expect(doc.frontmatter).toEqual([
      ["name", "demo"],
      ["tags", ["git", "cli"]],
    ]);
    expect(doc.body).toBe("\n# Hello\n");
  });

  test("handles empty frontmatter and missing frontmatter", () => {
    const empty = parseSkillDocument("---\n---\nBody");
    expect(empty).toEqual({
      frontmatter: [],
      body: "Body",
      hasFrontmatter: true,
      frontmatterInvalid: false,
    });

    const plain = parseSkillDocument("# Title\n\n---\n\nText");
    expect(plain).toEqual({
      frontmatter: [],
      body: "# Title\n\n---\n\nText",
      hasFrontmatter: false,
      frontmatterInvalid: false,
    });
  });

  test("marks non-mapping YAML frontmatter as invalid without throwing", () => {
    const listFm = parseSkillDocument("---\n- a\n- b\n---\n# Heading");
    expect(listFm.frontmatterInvalid).toBe(true);
    expect(listFm.frontmatter).toEqual([]);
    expect(listFm.body).toBe("# Heading");
  });
});

describe("safeUrlTransform", () => {
  test("allows http, https, mailto and relative URLs", () => {
    expect(safeUrlTransform("https://example.com/path?a=1#top")).toBe(
      "https://example.com/path?a=1#top",
    );
    expect(safeUrlTransform("http://example.com")).toBe("http://example.com");
    expect(safeUrlTransform("mailto:user@example.com")).toBe(
      "mailto:user@example.com",
    );
    expect(safeUrlTransform("./references/guide.md")).toBe(
      "./references/guide.md",
    );
    expect(safeUrlTransform("#section")).toBe("#section");
  });

  test("neutralizes dangerous and protocol-relative URLs", () => {
    expect(safeUrlTransform("javascript:alert(1)")).toBe("");
    expect(safeUrlTransform("  JAVASCRIPT:alert(1) ")).toBe("");
    expect(safeUrlTransform("java\tscript:alert(1)")).toBe("");
    expect(safeUrlTransform("java\nscript:alert(1)")).toBe("");
    expect(safeUrlTransform("vbscript:msgbox(1)")).toBe("");
    expect(safeUrlTransform("data:text/html,<script>alert(1)</script>")).toBe(
      "",
    );
    expect(safeUrlTransform("//evil.example/path")).toBe("");
  });
});

describe("safeExternalHttpUrl", () => {
  test("accepts only valid http and https URLs", () => {
    expect(safeExternalHttpUrl("https://github.com/org/repo")).toBe(
      "https://github.com/org/repo",
    );
    expect(safeExternalHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalHttpUrl("not a url")).toBeNull();
  });
});
