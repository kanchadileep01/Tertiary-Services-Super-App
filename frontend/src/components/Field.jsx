import { useId } from 'react';

// Label + input + field-level error, wired for screen readers.
export default function Field({ label, error, hint, ...inputProps }) {
  const id = useId();
  const msgId = `${id}-msg`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={error ? 'true' : undefined} aria-describedby={error || hint ? msgId : undefined} {...inputProps} />
      {(error || hint) && (
        <p id={msgId} className={error ? 'field-error' : 'field-hint'}>{error ? error[0] || error : hint}</p>
      )}
    </div>
  );
}
