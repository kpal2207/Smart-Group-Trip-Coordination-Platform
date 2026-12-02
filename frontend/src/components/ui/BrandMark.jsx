/** ConvoySync mark: two vehicles on one route. */
export default function BrandMark({ size = 30 }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62} fill="none" stroke="currentColor"
        strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19c4-1 5-5 8-7s6-2 8-7" />
        <circle cx="6.5" cy="17.5" r="2" fill="currentColor" stroke="none" />
        <circle cx="16.5" cy="8.5" r="2" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}
