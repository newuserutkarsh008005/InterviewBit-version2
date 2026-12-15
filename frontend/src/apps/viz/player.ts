/* Playback position, as pure functions so the controls can be tested without a browser. */
export const SPEEDS = [0.5, 1, 2, 4] as const;
export const intervalFor = (speed: number) => Math.round(900 / speed);
export const clampStep = (index: number, count: number) => Math.max(0, Math.min(Math.max(0, count - 1), Math.trunc(index) || 0));
export type Player = { index: number; playing: boolean };
export type Action = { type: "next" } | { type: "prev" } | { type: "first" } | { type: "last" } | { type: "play" } | { type: "pause" } | { type: "toggle" } | { type: "seek"; to: number } | { type: "tick" };
export function reduce(state: Player, action: Action, count: number): Player {
  const at = (index: number, playing = false) => ({ index: clampStep(index, count), playing });
  switch (action.type) {
    case "next": return at(state.index + 1);
    case "prev": return at(state.index - 1);
    case "first": return at(0);
    case "last": return at(count - 1);
    case "seek": return at(action.to, state.playing && action.to < count - 1);
    case "pause": return { ...state, playing: false };
    case "play": return state.index >= count - 1 ? { index: 0, playing: count > 1 } : { ...state, playing: true };
    case "toggle": return reduce(state, { type: state.playing ? "pause" : "play" }, count);
    case "tick": return state.index + 1 >= count - 1 ? { index: clampStep(count - 1, count), playing: false } : { index: state.index + 1, playing: true };
  }
}
