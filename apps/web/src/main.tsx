import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { App } from "./routes.js";
import "./styles.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing app root");
}

if (import.meta.env.DEV && import.meta.env.MODE === "mock") {
  const { startMockWorker } = await import("./mocks/browser.js");
  await startMockWorker();
}

const queryClient = new QueryClient();
createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>,
);
