import Link from "next/link";
import Image from "next/image";
import { shouldServeMediaDirectly } from "@/lib/database-media-url";
import { readHomepageConfig, type HomepageConfig } from "@/backend/src/homepage";
import { defaultSiteContact, defaultSocialLinks } from "@/backend/src/site-config";
import { getPageBySlug, getPublicSettings, getTags } from "@/lib/api";
import type { CategoryItem, PostSummary } from "@/lib/types";
import { GoogleAdPlacement, HomepageAdPlacement } from "./GoogleWebsite";
import { NewsletterForm } from "./InteractiveControls";
import { SocialProfiles } from "./SocialProfileLink";
import { ThemedSiteLogo } from "./PublicThemeBranding";

const defaultSidebar = readHomepageConfig({}).sidebar;

export async function PublicSidebar({
  popularPosts,
  categories,
  config = defaultSidebar,
  homepageAds
}: {
  popularPosts: PostSummary[];
  categories: CategoryItem[];
  config?: HomepageConfig["sidebar"];
  homepageAds?: "full" | "lower";
}) {
  const [settings, tags, privacyPage] = await Promise.all([
    getPublicSettings(),
    config.tags.visible ? getTags() : [],
    config.newsletter.visible && config.newsletter.privacySlug ? getPageBySlug(config.newsletter.privacySlug) : null
  ]);
  const contact = settings.site_contact ?? defaultSiteContact;
  const socialLinks = (settings.social_links ?? defaultSocialLinks).filter((s) => s.enabled);
  const logoAlt = settings.header_config?.logo_alt || "ContentFlow";
  const tagList = config.tags.tagIds.length ? config.tags.tagIds.flatMap((id) => tags.filter((tag) => tag.id === id)) : tags;
  const categoryList = config.topics.categoryIds.length
    ? config.topics.categoryIds.flatMap((id) => categories.filter((category) => category.id === id))
    : categories;

  return (
    <div className="sidebar">
      {config.adVisible && homepageAds === "full" && <HomepageAdPlacement position="home_sidebar_top" className="cf-home-ad-before" />}
      {/* About Widget */}
      {config.about.visible && (
      <div className="widget rounded">
        <div
          className="widget-about data-bg-image text-center"
          style={{ backgroundImage: "url('/images/map-bg.png')" }}
        >
          <ThemedSiteLogo
            sectionLogo={settings.header_config?.logo_url}
            siteLogo={settings.logo_url}
            darkLogo={settings.dark_logo_url}
            alt={logoAlt}
            className="mb-4"
            width={185}
            height={28}
            style={{ height: 26, width: "auto" }}
          />
          <p className="mb-4">{config.about.text ?? contact.about_widget_text}</p>
          {config.about.showSocial && socialLinks.length > 0 && (
            <SocialProfiles socials={socialLinks} label="Sidebar social profiles" />
          )}
        </div>
      </div>
      )}

      {/* Popular Posts Widget */}
      {config.popular.visible && (
      <div className="widget rounded">
        <div className="widget-header text-center">
          <h3 className="widget-title">{config.popular.title}</h3>
          <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
        </div>
        <div className="widget-content">
          {popularPosts.slice(0, 3).map((post, idx) => (
            <div key={post.id} className="post post-list-sm circle">
              <div className="thumb circle">
                <span className="number">{idx + 1}</span>
                <Link href={`/blog/${post.slug}`}>
                  <div className="inner">
                    <Image
                      src={post.featured_image} unoptimized={shouldServeMediaDirectly(post.featured_image)}
                      alt={post.title}
                      width={60}
                      height={60}
                      loading="lazy"
                      decoding="async"
                      style={{ width: 60, height: 60, objectFit: "cover" }}
                    />
                  </div>
                </Link>
              </div>
              <div className="details clearfix">
                <h6 className="post-title my-0">
                  <Link href={`/blog/${post.slug}`}>{post.title}</Link>
                </h6>
                <ul className="meta list-inline mt-1 mb-0">
                  <li className="list-inline-item">
                    {post.published_at ? new Date(post.published_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Draft"}
                  </li>
                </ul>
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {config.adVisible && <GoogleAdPlacement position="sidebar" />}
      {config.adVisible && homepageAds === "full" && <HomepageAdPlacement position="home_sidebar_middle" className="cf-home-ad-before" />}

      {/* Explore Topics Widget */}
      {config.topics.visible && (
      <div className="widget rounded">
        <div className="widget-header text-center">
          <h3 className="widget-title">{config.topics.title}</h3>
          <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
        </div>
        <div className="widget-content">
          <ul className="list">
            {categoryList.map((cat) => (
              <li key={cat.id}>
                <Link href={`/category/${cat.slug}`}>{cat.name}</Link>
                <span>({cat.post_count})</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      )}

      {/* Newsletter Widget */}
      {config.adVisible && homepageAds && <HomepageAdPlacement position="home_sidebar_bottom" className="cf-home-ad-before" />}
      {config.newsletter.visible && (
      <div className="widget rounded">
        <div className="widget-header text-center">
          <h3 className="widget-title">{config.newsletter.title}</h3>
          <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
        </div>
        <div className="widget-content">
          <span className="newsletter-headline text-center mb-3">{config.newsletter.headline ?? contact.newsletter_headline}</span>
          <NewsletterForm placeholder={config.newsletter.placeholder} buttonLabel={config.newsletter.buttonLabel} />
          {privacyPage && <span className="newsletter-privacy text-center mt-3">
            {config.newsletter.privacyText}{config.newsletter.privacyText ? " " : ""}
            <Link href={`/${privacyPage.slug}`}>{config.newsletter.privacyLabel}</Link>
          </span>}
        </div>
      </div>
      )}

      {/* Tag Clouds */}
      {config.tags.visible && tagList.length > 0 && (
      <div className="widget rounded">
        <div className="widget-header text-center">
          <h3 className="widget-title">{config.tags.title}</h3>
          <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
        </div>
        <div className="widget-content">
          {tagList.map((tag) => (
            <Link key={tag.id} href={`/tag/${tag.slug}`} className="tag">
              #{tag.name}
            </Link>
          ))}
        </div>
      </div>
      )}
    </div>
  );
}
