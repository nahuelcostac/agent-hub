import { SectionPlaceholder } from "../../../components/SectionPlaceholder.js";
import { t } from "../../../i18n/index.js";

export default function McpPage() {
  return (
    <SectionPlaceholder
      title={t("mcp")}
      emptyTitle={t("mcpEmptyTitle")}
      description={t("mcpEmptyDescription")}
      icon="mcp"
    />
  );
}
