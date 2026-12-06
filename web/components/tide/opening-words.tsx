import { useState, type CSSProperties } from "react";
import { RiPauseLine, RiPlayLine } from "@remixicon/react";

// Offset successive longitudes by the golden angle; start the main topic in front.
const goldenAngle = 180 * (3 - Math.sqrt(5));

export function OpeningWords({ words }: { words: string[] }) {
  const [paused, setPaused] = useState(false);
  const topics = [...new Set(words.filter(Boolean))];
  if (!topics.length) return null;
  return <aside className="opening-cloud" aria-label="开播关键词">
    <ul className="opening-cloud-map" data-paused={paused} role="list">
      {topics.map((text, index) => {
        const band = (index + Math.floor(topics.length / 2)) % topics.length;
        const latitude = (2 * band + 1) / topics.length - 1;
        const position = {
          "--longitude": index * goldenAngle + "deg",
          "--latitude": latitude,
          "--ring": Math.sqrt(1 - latitude * latitude),
        } as CSSProperties;
        return <li key={text} style={position}>{text}</li>;
      })}
    </ul>
    {topics.length > 1 && <button type="button" className="cloud-motion"
      aria-label={paused ? "继续滚动词云" : "暂停滚动词云"}
      title={paused ? "继续滚动" : "暂停滚动"} onClick={() => setPaused(value => !value)}>
      {paused ? <RiPlayLine aria-hidden /> : <RiPauseLine aria-hidden />}
    </button>}
  </aside>;
}
