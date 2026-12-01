import { lazy } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import { AppShell, type AppShellProps } from "./components/AppShell.js";
import { t } from "./i18n/index.js";

const DashboardPage = lazy(
  () => import("./features/dashboard/DashboardPage.js"),
);
const SkillsPage = lazy(
  () => import("./features/skills/catalog/SkillsPage.js"),
);
const McpPage = lazy(() => import("./features/mcp/list/McpPage.js"));
const SkillDetailPage = lazy(
  () => import("./features/skills/detail/SkillDetailPage.js"),
);
const SkillInstallPage = lazy(
  () => import("./features/skills/install/SkillInstallPage.js"),
);
const McpFormPage = lazy(() => import("./features/mcp/form/McpFormPage.js"));
const ChangesPage = lazy(() => import("./features/backups/ChangesPage.js"));
const PlaygroundPage = import.meta.env.DEV
  ? lazy(() => import("./features/playground/PlaygroundPage.js"))
  : undefined;

function NotFoundPage() {
  return (
    <>
      <h1 className="page-title">{t("notFound")}</h1>
      <Link className="text-link" to="/">
        {t("backToDashboard")}
      </Link>
    </>
  );
}

export function AppRoutes(props: AppShellProps) {
  return (
    <Routes>
      <Route element={<AppShell {...props} />}>
        <Route index element={<DashboardPage />} />
        <Route path="skills" element={<SkillsPage />} />
        <Route path="skills/install" element={<SkillInstallPage />} />
        <Route path="skills/:name" element={<SkillDetailPage />} />
        <Route path="mcp" element={<McpPage />} />
        <Route path="mcp/new" element={<McpFormPage />} />
        <Route path="mcp/:name/edit" element={<McpFormPage />} />
        <Route path="changes" element={<ChangesPage />} />
        {PlaygroundPage && (
          <Route path="__playground" element={<PlaygroundPage />} />
        )}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App(props: AppShellProps) {
  return (
    <BrowserRouter>
      <AppRoutes {...props} />
    </BrowserRouter>
  );
}
