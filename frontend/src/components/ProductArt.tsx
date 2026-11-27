import { Cube, Cylinder, Drop, Snowflake } from "@phosphor-icons/react";
import { useState } from "react";

const PHOTOS: Record<string, string> = {
  "Ice Block": "ice-block",
  "Ice Tube": "ice-tube",
  "Crushed Ice": "crushed-ice",
  "Purified Water": "purified-h20",
};

const ICONS: Record<string, typeof Cube> = {
  "Ice Block": Cube,
  "Ice Tube": Cylinder,
  "Crushed Ice": Snowflake,
  "Purified Water": Drop,
};

export function ProductArt({ category, badge, compact, imageUrl, label }: { category: string; badge?: string; compact?: boolean; imageUrl?: string; label?: string }) {
  const Icon = ICONS[category] ?? Snowflake;
  const photo = PHOTOS[category];
  const [failedImage, setFailedImage] = useState("");
  const [failedPhoto, setFailedPhoto] = useState("");
  const custom = imageUrl && failedImage !== imageUrl ? imageUrl : undefined;
  const fallback = photo && failedPhoto !== photo ? photo : undefined;
  const src = custom ?? (fallback ? `/products/${fallback}-${compact ? 256 : 960}.webp` : undefined);
  return (
    <div className={`product-art${compact ? " compact" : ""}`} role="img" aria-label={label ?? category}>
      {src ? <img
        key={src}
        className="product-photo"
        src={src}
        srcSet={!custom && fallback ? `/products/${fallback}-256.webp 256w, /products/${fallback}-960.webp 960w` : undefined}
        sizes={!custom && fallback ? (compact ? "100px" : "(max-width: 720px) calc(100vw - 64px), 640px") : undefined}
        alt=""
        loading={compact ? "lazy" : "eager"}
        decoding="async"
        onError={() => custom ? setFailedImage(custom) : setFailedPhoto(fallback ?? "")}
      /> : <Icon size={compact ? 32 : 56} weight="duotone" aria-hidden="true" />}
      {badge && !compact && <span className="badge" style={{ position: "absolute", top: 8, left: 8 }}>{badge}</span>}
    </div>
  );
}
