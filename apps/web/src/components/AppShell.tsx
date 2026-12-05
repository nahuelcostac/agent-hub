import { createContext, Suspense, useContext, useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { useHealth } from "../api/hooks/index.js";
import type { MessageKey } from "../i18n/en.js";
import { t } from "../i18n/index.js";
import { Icon } from "./Icon.js";
import { Button } from "./ui/Button.js";
import { Spinner } from "./ui/Spinner.js";

const sections = [
  { path: "/", name: "dashboard" },
  { path: "/skills", name: "skills" },
  { path: "/mcp", name: "mcp" },
  { path: "/changes", name: "changes" },
] as const;

export type SandboxStatus = "unknown" | "on" | "off";

export const SandboxStatusContext = createContext<SandboxStatus>("unknown");

const sandboxLabels = {
  unknown: "sandboxUnknown",
  on: "sandboxOn",
  off: "sandboxOff",
} as const satisfies Record<SandboxStatus, MessageKey>;

export interface AppShellProps {
  sandboxMode?: SandboxStatus;
  onRefresh?: () => void;
}

function refreshPage() {
  window.location.reload();
}

export function AppShell({
  sandboxMode,
  onRefresh = refreshPage,
}: AppShellProps) {
  const contextSandboxMode = useContext(SandboxStatusContext);
  const override =
    sandboxMode ??
    (contextSandboxMode === "unknown" ? undefined : contextSandboxMode);
  const health = useHealth(override === undefined);
  let resolvedSandboxMode = override ?? contextSandboxMode;
  if (override === undefined && health.isSuccess) {
    resolvedSandboxMode = health.data.sandbox ? "on" : "off";
  }
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (previousPath.current !== pathname) {
      main.current?.focus();
      previousPath.current = pathname;
    }
  }, [pathname]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {t("skipToContent")}
      </a>
      <aside className="app-sidebar">
        <div className="app-brand">
          <span className="brand-mark">
            <Icon name="logo" />
          </span>
          {t("appName")}
        </div>
        <nav className="app-nav" aria-label={t("navigation")}>
          <ul>
            {sections.map(({ path, name }) => (
              <li key={path}>
                <NavLink className="nav-link" end={path === "/"} to={path}>
                  <Icon name={name} />
                  {t(name)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <header className="app-header">
        <div className="sandbox-indicator" data-status={resolvedSandboxMode}>
          {t("sandboxMode")}{" "}
          <span>{t(sandboxLabels[resolvedSandboxMode])}</span>
        </div>
        <Button onClick={onRefresh} variant="secondary">
          <Icon name="refresh" />
          {t("refresh")}
        </Button>
      </header>
      <main className="app-content" id="main-content" ref={main} tabIndex={-1}>
        <Suspense fallback={<Spinner />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
