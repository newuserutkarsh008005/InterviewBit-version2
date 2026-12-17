import type { Answer, ItemType } from "../../services/modes.ts";
import { choose, letter } from "./logic.ts";

/** One question and its answer control. `correct` is given only once the answer may be shown. */
export function Question({ id, type, prompt, passage, options, value, correct, disabled, onChange }: {
  id: string; type: ItemType; prompt: string; passage: string | null; options: string[];
  value: Answer | null; correct?: Answer; disabled?: boolean; onChange?: (answer: Answer) => void;
}) {
  const picked = Array.isArray(value) ? value : [];
  return (
    <div className="modes-question">
      {passage && <div className="modes-passage" tabIndex={0}>{passage}</div>}
      <p className="modes-prompt" id={`q-${id}`}>{prompt}</p>
      {type === "NUMERIC" ? (
        <label className="modes-numeric">Your answer
          <input inputMode="decimal" value={typeof value === "string" ? value : ""} maxLength={40} disabled={disabled} onChange={(e) => onChange?.(e.target.value)} />
        </label>
      ) : (
        <fieldset className="modes-options" aria-labelledby={`q-${id}`} disabled={disabled}>
          {type === "MULTI_CHOICE" && <legend className="app-muted">Choose all that apply</legend>}
          {options.map((option, i) => {
            const right = Array.isArray(correct) ? correct.includes(i) : null;
            const state = right === null ? undefined : right ? "right" : picked.includes(i) ? "wrong" : undefined;
            return (
              <label key={i} data-state={state} data-picked={picked.includes(i) || undefined}>
                <input type={type === "MULTI_CHOICE" ? "checkbox" : "radio"} name={`a-${id}`} checked={picked.includes(i)} onChange={() => onChange?.(choose(type, value, i))} />
                <b>{letter(i)}</b><span>{option}</span>
                {state && <em>{state === "right" ? "Correct answer" : "Your answer"}</em>}
              </label>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}
