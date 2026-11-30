import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./routes.js";

test("renders the Agent Hub heading", () => {
  expect(renderToStaticMarkup(createElement(App))).toContain(
    "<h1>Agent Hub</h1>",
  );
});
