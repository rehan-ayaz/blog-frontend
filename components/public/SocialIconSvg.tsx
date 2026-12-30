import { getSocialPlatform } from "@/backend/src/social-platforms";
import styles from "./SocialIconSvg.module.css";

const textMarks: Record<string, string> = { imo: "imo", kwai: "K", likee: "L", amino: "A", bumble: "B" };
const inkMarks = new Set(["x", "instagram", "threads", "github", "medium", "behance", "quora"]);

export function SocialIconSvg({ icon }: { icon: string }) {
  if (!getSocialPlatform(icon)) return <i className={`${styles.mark} fas fa-link`} aria-hidden="true" />;
  if (icon === "facebook") return <svg className={styles.mark} viewBox="74 48 114 208" aria-hidden="true">
    <path fill="currentColor" d="m177.825 165 5.675-37H148v-24.01C148 93.866 152.959 84 168.86 84H185V52.5S170.352 50 156.347 50C127.11 50 108 67.72 108 99.8V128H75.5v37H108v91h40v-91z" />
  </svg>;
  if (icon === "youtube") return <svg className={styles.mark} viewBox="0 2 24 20" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1.75" y="3.5" width="20.5" height="17" rx="4.5" /><path d="m9.5 8.5 6 3.5-6 3.5z" />
  </svg>;
  if (textMarks[icon]) return <span className={`${styles.mark} ${styles.letter}`} aria-hidden="true">{textMarks[icon]}</span>;

  const src = `/images/social-platforms/${icon === "douyin" ? "tiktok" : icon}.svg`;
  if (inkMarks.has(icon)) return <span className={`${styles.mark} ${styles.ink}`} aria-hidden="true"
    style={{ maskImage: `url("${src}")` }} />;
  return <img className={styles.mark} src={src} alt="" aria-hidden="true" width={22} height={22} loading="lazy" decoding="async" />;
}
