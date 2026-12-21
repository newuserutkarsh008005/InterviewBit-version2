import { APPS, type AppEntry } from "../desktop/apps.ts";
import { categorize } from "../menubar/menus.ts";

/*
 * The site tour. Which apps exist, their names, icons and categories come from the app registry and the File menu's categories;
 * only the plain-language explanation of each app is written here. A test fails if an app has no explanation.
 */

/** What each app is for, and a first thing to try. Written for someone who has never seen the site. */
export const APP_GUIDE: Readonly<Record<string, { what: string; tryIt: string }>> = {
  dashboard: { what: "Your home screen: where you left off and what to do next.", tryIt: "Pick up your last problem or start something new." },
  reports: { what: "Your rating, mastery, progress and past interview reports in one place.", tryIt: "Open a finished interview to see how it was graded." },
  oppe: { what: "A timed mock of past Python OPPE papers, with its own editor. Sample cases show while you work; submitting also checks hidden cases and scores you.", tryIt: "Pick a paper and a time limit, press Start, and submit your first question." },
  roadmaps: { what: "Guided learning paths. Each stage lists what to learn, videos and notes, optional projects, and a short test. Pass the test to open the next stage.", tryIt: "Start a roadmap, study the first stage, then take its test." },
  reader: { what: "Shows a notes page from a roadmap beside your work. A few sites refuse to be shown inside another page; the Open in browser button is always at the top.", tryIt: "Open a roadmap stage and press a notes link." },
  player: { what: "Plays a problem's video solution in its own window, so you can keep the code beside it.", tryIt: "Open a problem, choose Video solution and press the card." },
  monitor: { what: "Shows your open windows, recent editor and run activity, and whether the services behind the site are healthy.", tryIt: "Check it if something seems slow or a run fails." },
  questions: { what: "Browse problems by topic, pattern and difficulty, with filters and a details page for each.", tryIt: "Filter by a topic you want to practice and open a problem." },
  studio: { what: "The code editor. Write a solution, run it against tests and use a scratchpad.", tryIt: "Open a problem here, run the tests, then submit." },
  terminal: { what: "A command line for the desktop: open apps, search, start practice, change theme and manage workspaces.", tryIt: "Type `open notebook`, or `help` to see every command." },
  visualizer: { what: "Step through sorting, searching, lists, stacks, queues and trees to see how an algorithm works.", tryIt: "Pick an algorithm and step through it one move at a time." },
  graph: { what: "A map of topics and problems and how they relate.", tryIt: "Click a topic to see the problems around it." },
  constellation: { what: "Topics and patterns and how they connect, shown with your mastery and a suggested path.", tryIt: "Find a weak spot and follow the path out of it." },
  notebook: { what: "Your own notes. They are kept in this browser, not on a server.", tryIt: "Write down the idea behind a solution you just learned." },
  snippets: { what: "A library of reusable code you save yourself. Kept in this browser.", tryIt: "Save a helper you keep retyping." },
  adaptive: { what: "Unrated practice sessions chosen for you from what you have and haven't mastered.", tryIt: "Start a session; it does not change your rating." },
  interview: { what: "A timed, graded mock interview with a report at the end.", tryIt: "Start one when you're ready to be measured." },
  voice: { what: "A mock interview by voice. An AI interviewer asks about your resume, then watches you code. You can talk or type.", tryIt: "Allow the microphone if you want to speak, or just type your answers." },
  company: { what: "Problems tagged by company, with your readiness for each.", tryIt: "Choose a company you are applying to." },
  leaderboard: { what: "The public ranking by rating, with leagues from Bronze to Master.", tryIt: "See your league and how far you are from the next division." },
  contest: { what: "Competitive rounds against the clock.", tryIt: "Look at the next round and what it covers." },
  skills: { what: "Your mastery, accuracy and speed by topic, with strengths and a skill map.", tryIt: "See which topics are slowing you down." },
  twin: { what: "Your habits and recurring mistakes, split into what is measured and what is inferred.", tryIt: "Read the repeated mistakes and pick one to fix." },
  stress: { what: "Practice under pressure, with measures of how timing affects you.", tryIt: "Run a short session and compare how you did under pressure." },
  focus: { what: "A distraction-free session on one task.", tryIt: "Choose one problem and a length of time." },
  achievements: { what: "Streaks, milestones and progress.", tryIt: "Check what you are close to unlocking." },
  settings: { what: "Appearance, the dock, your data, privacy and your account.", tryIt: "Change the theme or the dock position." },
  admin: { what: "For administrators only: contests, questions, users, companies, AI and voice, announcements, failures, the audit log and site analytics.", tryIt: "Open the audit log to see what has changed and who changed it." },
};

export type TourApp = { app: AppEntry; what: string; tryIt: string };
export type TourStep =
  | { kind: "welcome"; title: string; points: string[] }
  | { kind: "desktop"; title: string; points: string[] }
  | { kind: "apps"; title: string; blurb: string; apps: TourApp[] }
  | { kind: "finish"; title: string; points: string[] };

const BLURBS: Record<string, string> = {
  Workspace: "Where you start, and where you check on how things are going.",
  Coding: "Find a problem, write the solution and understand the algorithm.",
  Learning: "Understand how topics connect, keep notes and practice what you're weakest at.",
  "Interviews & Career": "Practice the real thing: timed interviews, voice interviews and company-specific work.",
  "Intelligence & Performance": "Measurements of how you are doing, and tools to improve it.",
  System: "Make the site yours.",
  More: "Other apps.",
};

export function buildTour(apps: ReadonlyArray<AppEntry> = APPS): TourStep[] {
  const fallback = { what: "", tryIt: "" };
  return [
    { kind: "welcome", title: "Welcome to InterviewBit OS", points: [
      "This site works like a desktop. Each tool is an app that opens in its own window.",
      "This tour walks through every app, grouped the way they are in the File menu. Use Next and Back, or jump to any part from the list.",
      "You can leave at any time and reopen it from Help.",
    ] },
    { kind: "desktop", title: "Getting around the desktop", points: [
      "The menu bar at the top has File (open any app, grouped), Window (arrange windows and switch between the ones that are open), View, Workspace and Help.",
      "The dock holds your pinned apps. Drag icons to reorder them, and right-click or touch and hold one for more options.",
      "Drag a window by its title bar. Drop it on a side to fill half the screen, in a corner for a quarter, or at the top to maximize.",
      "Workspaces are separate desktops. Mission Control shows them all, and you can move a window between them from the Workspace menu.",
      "Everything is also reachable by keyboard. Type `shortcuts` in the Terminal, or search for \"keyboard shortcuts\", to see the full list.",
    ] },
    ...categorize(apps, true).map((c): TourStep => ({
      kind: "apps", title: c.label, blurb: BLURBS[c.label] ?? "",
      apps: c.apps.map((app) => ({ app, ...(APP_GUIDE[app.id] ?? { ...fallback, what: app.about }) })),
    })),
    { kind: "finish", title: "You're set", points: [
      "A good first path: open Problem Explorer, solve a problem in Code Studio, then check Analytics to see it counted.",
      "When you feel ready, try an Interview or a Voice Interview.",
      "Reopen this tour any time from Help.",
    ] },
  ];
}

/** Steps worth jumping to from the contents list, with their position. */
export const outline = (steps: TourStep[]) => steps.map((s, index) => ({ index, title: s.title }));
