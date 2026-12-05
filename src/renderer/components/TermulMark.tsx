/**
 * Velageist brand mark.
 *
 * Inline SVG inheriting `currentColor` so it stays crisp on both light and dark themes.
 */
export function TermulMark({
  size = 22,
  className
}: {
  size?: number
  className?: string
}): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Velageist"
      className={className}
      fill="none"
    >
      <path
        d="M10 12L28.5 52H35.5L54 12H44.5L32 40.5L19.5 12H10Z"
        fill="currentColor"
      />
      <path
        d="M32 8L36.5 18L32 28L27.5 18L32 8Z"
        fill="currentColor"
        opacity="0.55"
      />
    </svg>
  )
}
