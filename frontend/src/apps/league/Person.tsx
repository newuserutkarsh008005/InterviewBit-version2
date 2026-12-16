import type { League } from "../../services/profile.ts";

/** Up to two letters from the words that start with a letter, so a roll number in front of a name does not become the initials. */
const initials = (name: string) => {
  const words = name.trim().split(/\s+/);
  const named = words.filter((w) => /^\p{L}/u.test(w));
  return ((named.length ? named : words).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("")) || "?";
};

/** A round monogram in the league's colour. There is no picture: pictures are never shown to other people. */
export function Avatar({ name, league, size = "md" }: { name: string; league: Pick<League, "key">; size?: "md" | "lg" }) {
  return <span className="lb-avatar" data-size={size} data-league={league.key} aria-hidden>{initials(name)}</span>;
}
