/* The first-visit spotlight tour: what it says, and whether this browser has already seen it. */

const KEY = "ibos.tour.v1";

export type Spot = { id: string; /** CSS selector of the thing to highlight; null centers the card. */ target: string | null; title: string; text: string };

export const SPOTS: ReadonlyArray<Spot> = [
  { id: "welcome", target: null, title: "Welcome to InterviewBit OS", text: "This site works like a desktop. Every tool is an app that opens in its own window. Here is a quick look at the main features." },
  { id: "dock", target: ".os-desktop-dock", title: "Your dock", text: "Your apps live here. Click one to open it, and drag icons to reorder them. The next few stops are the main things to do on this site." },
  { id: "dashboard", target: '[data-dock-id="dashboard"]', title: "Dashboard", text: "Your home screen: where you left off and what to do next. Come back here whenever you're unsure where to start." },
  { id: "questions", target: '[data-dock-id="questions"]', title: "Problem Explorer", text: "Browse coding problems by topic, pattern, difficulty and company. Open one and it loads straight into the editor." },
  { id: "studio", target: '[data-dock-id="studio"]', title: "Code Studio", text: "Write your solution, run it against tests, then submit. Video solutions and the AI assistant sit beside your code." },
  { id: "roadmaps", target: '[data-dock-id="roadmaps"]', title: "Roadmaps", text: "Guided paths for Full Stack, Cloud and Machine Learning. Each stage has videos and notes, a project reviewed by AI from your GitHub link, and a test that unlocks the next stage. Find it in File → Learning if it isn't in your dock." },
  { id: "interview", target: '[data-dock-id="interview"]', title: "Mock interviews", text: "A timed, graded interview with a report at the end. There is also a Voice Interview where an AI interviewer talks to you. Both are in the File menu." },
  { id: "reports", target: '[data-dock-id="reports"]', title: "Analytics", text: "Your rating, mastery by topic, streaks and past reports. Skill DNA and Leaderboard show where you stand against others." },
  { id: "menus", target: ".os-menubar-menus", title: "The menu bar", text: "File lists every app by group. Window arranges your windows. Help reopens the full tour at any time." },
  { id: "workspace", target: ".os-menubar-workspace", title: "Workspaces", text: "Workspaces are separate desktops, so you can keep a problem on one and notes on another. Click here for Mission Control." },
  { id: "search", target: null, title: "Search everything", text: "Press Ctrl+K (⌘K on a Mac) to find apps, problems, notes and snippets from anywhere." },
  { id: "go", target: null, title: "You're ready", text: "A good first move: open Problem Explorer, solve one problem in Code Studio, then check Analytics to see it counted." },
];

export function tourSeen(storage: Pick<Storage, "getItem"> = localStorage): boolean {
  try { return storage.getItem(KEY) === "1"; } catch { return true; /* storage blocked: never nag */ }
}

export function markTourSeen(storage: Pick<Storage, "setItem"> = localStorage): void {
  try { storage.setItem(KEY, "1"); } catch { /* storage blocked */ }
}

/** Only people on their first ever visit get it; anyone who has been here before is marked as seen. */
export function shouldAutoTour(firstVisit: boolean, seen: boolean): boolean {
  return firstVisit && !seen;
}
