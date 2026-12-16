import type { SVGProps } from "react";

/* One family: 24px grid, 1.6 stroke, round joins. Add new glyphs here only. */
const paths = {
  workspace: "M4 5h16v11H4zM9 20h6M12 16v4",
  problems: "M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
  terminal: "M5 7l5 5-5 5M12 18h7",
  graph: "M6 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM10 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8.4 6.2l7.2 1.8M6.8 8l2.4 8M16.5 10.5l-5 6",
  notebook: "M6 3h12v18H6zM9 3v18M12 8h3M12 12h3",
  snippet: "M8 4c-2 0-2 1.5-2 4s-.5 4-2 4c1.5 0 2 1.5 2 4s0 4 2 4M16 4c2 0 2 1.5 2 4s.5 4 2 4c-1.5 0-2 1.5-2 4s0 4-2 4",
  leaderboard: "M3 20h18M4 20v-6h5v6M9.500 20V7h5v13M15 20v-9h5v9M12 3.500l.7 1.500 1.600.2-1.200 1.100.3 1.600L12 7l-1.400.9.3-1.600-1.200-1.100 1.600-.2z",
  contest: "M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 4 3.5 4.5M17 6h3c0 3-1 4-3.5 4.5M12 14v4M8 20h8",
  company: "M4 20V5h10v15M14 10h6v10M3 20h18M7 9h4M7 13h4",
  stress: "M13 3L5 13h6l-1 8 9-11h-6z",
  practice: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.5",
  analytics: "M4 4v16h16M8 15l3-4 3 2 5-7",
  tutor: "M5 5h14v11H11l-5 4v-4H5zM9 10h6",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  monitor: "M3 13h4l3-8 4 14 3-6h4",
  search: "M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500L20 20",
  bell: "M6 17V10a6 6 0 0 1 12 0v7zM4 17h16M10 20h4",
  close: "M6 6l12 12M18 6L6 18",
  minimize: "M6 12h12",
  maximize: "M6 6h12v12H6z",
  restore: "M5 9h10v10H5zM9 9V5h10v10h-4",
  check: "M5 12.500l4.5 4.5L19 7.500",
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 6l6 6-6 6",
  more: "M5 12h.5M12 12h.5M19 12h.5",
  alert: "M12 4l9 16H3zM12 10v4M12 17h.5",
  overview: "M4 5h7v6H4zM13 5h7v6h-7zM4 13h16v6H4z",
  skills: "M12 3l8 5v8l-8 5-8-5V8zM12 3v18M4 8l16 8M20 8L4 16",
  twin: "M9 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM15 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  focus: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 3v3M12 18v3M3 12h3M18 12h3",
  visualizer: "M5 20V12M10 20V6M15 20V10M20 20V4M3 20h18",
  trophy: "M8 21h8M12 17v4M7 4h10v6a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3",
  constellation: "M6 6l6 4 6-3M12 10l-4 8M12 10l5 8M6 6l2 12M17 18l1-11M6 6a1 1 0 1 0 0 .01M18 7a1 1 0 1 0 0 .01M12 10a1 1 0 1 0 0 .01M8 18a1 1 0 1 0 0 .01M17 18a1 1 0 1 0 0 .01",
  sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M13 5v4M7 15v4",
  inbox: "M4 13l3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5",
  plus: "M12 5v14M5 12h14",
  copy: "M9 9h10v11H9zM5 15V4h10",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6",
  play: "M8 5l11 7-11 7z",
  flask: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.700 3h10.600a2 2 0 0 0 1.700-3l-5-9V3M7.500 15h9",
  send: "M4 12l16-8-6 16-3-6z",
  file: "M7 3h7l4 4v14H7zM14 3v4h4",
} as const;

export type IconName = keyof typeof paths;
export const iconNames = Object.keys(paths) as IconName[];

/** Decorative by default; pass `label` when the icon carries meaning on its own. */
export function Icon({ name, label, className, ...rest }: SVGProps<SVGSVGElement> & { name: IconName; label?: string }) {
  return (
    <svg
      className={className ? `os-icon ${className}` : "os-icon"}
      viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false" {...rest}
    >
      <path d={paths[name]} />
    </svg>
  );
}
