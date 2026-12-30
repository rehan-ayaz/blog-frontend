import { profileHref, type SocialLinkItem } from "@/backend/src/site-config";
import { SocialIconSvg } from "./SocialIconSvg";

export function SocialProfileLink({ social }: { social: SocialLinkItem }) {
  const href = profileHref(social.url);
  const external = href !== undefined && /^https?:\/\//i.test(href);
  return (
    <a
      className="social-profile"
      href={href}
      aria-label={social.platform}
      aria-hidden={href ? undefined : true}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
    >
      <SocialIconSvg icon={social.icon} />
    </a>
  );
}

export function SocialProfiles({ socials, label }: { socials: SocialLinkItem[]; label: string }) {
  return <ul className="social-icons social-profile-list list-unstyled mb-0" aria-label={label}>
    {socials.map((social) => <li key={social.id}><SocialProfileLink social={social} /></li>)}
  </ul>;
}
