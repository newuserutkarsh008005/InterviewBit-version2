import { useId, type InputHTMLAttributes } from "react";
import { Icon, type IconName } from "./icons";

export function TextField({ label, note, invalid, icon, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; note?: string; invalid?: boolean; icon?: IconName }) {
  const id = useId();
  return (
    <div className="os-field" data-invalid={invalid || undefined}>
      <label htmlFor={id}>{label}</label>
      <div className="os-input-wrap">
        {icon && <Icon name={icon} />}
        <input id={id} aria-invalid={invalid || undefined} aria-describedby={note ? `${id}-note` : undefined} {...rest} />
      </div>
      {note && <p className="os-field-note" id={`${id}-note`}>{note}</p>}
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="os-switch" onClick={() => onChange(!checked)}>
      <span className="os-switch-track" aria-hidden="true"><span className="os-switch-thumb" /></span>
      {label}
    </button>
  );
}

/** Native radios underneath, so arrow keys work without custom code. */
export function SegmentedControl<T extends string>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<{ value: T; label: string }>; value: T; onChange: (next: T) => void }) {
  const name = useId();
  return (
    <div className="os-segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option.value}>
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

export const Kbd = ({ children }: { children: string }) => <kbd className="os-kbd">{children}</kbd>;
