import { Suspense, useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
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

const sandboxLabels = {
  true: "sandboxOn",
  false: "sandboxOff",
  undefined: "sandboxUnknown",
} as const satisfies Record<string, MessageKey>;

export interface AppShellProps {
  sandboxMode?: boolean;
  onRefresh?: () => void;
}

function refreshPage() {
  window.location.reload();
}

export function AppShell({
  sandboxMode,
  onRefresh = refreshPage,
}: AppShellProps) {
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
                <NavLink className="nav-link" to={path}>
                  <Icon name={name} />
                  {t(name)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <header className="app-header">
        <div className="sandbox-indicator" data-active={sandboxMode}>
          {t("sandboxMode")} <span>{t(sandboxLabels[`${sandboxMode}`])}</span>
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
