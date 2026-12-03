import React, { useId } from 'react';

/**
 * Compact, accessible on/off control (a native checkbox with role="switch"),
 * styled like the sign-in "Remember me" toggle. The whole row is the tap target.
 */
export default function Switch({
  checked,
  onChange,
  label,
  description,
  status,
  tone = 'accent',
  disabled = false,
  busy = false,
  className = '',
  ...rest
}) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const statusId = status ? `${id}-status` : undefined;
  return (
    <label
      className={`switch-row switch-row--${tone} ${checked ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
      htmlFor={id}
    >
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch-input"
        checked={checked}
        disabled={disabled}
        aria-checked={checked}
        aria-busy={busy || undefined}
        aria-describedby={[descriptionId, statusId].filter(Boolean).join(' ') || undefined}
        onChange={(event) => onChange(event.target.checked)}
        {...rest}
      />
      <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
      <span className="switch-text">
        <span className="switch-label">{label}</span>
        {description && <span className="switch-description" id={descriptionId}>{description}</span>}
      </span>
      {status && <span className="switch-status" id={statusId}>{status}</span>}
    </label>
  );
}
