import { useParams } from "react-router-dom";
import { EmptyState } from "../ui";

const ID = /^[\w-]{11}$/;
const LIST = /^[\w-]{10,64}$/;

/** Plays a YouTube video inside its own window. The id comes from the path and is checked before it is used in the embed address. */
export default function Player() {
  const { id, list } = useParams();
  const src = list && LIST.test(list) ? `https://www.youtube-nocookie.com/embed/videoseries?list=${list}&autoplay=1&rel=0` : id && ID.test(id) ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1` : null;
  if (!src) return <EmptyState icon="play" title="No video selected" description="Open a video solution from a problem and it plays here." />;
  return (
    <iframe
      key={src}
      className="player-frame"
      title="Video"
      src={src}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}
