import type { ReactNode } from "react";
import { Card } from "./Card.js";

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: EmptyStateProps) {
  return (
    <Card className="empty-state">
      {icon && <div className="empty-state-icon">{icon}</div>}
      <h2 className="state-title">{title}</h2>
      <p className="state-description">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}
