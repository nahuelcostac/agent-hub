import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./routes.js";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing app root");
}

createRoot(root).render(createElement(App));
