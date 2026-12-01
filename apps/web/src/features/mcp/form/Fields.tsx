import {
  type ComponentProps,
  type FocusEvent,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "../../../components/ui/Button.js";
import { type MessageKey, t } from "../../../i18n/index.js";
import {
  type FieldErrors,
  suggestsEnvironmentReference,
  type ValueMode,
  type ValueRow,
} from "./form-draft.js";

type TextFieldProps = ComponentProps<"input"> & {
  label: MessageKey;
  error?: MessageKey;
  hint?: MessageKey;
};

export function TextField({ label, error, hint, ...input }: TextFieldProps) {
  const id = useId();
  const description = error ?? hint;
  return (
    <div className="mcp-form-field">
      <label htmlFor={id}>{t(label)}</label>
      <input
        {...input}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={description ? `${id}-description` : undefined}
      />
      {description && (
        <p
          id={`${id}-description`}
          className={error ? "mcp-form-error" : "mcp-form-hint"}
        >
          {t(description)}
        </p>
      )}
    </div>
  );
}

interface ValueFieldsProps {
  heading: MessageKey;
  keyLabel: MessageKey;
  addLabel: MessageKey;
  removeLabel: MessageKey;
  rows: ValueRow[];
  errors: FieldErrors;
  onAdd: () => void;
  onChange: (rows: ValueRow[]) => void;
}

export function ValueFields({
  heading,
  keyLabel,
  addLabel,
  removeLabel,
  rows,
  errors,
  onAdd,
  onChange,
}: ValueFieldsProps) {
  return (
    <fieldset className="mcp-form-list">
      <legend>{t(heading)}</legend>
      {rows.map((row) => (
        <ValueEditor
          key={row.id}
          row={row}
          keyLabel={keyLabel}
          keyError={errors[`key-${row.id}`]}
          valueError={errors[`value-${row.id}`]}
          onChange={(next) =>
            onChange(rows.map((item) => (item.id === row.id ? next : item)))
          }
          onRemove={() => onChange(rows.filter((item) => item.id !== row.id))}
          removeLabel={removeLabel}
        />
      ))}
      <Button variant="secondary" onClick={onAdd}>
        {t(addLabel)}
      </Button>
    </fieldset>
  );
}

interface ValueEditorProps {
  row: ValueRow;
  keyLabel: MessageKey;
  keyError: MessageKey | undefined;
  valueError: MessageKey | undefined;
  onChange: (row: ValueRow) => void;
  onRemove: () => void;
  removeLabel: MessageKey;
}

function ValueEditor({
  row,
  keyLabel,
  keyError,
  valueError,
  onChange,
  onRemove,
  removeLabel,
}: ValueEditorProps) {
  const sourceId = useId();
  const secretControls = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  function hideWhenFocusLeaves(event: FocusEvent) {
    if (!secretControls.current?.contains(event.relatedTarget))
      setVisible(false);
  }

  function changeKey(key: string) {
    const mode =
      row.sourceChosen && row.mode !== "keep"
        ? row.mode
        : suggestsEnvironmentReference(key)
          ? "env"
          : "literal";
    onChange({
      ...row,
      key,
      mode,
      canKeep: false,
      value: mode === row.mode ? row.value : "",
    });
  }

  return (
    <div className="mcp-form-value-row">
      <TextField
        label={keyLabel}
        error={keyError}
        value={row.key}
        onChange={(event) => changeKey(event.target.value)}
      />
      <div className="mcp-form-field">
        <label htmlFor={sourceId}>{t("mcpFormValueSource")}</label>
        <select
          id={sourceId}
          value={row.mode}
          onChange={(event) => {
            const mode = event.target.value as ValueMode;
            setVisible(false);
            onChange({ ...row, mode, value: "", sourceChosen: true });
          }}
        >
          {row.canKeep && <option value="keep">{t("mcpFormKeep")}</option>}
          <option value="env">{t("mcpFormFromEnv")}</option>
          <option value="literal">{t("mcpFormValue")}</option>
        </select>
      </div>
      {row.mode === "env" && (
        <TextField
          label="mcpFormEnvReference"
          error={valueError}
          value={row.value}
          onChange={(event) =>
            onChange({ ...row, value: event.target.value, sourceChosen: true })
          }
        />
      )}
      {row.mode === "literal" && (
        <div className="mcp-form-secret" ref={secretControls}>
          <TextField
            label="mcpFormValue"
            error={valueError}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            onBlur={hideWhenFocusLeaves}
            value={row.value}
            onChange={(event) =>
              onChange({
                ...row,
                value: event.target.value,
                sourceChosen: true,
              })
            }
          />
          <Button
            variant="secondary"
            onBlur={hideWhenFocusLeaves}
            onClick={() => setVisible(!visible)}
          >
            {t(visible ? "mcpFormHide" : "mcpFormShow")}
          </Button>
        </div>
      )}
      <Button variant="secondary" onClick={onRemove}>
        {t(removeLabel)}
      </Button>
    </div>
  );
}
