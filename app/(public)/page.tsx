import { ProfileAvatar } from "@/components/ProfileAvatar";
import { authorProfileImage } from "@/lib/profile-avatar";
import type { Metadata } from "next";
import { publicMetadata } from "@/lib/public-metadata";
import { homepageListingFields } from "@/lib/public-seo-audit";
import Image from "next/image";
import { shouldServeMediaDirectly } from "@/lib/database-media-url";
import Link from "next/link";
import { Fragment } from "react";
import { HomepageAdPlacement } from "@/components/public/GoogleWebsite";
import { HeroTabs, SocialShareButton } from "@/components/public/InteractiveControls";
import { PostMetadata } from "@/components/public/PostMetadata";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { homepagePostIds, readHomepageConfig } from "@/backend/src/homepage";
import { getCategories, getPublicSettings, getPublishedPosts } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const { seo } = readHomepageConfig(settings);
  return publicMetadata({ ...homepageListingFields(seo,settings["listing_seo:homepage:0"]), siteTitle: settings.site_title ?? "", schemaConfig: settings.schema_config, globalIndexEnabled:settings.seo_robots_index !== false });
}

export default async function HomePage({
  searchParams
}: {
  searchParams: Promise<{ search?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const search = sp.search?.trim() || "";
  const page = Math.max(1, Number(sp.page ?? 1) || 1);

  const settings = await getPublicSettings();
  const config = readHomepageConfig(settings);
  const selectedIds = search ? [] : homepagePostIds(config);
  const latestRequest = getPublishedPosts({ search, page, limit: config.latest.limit });
  const editorialRequest = search || (page === 1 && config.latest.limit === 12)
    ? latestRequest
    : getPublishedPosts({ limit: 12 });
  const [{ items: posts }, { items: editorial }, { items: selected }, categories] = await Promise.all([
    latestRequest,
    editorialRequest,
    selectedIds.length ? getPublishedPosts({ ids: selectedIds, limit: selectedIds.length }) : { items: [] },
    config.sidebar.visible && config.sidebar.topics.visible ? getCategories() : []
  ]);

  const showSidebar = config.sidebar.visible;
  const useGridLayout = config.latest.layout === "grid";
  const byId = new Map([...posts, ...editorial, ...selected].map((post) => [post.id, post]));
  const select = (ids: number[]) => ids.flatMap((id) => {
    const post = byId.get(id);
    return post ? [post] : [];
  });

  const featured = select(config.hero.postId === null ? [] : [config.hero.postId])[0] ?? editorial.find((p) => p.is_featured) ?? editorial[0];
  const manualEditors = select(config.editors.postIds);
  const editorsPicks = manualEditors.length ? manualEditors : editorial.filter((p) => p.is_editors_pick);
  const trending = editorial.filter((p) => p.is_trending);
  const popularFour = (
    trending.length >= 4
      ? trending
      : [...trending, ...editorial.filter((p) => !p.is_trending)]
  ).slice(0, 4);
  const recentFour = editorial.slice(0, 4);
  const manualPopular = select(config.hero.popularIds);
  const manualRecent = select(config.hero.recentIds);
  const manualSidebar = select(config.sidebar.popular.postIds);
  const manualLatest = search || page > 1 ? [] : select(config.latest.postIds);
  const latest = manualLatest.length ? manualLatest.slice(0, config.latest.limit) : posts;
  const showHero = config.hero.visible && !search && Boolean(featured);
  const showHeroSidebar = showHero && config.hero.tabsVisible;

  return (
    <>
      <h1 className="visually-hidden">{search ? `Search results for ${search}` : config.seo.title}</h1>
      {/* Hero Section */}
      {config.hero.visible && !search && featured ? (
        <section id="hero">
          <div className="container-xl">
            <div className="row gy-4 align-items-stretch">
              <div className={config.hero.tabsVisible ? "col-lg-8 d-flex flex-column" : "col-12 d-flex flex-column"}>
                <HomepageAdPlacement position="home_above_hero" className="cf-home-ad-before" />
                <div className="post featured-post-lg flex-grow-1">
                  <div className="details clearfix">
                    {featured.category_name && featured.category_slug ? (
                      <Link href={`/category/${featured.category_slug}`} className="category-badge">
                        {featured.category_name}
                      </Link>
                    ) : null}
                    <h2 className="post-title">
                      <Link href={`/blog/${featured.slug}`}>{featured.title}</Link>
                    </h2>
                    <ul className="meta list-inline mb-0">
                      <li className="list-inline-item">
                        <Link href={featured.author_id ? `/author/${featured.author_id}` : "/about"}>{featured.author_name || "ContentFlow"}</Link>
                      </li>
                      <li className="list-inline-item">
                        {featured.published_at
                          ? new Date(featured.published_at).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric"
                            })
                          : "Recent"}
                      </li>
                    </ul>
                  </div>
                  <Link href={`/blog/${featured.slug}`}>
                    <div className="thumb rounded">
                      <div className="inner" style={{ position: "relative" }}>
                        <Image
                          src={featured.featured_image} unoptimized={shouldServeMediaDirectly(featured.featured_image)}
                          alt={featured.title}
                          fill
                          priority
                          sizes="(max-width: 991px) 100vw, 66vw"
                          style={{ objectFit: "cover" }}
                        />
                      </div>
                    </div>
                  </Link>
                </div>
                <HomepageAdPlacement position="home_below_hero" className="cf-home-ad-after" />
              </div>

              {config.hero.tabsVisible && (
                <div className="col-lg-4 d-flex flex-column">
                  {showSidebar && config.sidebar.adVisible && <HomepageAdPlacement position="home_sidebar_top" className="cf-home-ad-before" />}
                  <HeroTabs
                    popular={manualPopular.length ? manualPopular : popularFour}
                    recent={manualRecent.length ? manualRecent : recentFour}
                    popularLabel={config.hero.popularLabel}
                    recentLabel={config.hero.recentLabel}
                  />
                  {showSidebar && config.sidebar.adVisible && <HomepageAdPlacement position="home_sidebar_middle" className="cf-home-ad-after" />}
                </div>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {/* Main Content */}
      <section className="main-content">
        <div className="container-xl">
          <div className="row gy-4">
            <div className={showSidebar ? "col-lg-8" : "col-12"}>
              {search ? (
                <div className="section-header">
                  <h3 className="section-title">{config.latest.searchTitle} &ldquo;{search}&rdquo;</h3>
                  <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
                </div>
              ) : null}

              {/* Editor's Pick */}
              {config.editors.visible && !search && editorsPicks.length > 0 ? (
                <>
                  <div className="section-header">
                    <h3 className="section-title">{config.editors.title}</h3>
                    <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
                  </div>
                  <div className="padding-30 rounded bordered">
                    <div className="row gy-5">
                      <div className="col-sm-6">
                        {(() => {
                          const lead = editorsPicks[0]!;
                          return (
                            <div className="post">
                              <div className="thumb rounded">
                                {lead.category_name && lead.category_slug ? (
                                  <Link href={`/category/${lead.category_slug}`} className="category-badge position-absolute">
                                    {lead.category_name}
                                  </Link>
                                ) : null}
                                <Link href={`/blog/${lead.slug}`}>
                                  <div className="inner">
                                    <Image
                                      src={lead.featured_image} unoptimized={shouldServeMediaDirectly(lead.featured_image)}
                                      alt={lead.title}
                                      width={400}
                                      height={280}
                                      loading="lazy"
                                      decoding="async"
                                      style={{ width: "100%", height: "auto" }}
                                    />
                                  </div>
                                </Link>
                              </div>
                              <ul className="meta list-inline mt-4 mb-0">
                                <li className="list-inline-item">
                                  <Link href={lead.author_id ? `/author/${lead.author_id}` : "/about"}>
                                    <ProfileAvatar className="author" photo={lead.author_avatar} emailPhoto={authorProfileImage(lead.author_id)} size={30} />
                                    {lead.author_name || "ContentFlow"}
                                  </Link>
                                </li>
                                <li className="list-inline-item">
                                  {lead.published_at
                                    ? new Date(lead.published_at).toLocaleDateString("en-US", {
                                        month: "short",
                                        day: "numeric",
                                        year: "numeric"
                                      })
                                    : "Recent"}
                                </li>
                              </ul>
                              <h5 className="post-title mb-3 mt-3">
                                <Link href={`/blog/${lead.slug}`}>{lead.title}</Link>
                              </h5>
                              <p className="excerpt mb-0">{lead.excerpt}</p>
                            </div>
                          );
                        })()}
                      </div>
                      <div className="col-sm-6">
                        {editorsPicks.slice(1, 5).map((p) => (
                          <div key={p.id} className="post post-list-sm square">
                            <div className="thumb rounded">
                              <Link href={`/blog/${p.slug}`}>
                                <div className="inner">
                                  <Image
                                    src={p.featured_image} unoptimized={shouldServeMediaDirectly(p.featured_image)}
                                    alt={p.title}
                                    width={100}
                                    height={80}
                                    loading="lazy"
                                    decoding="async"
                                    style={{ width: 100, height: 80, objectFit: "cover" }}
                                  />
                                </div>
                              </Link>
                            </div>
                            <div className="details clearfix">
                              <h6 className="post-title my-0">
                                <Link href={`/blog/${p.slug}`}>{p.title}</Link>
                              </h6>
                              <ul className="meta list-inline mt-1 mb-0">
                                <li className="list-inline-item">
                                  {p.published_at
                                    ? new Date(p.published_at).toLocaleDateString("en-US", {
                                        month: "short",
                                        day: "numeric",
                                        year: "numeric"
                                      })
                                    : "Recent"}
                                </li>
                              </ul>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="spacer" style={{ height: 50 }} />
                  <HomepageAdPlacement position="home_after_editors" className="cf-home-ad-before" />
                </>
              ) : null}

              {/* Latest Posts */}
              {(config.latest.visible || search) && <>
              <div className="section-header">
                <h3 className="section-title">{search ? config.latest.matchingTitle : config.latest.title}</h3>
                <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
              </div>

              <div className={useGridLayout ? "" : "padding-30 rounded bordered"}>
                <div className={useGridLayout ? "row gy-4" : "row"}>
                  {latest.length === 0 ? (
                    <p className="mb-0">{config.latest.emptyText}</p>
                  ) : useGridLayout ? (
                    latest.map((post, index) => (
                      <Fragment key={post.id}>
                      <div className="col-sm-6 d-flex">
                        <div className="post post-grid rounded bordered w-100">
                          <div className="thumb top-rounded">
                            {post.category_name && post.category_slug ? (
                              <Link
                                href={`/category/${post.category_slug}`}
                                className="category-badge position-absolute"
                              >
                                {post.category_name}
                              </Link>
                            ) : null}
                            <Link href={`/blog/${post.slug}`}>
                              <div className="inner">
                                <Image
                                  src={post.featured_image} unoptimized={shouldServeMediaDirectly(post.featured_image)}
                                  alt={post.title}
                                  width={360}
                                  height={240}
                                  loading="lazy"
                                  decoding="async"
                                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                                />
                              </div>
                            </Link>
                          </div>
                          <div className="details">
                            <PostMetadata post={post} />
                            <h5 className="post-title mb-3 mt-3">
                              <Link href={`/blog/${post.slug}`}>{post.title}</Link>
                            </h5>
                            <p className="excerpt mb-0">{post.excerpt}</p>
                          </div>
                          <div className="post-bottom clearfix d-flex align-items-center">
                            <SocialShareButton slug={post.slug} title={post.title} />
                            <div className="more-button float-end">
                              <Link href={`/blog/${post.slug}`} aria-label={`Read ${post.title}`}>
                                <span className="icon-options" />
                              </Link>
                            </div>
                          </div>
                        </div>
                      </div>
                      {!search && index === 1 && latest.length > 2 && <HomepageAdPlacement position="home_in_feed" className="col-12" />}
                      </Fragment>
                    ))
                  ) : (
                    latest.map((post, index) => (
                      <Fragment key={post.id}>
                      <div className="col-md-12 col-sm-6">
                        <div className="post post-list clearfix">
                          <div className="thumb rounded">
                            <Link href={`/blog/${post.slug}`}>
                              <div className="inner">
                                <Image
                                  src={post.featured_image} unoptimized={shouldServeMediaDirectly(post.featured_image)}
                                  alt={post.title}
                                  width={265}
                                  height={200}
                                  loading="lazy"
                                  style={{ width: "100%", height: "auto" }}
                                />
                              </div>
                            </Link>
                          </div>
                          <div className="details">
                            <PostMetadata post={post} className="mb-3" />
                            <h5 className="post-title">
                              <Link href={`/blog/${post.slug}`}>{post.title}</Link>
                            </h5>
                            <p className="excerpt mb-0">{post.excerpt}</p>
                            <div className="post-bottom clearfix d-flex align-items-center">
                              <SocialShareButton slug={post.slug} title={post.title} />
                              <div className="more-button float-end">
                                <Link href={`/blog/${post.slug}`} aria-label={`Read ${post.title}`}>
                                  <span className="icon-options" />
                                </Link>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                      {!search && index === 0 && latest.length > 1 && <HomepageAdPlacement position="home_in_feed" className="col-12 cf-home-ad-between" />}
                      </Fragment>
                    ))
                  )}
                </div>
              </div>
              </>}
            </div>

            {showSidebar ? (
              <div className="col-lg-4">
                <PublicSidebar
                  popularPosts={manualSidebar.length ? manualSidebar : trending.length ? trending : editorial}
                  categories={categories}
                  config={config.sidebar}
                  homepageAds={search ? undefined : showHeroSidebar ? "lower" : "full"}
                />
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </>
  );
}
