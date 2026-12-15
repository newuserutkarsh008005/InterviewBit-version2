import { Button } from "../ui";
import { telemetry } from "./index.ts";
import { useTelemetry } from "./react.ts";

/** Shown once, the first time someone visits. Plain words, one click to accept and one to turn measuring off. */
export function TelemetryNotice({ hidden, openPrivacy }: { hidden?: boolean; openPrivacy: () => void }) {
  const { consent, mode } = useTelemetry();
  if (hidden || consent.noticeSeen) return null;
  return (
    <section className="os-surface os-notice" data-level="3" role="region" aria-label="Privacy notice">
      <h2 className="os-heading">How this site is measured</h2>
      <p className="os-small">
        {mode === "anonymous" ? "Your browser asks not to be tracked, so only anonymous page counts are used. " : mode === "off" ? "Measuring is off. " : "InterviewBit counts which apps and pages are used, how fast they load, and errors, without knowing who you are. "}
        It never records your code, answers, resume, searches or anything you type. You can turn it off any time in System Settings.
      </p>
      <div className="os-row">
        <Button variant="primary" onClick={() => telemetry.acknowledgeNotice()}>Got it</Button>
        {mode !== "off" && <Button onClick={() => telemetry.setChoice("off")}>Turn off</Button>}
        <Button variant="quiet" onClick={() => { telemetry.acknowledgeNotice(); openPrivacy(); }}>Privacy settings</Button>
      </div>
    </section>
  );
}
