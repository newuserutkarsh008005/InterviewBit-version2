import { Link } from "react-router-dom";
import { App, Unavailable } from "./parts.tsx";

export function Contest() {
  return (
    <App name="contest" title="Contest Arena">
      <Unavailable icon="contest" title="Contests are not available yet" missing="The server has no contests, schedules or leaderboards.">
        <Link className="os-button" data-variant="default" to="/stress">Try a timed session in Stress Lab</Link>
      </Unavailable>
    </App>
  );
}
