import { SectionPlaceholder } from "../../../components/SectionPlaceholder.js";
import { t } from "../../../i18n/index.js";

// Placeholder route module; replaced by the issue that owns this feature.
export default function SkillInstallPage() {
  return (
    <SectionPlaceholder
      title={t("comingSoon")}
      emptyTitle={t("comingSoon")}
      description={t("comingSoonDescription")}
      icon="skills"
    />
  );
}
