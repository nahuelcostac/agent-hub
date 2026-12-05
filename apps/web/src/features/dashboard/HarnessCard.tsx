import type {
  CatalogMcpServer,
  CatalogSkill,
  HarnessInfo,
} from "@agent-hub/contracts";
import { useId } from "react";
import { Link } from "react-router";
import { Card } from "../../components/ui/Card.js";
import { t } from "../../i18n/index.js";

interface HarnessCardProps {
  harness: HarnessInfo;
  skills: CatalogSkill[];
  servers: CatalogMcpServer[];
}

export function HarnessCard({ harness, skills, servers }: HarnessCardProps) {
  const titleId = useId();
  let enabled = 0;
  let disabled = 0;

  for (const skill of skills) {
    const state = skill.harnesses[harness.id]?.state;
    if (state === "enabled") enabled++;
    if (state === "disabled") disabled++;
  }

  const serverCount = servers.filter(({ harnesses }) => {
    const state = harnesses[harness.id]?.state;
    return state === "enabled" || state === "disabled";
  }).length;

  return (
    <Card className="dashboard-card" role="region" aria-labelledby={titleId}>
      <div className="dashboard-card-header">
        <h2 id={titleId}>{harness.displayName}</h2>
        <span
          className="badge"
          data-status={harness.installed ? "enabled" : "not-installed"}
        >
          {t(harness.installed ? "dashboardDetected" : "dashboardNotDetected")}
        </span>
      </div>
      {!harness.installed && (
        <a className="text-link" href={harness.docsUrl}>
          {t("dashboardDocumentation").replace(
            "{harness}",
            harness.displayName,
          )}
        </a>
      )}
      <dl className="dashboard-details">
        <div>
          <dt>{t("dashboardVersion")}</dt>
          <dd>{harness.version ?? t("dashboardUnknownVersion")}</dd>
        </div>
        <div>
          <dt>{t("dashboardConfigPath")}</dt>
          <dd>
            <code>{harness.configRoot}</code>
          </dd>
        </div>
      </dl>
      <dl className="dashboard-counts">
        <div>
          <dt>{t("dashboardEnabledSkills")}</dt>
          <dd>{enabled}</dd>
        </div>
        <div>
          <dt>{t("dashboardDisabledSkills")}</dt>
          <dd>{disabled}</dd>
        </div>
        <div>
          <dt>{t("dashboardMcpServers")}</dt>
          <dd>{serverCount}</dd>
        </div>
      </dl>
      {harness.diagnostics.length > 0 && (
        <div className="dashboard-warnings">
          <h3>{t("dashboardWarnings")}</h3>
          <ul>
            {harness.diagnostics.map(({ code, message, path }, index) => (
              <li key={JSON.stringify([code, message, path, index])}>
                {message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="dashboard-shortcuts">
        <Link className="text-link" to="/skills">
          {t("skills")}
        </Link>
        <Link className="text-link" to="/mcp">
          {t("mcp")}
        </Link>
      </div>
    </Card>
  );
}
