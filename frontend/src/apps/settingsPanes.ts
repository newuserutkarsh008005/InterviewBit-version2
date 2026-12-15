/** The Settings panes. Kept apart from Settings.tsx so the desktop can list them without loading the whole app. */
export const PANES = [
  { value: "profile", label: "Profile" }, { value: "appearance", label: "Appearance" }, { value: "wallpaper", label: "Wallpaper" },
  { value: "editor", label: "Editor" }, { value: "dock", label: "Dock" }, { value: "data", label: "Data" }, { value: "privacy", label: "Privacy" }, { value: "account", label: "Account" },
];
export const PANE_IDS = PANES.map((pane) => pane.value);
