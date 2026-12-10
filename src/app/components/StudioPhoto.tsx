import { useState } from "react";
import { PlaceTile } from "./PlaceTile";
import oldCandles from "@/assets/studios/ambience-candles.jpg";
import oldOil from "@/assets/studios/oil-massage.jpg";
import oldStretch from "@/assets/studios/thai-stretch.jpg";

// The site's original house images, used as decorative treatments on cards.
// Deliberately omit the house room/interior images so a listing does not
// suggest it is showing the actual venue's room.
const HOUSE_ART = [oldCandles, oldOil, oldStretch] as const;

export function studioCardArt(name: string, hood: string | null) {
  const key = name + "|" + (hood || "");
  let h = 0;
  for (let i = 0; i < key.length; i++) h = Math.imul(31, h) + key.charCodeAt(i) | 0;
  return { src: HOUSE_ART[(h >>> 0) % HOUSE_ART.length], position: (h & 1) ? "40% 55%" : "60% 45%" };
}

/**
 * Real studio photography takes precedence. Our older house art is clearly
 * styled as decoration, not a photograph of the named studio.
 */
export function StudioPhoto({
  name,
  hood = null,
  ownImage,
  eager = false,
  imgClassName = "",
}: {
  name: string;
  hood?: string | null;
  ownImage?: string | null;
  eager?: boolean;
  imgClassName?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const own = ownImage && !failed.includes(ownImage) ? ownImage : null;
  const generic = studioCardArt(name, hood);
  const markFailed = (src: string) => setFailed((urls) => [...urls, src]);
  const imgClass = `absolute inset-0 h-full w-full object-cover ${imgClassName}`;

  if (own) {
    return <img key={own} src={own} alt={name} loading={eager ? "eager" : "lazy"} decoding="async" className={imgClass} onError={() => markFailed(own)} />;
  }
  if (failed.includes(generic.src)) return <PlaceTile name={name} hood={hood} />;

  return (
    <div aria-hidden="true" data-testid="studio-house-art" className="absolute inset-0 isolate overflow-hidden bg-[#F3E6DA]">
      <img key={generic.src} src={generic.src} alt="" loading={eager ? "eager" : "lazy"} decoding="async"
        className="absolute inset-0 h-full w-full object-cover opacity-65"
        style={{ objectPosition: generic.position }}
        onError={() => markFailed(generic.src)} />
      <div className="absolute inset-0 bg-gradient-to-br from-[#4B2D23]/45 via-transparent to-[#E7A47A]/25" />
    </div>
  );
}

export default StudioPhoto;
