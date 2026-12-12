export function BrandSealIcon(props?: { readonly size?: number; readonly active?: boolean }) {
  const size = props?.size ?? 16
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="3.5" width="9.5" height="11" rx="1.5" />
      <path d="M4.5 7h4.5M4.5 10h3" />
      <path d="M5 3.5V2.75A1.25 1.25 0 0 1 6.25 1.5h6.5A1.25 1.25 0 0 1 14 2.75v8.5A1.25 1.25 0 0 1 12.75 12.5H11.5" />
    </svg>
  )
}
