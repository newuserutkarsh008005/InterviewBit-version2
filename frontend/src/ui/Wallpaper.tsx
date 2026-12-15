import { useId } from "react";

export type Scene = { id: string; label: string; tone: "dark" | "light" };

/* Original artwork only: static SVG, no assets, no animation. */
export const SCENES: readonly Scene[] = [
  { id: "ridgeline", label: "Ridgeline", tone: "dark" },
  { id: "aurora", label: "Aurora", tone: "dark" },
  { id: "tide", label: "Tide", tone: "dark" },
  { id: "grid", label: "Grid", tone: "dark" },
  { id: "plain", label: "Plain", tone: "dark" },
  { id: "daybreak", label: "Daybreak", tone: "light" },
  { id: "mist", label: "Mist", tone: "light" },
];
export const SCENE_IDS = SCENES.map((scene) => scene.id);

function Ridges({ id, sky, far, mid, near, front, glow, line }: { id: string; sky: [string, string, string]; far: string; mid: string; near: string; front: string; glow: string; line: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={sky[0]} /><stop offset="0.62" stopColor={sky[1]} /><stop offset="1" stopColor={sky[2]} /></linearGradient>
        <linearGradient id={`${id}-mist`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={glow} stopOpacity="0" /><stop offset="0.5" stopColor={glow} stopOpacity="0.12" /><stop offset="1" stopColor={glow} stopOpacity="0" /></linearGradient>
      </defs>
      <rect width="1600" height="900" fill={`url(#${id}-sky)`} />
      <path fill={far} d="M0 640 120 588 205 604 330 512 388 534 470 470 540 522 610 505 720 590 830 548 940 455 1002 476 1076 400 1150 468 1215 452 1330 548 1440 520 1600 586V900H0Z" />
      <path fill="none" stroke={line} strokeOpacity="0.4" strokeWidth="1.5" d="M940 455 1002 476 1076 400 1150 468 1215 452" />
      <rect y="520" width="1600" height="190" fill={`url(#${id}-mist)`} />
      <path fill={mid} d="M0 700 150 650 260 690 420 590 505 632 600 610 760 716 900 668 1040 720 1190 610 1275 640 1390 590 1500 660 1600 640V900H0Z" />
      <rect y="640" width="1600" height="150" fill={`url(#${id}-mist)`} />
      <path fill={near} d="M0 784 190 730 330 772 520 720 700 800 880 764 1080 822 1260 740 1420 784 1600 742V900H0Z" />
      <path fill={front} d="M0 850 260 812 520 858 800 836 1100 876 1380 828 1600 854V900H0Z" />
    </>
  );
}

function Art({ scene, id }: { scene: string; id: string }) {
  switch (scene) {
    case "aurora":
      return (<>
        <defs>
          <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#05080b" /><stop offset="1" stopColor="#0d1a1f" /></linearGradient>
          <linearGradient id={`${id}-a`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#8fdceb" stopOpacity="0" /><stop offset="0.5" stopColor="#8fdceb" stopOpacity="0.32" /><stop offset="1" stopColor="#93cfa9" stopOpacity="0" /></linearGradient>
          <filter id={`${id}-blur`}><feGaussianBlur stdDeviation="38" /></filter>
        </defs>
        <rect width="1600" height="900" fill={`url(#${id}-bg)`} />
        <g filter={`url(#${id}-blur)`}><path d="M-100 360C300 150 600 520 1000 300S1500 180 1700 330V470C1400 380 1100 600 700 470S200 520-100 500Z" fill={`url(#${id}-a)`} /><path d="M-100 520C400 380 700 640 1100 470S1500 420 1700 520V600C1300 560 900 740 500 640S100 640-100 640Z" fill={`url(#${id}-a)`} opacity="0.55" /></g>
        <path fill="#06090c" d="M0 800 220 760 420 800 700 740 980 810 1250 750 1600 800V900H0Z" />
      </>);
    case "tide":
      return (<>
        <defs><linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#081117" /><stop offset="1" stopColor="#0f2530" /></linearGradient></defs>
        <rect width="1600" height="900" fill={`url(#${id}-bg)`} />
        {[0, 1, 2, 3, 4, 5].map((i) => (<path key={i} fill="none" stroke="#8fdceb" strokeOpacity={0.06 + i * 0.035} strokeWidth="1.5" d={`M0 ${430 + i * 62}C260 ${380 + i * 62} 480 ${500 + i * 62} 800 ${440 + i * 62}S1340 ${390 + i * 62} 1600 ${450 + i * 62}`} />))}
        <path fill="#0a1a22" d="M0 760C300 720 520 800 820 760S1340 720 1600 770V900H0Z" opacity="0.9" />
      </>);
    case "grid":
      return (<>
        <defs>
          <pattern id={`${id}-p`} width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#8fdceb" strokeOpacity="0.09" /></pattern>
          <radialGradient id={`${id}-v`} cx="0.5" cy="0.4" r="0.75"><stop offset="0" stopColor="#0f1a20" /><stop offset="1" stopColor="#05070a" /></radialGradient>
        </defs>
        <rect width="1600" height="900" fill={`url(#${id}-v)`} /><rect width="1600" height="900" fill={`url(#${id}-p)`} />
      </>);
    case "plain":
      return <rect width="1600" height="900" fill="#07090b" />;
    case "daybreak":
      return <Ridges id={id} sky={["#dfe9ef", "#eef2ee", "#f6f1e6"]} far="#b9c9d2" mid="#9fb4bf" near="#7e97a4" front="#5f7886" glow="#ffffff" line="#0a6f82" />;
    case "mist":
      return (<>
        <defs><linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f4f7f9" /><stop offset="1" stopColor="#dde6ec" /></linearGradient><filter id={`${id}-blur`}><feGaussianBlur stdDeviation="60" /></filter></defs>
        <rect width="1600" height="900" fill={`url(#${id}-bg)`} />
        <g filter={`url(#${id}-blur)`}><ellipse cx="420" cy="260" rx="380" ry="180" fill="#b5dbe4" opacity="0.7" /><ellipse cx="1240" cy="640" rx="420" ry="200" fill="#c8d9cc" opacity="0.6" /></g>
      </>);
    default:
      return <Ridges id={id} sky={["#07090b", "#16232b", "#0b1014"]} far="#1b2a33" mid="#121c23" near="#0b1116" front="#07090b" glow="#8fdceb" line="#8fdceb" />;
  }
}

/** `scene` is one of SCENES, or "custom" with the uploaded picture as `image`. */
export function Wallpaper({ scene = "ridgeline", image, className = "os-wallpaper" }: { scene?: string; image?: string | null; className?: string }) {
  const id = useId().replace(/:/g, "");
  if (scene === "custom" && image) return <div className={className} role="presentation" style={{ backgroundImage: `url(${image})`, backgroundSize: "cover", backgroundPosition: "center" }} />;
  return (
    <svg className={className} viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <Art scene={scene} id={id} />
    </svg>
  );
}
