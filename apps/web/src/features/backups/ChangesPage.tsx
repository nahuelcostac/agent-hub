import { SectionPlaceholder } from "../../components/SectionPlaceholder.js";
import { t } from "../../i18n/index.js";

export default function ChangesPage() {
  return (
    <SectionPlaceholder
      title={t("changes")}
      emptyTitle={t("changesEmptyTitle")}
      description={t("changesEmptyDescription")}
      icon="changes"
    />
  );
}
