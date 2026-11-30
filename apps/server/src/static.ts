import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "hono";
import { getMimeType } from "hono/utils/mime";

const WEB_ROOT = fileURLToPath(new URL("../../web/dist/web/", import.meta.url));
const WEB_UNAVAILABLE_PAGE = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Agent Hub unavailable</title></head>
  <body>
    <h1>Agent Hub interface unavailable</h1>
    <p>Run <code>pnpm -F @agent-hub/web build</code>, then reload this page.</p>
  </body>
</html>`;

async function readWebFile(root: string, pathname: string) {
  try {
    const file = await realpath(resolve(root, `.${pathname}`));
    const fromRoot = relative(root, file);
    if (
      fromRoot === ".." ||
      fromRoot.startsWith(`..${sep}`) ||
      isAbsolute(fromRoot) ||
      !(await stat(file)).isFile()
    ) {
      return undefined;
    }
    return await readFile(file);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return undefined;
    }
    throw error;
  }
}

export function createWebHandler(token: string, webRoot = WEB_ROOT) {
  const escapedToken = token
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const tokenMeta = `<meta name="agent-hub-token" content="${escapedToken}">`;

  return async (c: Context): Promise<Response> => {
    const root = await realpath(webRoot).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR")
          return undefined;
        throw error;
      },
    );

    if (root !== undefined) {
      const path = c.req.path;
      if (path.toLowerCase() !== "/index.html" && path !== "/") {
        const asset = await readWebFile(root, path);
        if (asset !== undefined) {
          c.header(
            "Content-Type",
            getMimeType(path) ?? "application/octet-stream",
          );
          return c.body(asset);
        }
      }

      const index = await readWebFile(root, "/index.html");
      if (index !== undefined) {
        c.header("Cache-Control", "no-store");
        const html = index.toString("utf8");
        const withToken = /<\/head\s*>/i.test(html)
          ? html.replace(
              /<\/head\s*>/i,
              (closingHead) => `${tokenMeta}${closingHead}`,
            )
          : `${tokenMeta}${html}`;
        return c.html(withToken);
      }
    }

    c.header("Cache-Control", "no-store");
    return c.html(WEB_UNAVAILABLE_PAGE, 503);
  };
}
