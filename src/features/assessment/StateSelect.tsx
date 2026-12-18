export function StateSelect({
  id,
  label,
  states,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  states: readonly string[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <div className="field" data-field="state">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={error ? "invalid" : undefined}
        aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : undefined}
      >
        <option value="">Select your state</option>
        {states.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
      {error && (
        <div id={id + "-error"} className="field-error">
          {error}
        </div>
      )}
    </div>
  );
}
