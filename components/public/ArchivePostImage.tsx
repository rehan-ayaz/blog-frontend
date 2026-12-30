import Image from "next/image";
import { shouldServeMediaDirectly } from "@/lib/database-media-url";

type Props = { src: string; alt: string; index: number };

export function ArchivePostImage({ src, alt, index }: Props) {
  const style = { width: "100%", height: "100%", objectFit: "cover" as const };
  const loading = index < 2 ? "eager" : "lazy";
  return <Image unoptimized={shouldServeMediaDirectly(src)} src={src} alt={alt} width={360} height={240}
    sizes="(max-width: 767px) 100vw, (max-width: 991px) 50vw, 360px"
    loading={loading} decoding="async" style={style} />;
}
