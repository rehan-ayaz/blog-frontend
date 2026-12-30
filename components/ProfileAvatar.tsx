"use client";

import { useCallback, useState } from "react";
import { customProfileImage } from "@/lib/profile-avatar";

function AvatarImage({ sources }: { sources: string[] }) {
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(false);
  const src = sources[index];
  const syncImage = useCallback((image: HTMLImageElement | null) => {
    if (!image?.complete) return;
    if (image.naturalWidth > 0) {
      setVisible(true);
    } else {
      setVisible(false);
      setIndex(index + 1);
    }
  }, [index]);
  if (!src) return null;

  return (
    <img key={src} src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      data-loaded={visible}
      ref={syncImage}
      onLoad={(event) => syncImage(event.currentTarget)}
      onError={(event) => syncImage(event.currentTarget)}
    />
  );
}

export function ProfileAvatar({ photo, emailPhoto, size, className }: {
  photo?: string | null;
  emailPhoto?: string;
  size: number;
  className?: string;
}) {
  const sources = [...new Set([customProfileImage(photo), emailPhoto].filter((src): src is string => Boolean(src)))];
  return (
    <span className={`cf-profile-avatar${className ? " " + className : ""}`}
      style={{ width: size, height: size }} aria-hidden="true">
      {sources.length > 0 && <AvatarImage key={JSON.stringify(sources)} sources={sources} />}
    </span>
  );
}
