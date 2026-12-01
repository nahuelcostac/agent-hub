import { SectionPlaceholder } from "../../components/SectionPlaceholder.js";
import { t } from "../../i18n/index.js";

export default function DashboardPage() {
  return (
    <SectionPlaceholder
      title={t("dashboard")}
      emptyTitle={t("dashboardEmptyTitle")}
      description={t("dashboardEmptyDescription")}
      icon="dashboard"
    />
  );
}
