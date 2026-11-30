import { readdirSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import ts from "typescript";

// Allow direct access in the Environment module, tests and tooling configs.
// scripts/orchestrator/ holds operator tooling (e.g. quota.mjs) that must read the real HOME by design.
// Skip generated output and installed dependencies.
const ignoredDirectories = new Set([
  ".git",
  ".sandbox",
  "coverage",
  "dist",
  "node_modules",
]);
const ignoredFiles =
  /(?:^|\/)(?:.*\.(?:test|spec|config)\.[cm]?[jt]sx?|vitest\.(?:workspace|global-setup)\.ts)$/;
const restrictedMembers = new Map([
  ["os", "homedir"],
  ["process", "env"],
]);

function* sourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    const localPath = relative(".", path);
    if (entry.isDirectory()) {
      if (
        !ignoredDirectories.has(entry.name) &&
        localPath !== "packages/core/src/environment" &&
        localPath !== "scripts/orchestrator"
      ) {
        yield* sourceFiles(path);
      }
    } else if (
      entry.isFile() &&
      /\.[cm]?[jt]sx?$/.test(path) &&
      !ignoredFiles.test(localPath)
    ) {
      yield localPath;
    }
  }
}

const failures = [];

function staticMember(node) {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return node.argumentExpression.text;
  }
}

function namespaceName(node) {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  if (
    (ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "globalThis"
  ) {
    return staticMember(node);
  }
}

for (const path of sourceFiles(".")) {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const namespaces = new Map(restrictedMembers);
  const report = (node, name) => {
    const { line, character } = source.getLineAndCharacterOfPosition(
      node.getStart(source),
    );
    failures.push(
      `${path}:${line + 1}:${character + 1}: use Environment instead of ${name}`,
    );
  };

  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const module = statement.moduleSpecifier.text.replace(/^node:/, "");
    const member = restrictedMembers.get(module);
    const clause = statement.importClause;
    if (!member || !clause || clause.isTypeOnly) {
      continue;
    }

    const { name, namedBindings } = clause;
    if (name) {
      namespaces.set(name.text, member);
    }
    if (namedBindings && ts.isNamespaceImport(namedBindings)) {
      namespaces.set(namedBindings.name.text, member);
    }
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const binding of namedBindings.elements) {
        const imported = (binding.propertyName ?? binding.name).text;
        if (!binding.isTypeOnly && imported === member) {
          report(binding, `${module}.${member}`);
        }
        if (!binding.isTypeOnly && imported === "default") {
          namespaces.set(binding.name.text, member);
        }
      }
    }
  }

  function visit(node) {
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const member = staticMember(node);
      const namespace = namespaceName(node.expression);
      if (member && namespaces.get(namespace) === member) {
        report(node, `${namespace}.${member}`);
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer
    ) {
      const namespace = namespaceName(node.initializer);
      const member = namespaces.get(namespace);
      for (const binding of node.name.elements) {
        const key = binding.propertyName ?? binding.name;
        if (
          (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) &&
          key.text === member
        ) {
          report(binding, `${namespace}.${member}`);
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "homedir"
    ) {
      report(node, "homedir()");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

if (failures.length) {
  for (const failure of failures) {
    console.error(failure);
  }
  process.exitCode = 1;
}
