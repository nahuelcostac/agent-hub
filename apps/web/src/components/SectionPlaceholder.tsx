import { Icon, type IconName } from "./Icon.js";
import { EmptyState } from "./ui/EmptyState.js";

interface SectionPlaceholderProps {
  title: string;
  emptyTitle: string;
  description: string;
  icon: IconName;
}

export function SectionPlaceholder({
  title,
  emptyTitle,
  description,
  icon,
}: SectionPlaceholderProps) {
  return (
    <>
      <h1 className="page-title">{title}</h1>
      <EmptyState
        title={emptyTitle}
        description={description}
        icon={<Icon name={icon} />}
      />
    </>
  );
}
