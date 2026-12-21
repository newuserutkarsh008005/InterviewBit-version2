import type { IconName } from "../../ui/icons";

export type AppEntry = {
  id: string; label: string; icon: IconName; path: string; prefixes: string[];
  /** One line for search results. */
  about: string;
  /** Digit for Ctrl+Alt+Shift shortcuts. */
  key?: number;
  /** Offered only to this role. This is a convenience: the server decides what the role may do. */
  requires?: "ADMIN";
};

/* The one list of applications: windows, dock, menus and search all read it. */
export const APPS: ReadonlyArray<AppEntry> = [
  { id: "dashboard", key: 1, label: "Dashboard", icon: "workspace", path: "/", prefixes: [], about: "Where you left off" },
  { id: "questions", key: 2, label: "Problem Explorer", icon: "problems", path: "/questions", prefixes: ["/questions"], about: "Topics, patterns, filters and problem details" },
  { id: "interview", key: 3, label: "Interview", icon: "tutor", path: "/interview", prefixes: ["/interview", "/interviews"], about: "Timed, graded interviews with reports" },
  { id: "reports", key: 4, label: "Analytics", icon: "analytics", path: "/reports", prefixes: ["/reports"], about: "Rating, mastery, progress and interview reports" },
  { id: "studio", key: 5, label: "Code Studio", icon: "code", path: "/studio", prefixes: ["/studio"], about: "Editor, tests and scratchpad" },
  { id: "graph", key: 6, label: "Knowledge Graph", icon: "graph", path: "/graph", prefixes: ["/graph"], about: "Map of topics and problems" },
  { id: "notebook", key: 7, label: "Notebook", icon: "notebook", path: "/notebook", prefixes: ["/notebook"], about: "Your notes, kept in this browser" },
  { id: "snippets", key: 8, label: "Snippet Library", icon: "snippet", path: "/snippets", prefixes: ["/snippets"], about: "Reusable code, kept in this browser" },
  { id: "settings", key: 9, label: "System Settings", icon: "settings", path: "/settings", prefixes: ["/settings"], about: "Appearance, dock, data and account" },
  { id: "company", label: "Company Lab", icon: "company", path: "/company", prefixes: ["/company"], about: "Tagged problems and readiness by company" },
  { id: "leaderboard", label: "Leaderboard", icon: "leaderboard", path: "/leaderboard", prefixes: ["/leaderboard"], about: "Everyone ranked by rating, with leagues. Opt in to appear" },
  { id: "contest", label: "Contest Arena", icon: "contest", path: "/contest", prefixes: ["/contest"], about: "Competitive rounds" },
  { id: "oppe", label: "Python OPPE", icon: "contest", path: "/oppe", prefixes: ["/oppe"], about: "Timed mock of past Python OPPE papers with its own editor" },
  { id: "adaptive", label: "Adaptive Practice", icon: "practice", path: "/adaptive", prefixes: ["/adaptive"], about: "Unrated practice sessions chosen for you" },
  { id: "stress", label: "Stress Lab", icon: "stress", path: "/stress", prefixes: ["/stress"], about: "Pressure sessions and timing measures" },
  { id: "skills", label: "Skill DNA", icon: "skills", path: "/skills", prefixes: ["/skills"], about: "Mastery, accuracy, speed, strengths and a skill map" },
  { id: "twin", label: "Developer Twin", icon: "twin", path: "/twin", prefixes: ["/twin"], about: "Your habits and recurring mistakes, measured and inferred" },
  { id: "voice", label: "Voice Interview", icon: "tutor", path: "/voice", prefixes: ["/voice"], about: "Mock interview by voice: an AI interviewer asks about your resume, then watches you code. Needs a microphone or typing" },
  { id: "focus", label: "Deep Work", icon: "focus", path: "/focus", prefixes: ["/focus"], about: "A distraction-free focus session on one task" },
  { id: "visualizer", label: "Algorithm Visualizer", icon: "visualizer", path: "/visualizer", prefixes: ["/visualizer"], about: "Step through sorting, search, lists, stacks, queues and trees" },
  { id: "achievements", label: "Achievements", icon: "trophy", path: "/achievements", prefixes: ["/achievements"], about: "Streaks, milestones and progress" },
  { id: "constellation", label: "Knowledge Constellation", icon: "constellation", path: "/constellation", prefixes: ["/constellation"], about: "Topics, patterns and how they connect, with your mastery and path" },
  { id: "terminal", label: "Terminal", icon: "terminal", path: "/terminal", prefixes: ["/terminal"], about: "Commands for the desktop: open, search, practice, theme, workspaces" },
  { id: "admin", label: "Admin Console", icon: "sliders", path: "/admin", prefixes: ["/admin"], requires: "ADMIN", about: "Run the product: contests, questions, users, companies, AI and voice, announcements, failures, audit log and site analytics" },
  { id: "roadmaps", label: "Roadmaps", icon: "graph", path: "/roadmaps", prefixes: ["/roadmaps"], about: "Guided learning paths with a short test at every stage" },
  { id: "player", label: "Video Player", icon: "play", path: "/player", prefixes: ["/player"], about: "Plays a problem's video solution in its own window" },
  { id: "reader", label: "Reader", icon: "notebook", path: "/reader", prefixes: ["/reader"], about: "Shows a notes page from a roadmap in its own window" },
  { id: "monitor", label: "System Monitor", icon: "monitor", path: "/monitor", prefixes: ["/monitor"], about: "Open windows, focus, editor and run activity, service health" },
];

export const DESKTOP_PATH = "/desktop";

/** Whether this person is offered the app. Only a signed-in ADMIN is offered an admin app; the server still checks every request. */
export const canOpen = (app: AppEntry, user: { role?: string } | null | undefined) => !app.requires || (app.requires === "ADMIN" && user?.role === "ADMIN");
/** The registry as this person should see it in launchers, menus, search, the dock and the terminal. */
export const visibleApps = (user: { role?: string } | null | undefined): ReadonlyArray<AppEntry> => APPS.filter((app) => canOpen(app, user));

export function appForPath(pathname: string) {
  if (pathname === "/") return APPS[0];
  // a single problem opens in the editor, so older /questions/:slug links keep working
  if (/^\/questions\/./.test(pathname) && !pathname.startsWith("/questions/by/")) return APPS.find((app) => app.id === "studio");
  return APPS.find((app) => app.prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)));
}
