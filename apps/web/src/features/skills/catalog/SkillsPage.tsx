import { SectionPlaceholder } from "../../../components/SectionPlaceholder.js";
import { t } from "../../../i18n/index.js";

export default function SkillsPage() {
  return (
    <SectionPlaceholder
      title={t("skills")}
      emptyTitle={t("skillsEmptyTitle")}
      description={t("skillsEmptyDescription")}
      icon="skills"
    />
  );
}
