import {
  useHarnesses,
  useMcpServers,
  useSkills,
} from "../../api/hooks/index.js";
import { Icon } from "../../components/Icon.js";
import { EmptyState } from "../../components/ui/EmptyState.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { Spinner } from "../../components/ui/Spinner.js";
import { t } from "../../i18n/index.js";
import { HarnessCard } from "./HarnessCard.js";
import "./dashboard.css";

export default function DashboardPage() {
  const harnesses = useHarnesses();
  const skills = useSkills();
  const servers = useMcpServers();
  const error = harnesses.error ?? skills.error ?? servers.error;

  return (
    <>
      <h1 className="page-title">{t("dashboard")}</h1>
      {error ? (
        <ErrorState
          title={t("dashboardLoadError")}
          description={error.message}
          onRetry={() => {
            void harnesses.refetch();
            void skills.refetch();
            void servers.refetch();
          }}
        />
      ) : harnesses.data && skills.data && servers.data ? (
        harnesses.data.length === 0 ? (
          <EmptyState
            title={t("dashboardEmptyTitle")}
            description={t("dashboardEmptyDescription")}
            icon={<Icon name="dashboard" />}
          />
        ) : (
          <div className="dashboard-grid">
            {harnesses.data.map((harness) => (
              <HarnessCard
                key={harness.id}
                harness={harness}
                skills={skills.data}
                servers={servers.data}
              />
            ))}
          </div>
        )
      ) : (
        <Spinner label={t("dashboardLoading")} />
      )}
    </>
  );
}
