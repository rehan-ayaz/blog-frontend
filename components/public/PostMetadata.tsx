import Link from "next/link";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { authorProfileImage } from "@/lib/profile-avatar";
import type { PostSummary } from "@/lib/types";
import styles from "./PostMetadata.module.css";

type MetadataPost = Pick<PostSummary, "author_id" | "author_name" | "author_avatar" | "category_name" | "category_slug" | "published_at">;

export function PostMetadata({ post, className }: { post: MetadataPost; className?: string }) {
  return (
    <ul className={className ? `${styles.list} ${className}` : styles.list} aria-label="Post details">
      <li className={styles.item}>
        <Link className={styles.link} href={post.author_id ? `/author/${post.author_id}` : "/about"}>
          <ProfileAvatar photo={post.author_avatar} emailPhoto={authorProfileImage(post.author_id)} size={24} className={styles.avatar} />
          <span>{post.author_name || "ContentFlow"}</span>
        </Link>
      </li>
      {post.category_name && post.category_slug ? (
        <li className={styles.item}>
          <Link className={styles.link} href={`/category/${post.category_slug}`}>
            <span className={styles.iconBadge} aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 5.5h7l2 2h7a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" />
              </svg>
            </span>
            <span>{post.category_name}</span>
          </Link>
        </li>
      ) : null}
      <li className={styles.item}>
        <span className={styles.iconBadge} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="6" width="16" height="14" rx="2" />
            <path d="M8 4v4m8-4v4M4 10h16" />
          </svg>
        </span>
        {post.published_at ? (
          <time dateTime={post.published_at}>
            {new Date(post.published_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
          </time>
        ) : "Recent"}
      </li>
    </ul>
  );
}

