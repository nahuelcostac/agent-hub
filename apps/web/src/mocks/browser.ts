import { API_BASE_PATH } from "@agent-hub/contracts";
import { setupWorker } from "msw/browser";
import { handlers } from "./handlers.js";

export function startMockWorker() {
  const worker = setupWorker(...handlers);
  return worker.start({
    onUnhandledRequest(request, print) {
      const url = new URL(request.url);
      if (
        url.origin === window.location.origin &&
        url.pathname.startsWith(`${API_BASE_PATH}/`)
      ) {
        print.error();
      }
    },
  });
}
