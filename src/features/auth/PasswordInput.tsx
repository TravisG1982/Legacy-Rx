import { Eye, EyeOff } from "lucide-react";
import type { ComponentProps } from "react";

export const MIN_PASSWORD_LENGTH = 8;

type PasswordInputProps = Omit<ComponentProps<"input">, "type" | "id"> & {
  id: string;
  label: string;
  visible: boolean;
  onVisibilityChange: (visible: boolean) => void;
};

export function PasswordInput({
  id,
  label,
  visible,
  onVisibilityChange,
  disabled,
  ...inputProps
}: PasswordInputProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-password">
        <input
          {...inputProps}
          id={id}
          type={visible ? "text" : "password"}
          placeholder="••••••••"
          disabled={disabled}
        />
        <button
          type="button"
          className="auth-password-toggle"
          aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
          aria-controls={id}
          disabled={disabled}
          onClick={() => onVisibilityChange(!visible)}
        >
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
