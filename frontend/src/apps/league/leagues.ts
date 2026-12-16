/** The same ranges the server uses, for the legend only. The server decides every player's league. */
export const LEAGUE_RANGES = [
  { key: "bronze", name: "Bronze", min: 400, max: 1299, divisions: 3 },
  { key: "silver", name: "Silver", min: 1300, max: 1499, divisions: 3 },
  { key: "gold", name: "Gold", min: 1500, max: 1699, divisions: 3 },
  { key: "platinum", name: "Platinum", min: 1700, max: 1949, divisions: 3 },
  { key: "diamond", name: "Diamond", min: 1950, max: 2299, divisions: 3 },
  { key: "master", name: "Master", min: 2300, max: 3000, divisions: 1 }
] as const;
