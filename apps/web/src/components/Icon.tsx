const paths = {
  logo: "M4 5h16v14H4z M8 10l2 2-2 2m5 0h3",
  dashboard: "M3.5 3.5h7v7h-7z m10 0h7v7h-7z m-10 10h7v7h-7z m10 0h7v7h-7z",
  skills:
    "M12 3.5 3.5 8 12 12.5 20.5 8 12 3.5z M3.5 12l8.5 4.5 8.5-4.5 M3.5 16l8.5 4.5 8.5-4.5",
  mcp: "M9 3.5v5m6-5v5m-8 0h10v3a5 5 0 0 1-10 0z m5 8v4m-7-12h14",
  changes: "M3.5 8h17v12h-17z M3 4h18v4H3z m7 8h4",
  refresh:
    "M20 5v5h-5m5-.5a8 8 0 0 0-13.3-3.1L4 9m0 10v-5h5m-5 .5a8 8 0 0 0 13.3 3.1L20 15",
  error: "M12 8v4m0 4h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
};

export type IconName = keyof typeof paths;

export function Icon({
  name,
  className,
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className ? `icon ${className}` : "icon"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
