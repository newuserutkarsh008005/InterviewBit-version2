import { Link } from "react-router-dom";
import { EmptyState, Icon } from "../ui";

export type Video = { url: string; title: string; creator: string; language?: string | null };

const videoId = (url: string) => /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/.exec(url)?.[1];

/** One card that opens the walkthrough in its own Video Player window. */
export function VideoSolution({ video }: { video: Video | null | undefined }) {
  const id = video ? videoId(video.url) : undefined;
  if (!video || !id) return <EmptyState icon="alert" title="No video solution yet" description="A walkthrough has not been added for this problem." />;
  return (
    <Link className="video-card" to={`/player/${id}`}>
      <span className="video-thumb">
        <img src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`} alt="" width={320} height={180} loading="lazy" />
        <span className="video-play"><Icon name="play" /></span>
      </span>
      <span className="video-info">
        <strong>{video.title}</strong>
        <span className="app-muted">{[video.creator, video.language].filter(Boolean).join(" · ")}</span>
        <span className="app-muted">Plays in a new window</span>
      </span>
    </Link>
  );
}
