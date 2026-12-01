import { t } from "../../i18n/index.js";
import { Icon } from "../Icon.js";
import { Button } from "./Button.js";
import { Card } from "./Card.js";

export interface ErrorStateProps {
  title: string;
  description: string;
  onRetry?: () => void;
}

export function ErrorState({ title, description, onRetry }: ErrorStateProps) {
  return (
    <Card className="error-state">
      <div role="alert" className="flex items-start gap-3">
        <Icon name="error" className="error-icon" />
        <div>
          <h2 className="state-title">{title}</h2>
          <p className="state-description">{description}</p>
        </div>
      </div>
      {onRetry && (
        <Button className="mt-4" variant="secondary" onClick={onRetry}>
          {t("retry")}
        </Button>
      )}
    </Card>
  );
}
