export const homepageAdPositions = [
  "home_above_hero", "home_below_hero", "home_after_editors", "home_in_feed",
  "home_sidebar_top", "home_sidebar_middle", "home_sidebar_bottom",
  "home_before_instagram", "home_footer"
] as const;

export type HomepageAdPosition = (typeof homepageAdPositions)[number];

export const homepageAdSlots = {
  home_above_hero: { name: "Above Hero", width: 728, height: 90, fluid: true },
  home_below_hero: { name: "Below Hero", width: 728, height: 90, fluid: true },
  home_after_editors: { name: "After Editor’s Pick", width: 728, height: 90, fluid: true },
  home_in_feed: { name: "Between Latest Posts", width: 728, height: 100, fluid: true },
  home_sidebar_top: { name: "Sidebar Top", width: 300, height: 250, fluid: false },
  home_sidebar_middle: { name: "Sidebar Middle", width: 336, height: 250, fluid: false },
  home_sidebar_bottom: { name: "Before Newsletter", width: 336, height: 280, fluid: false },
  home_before_instagram: { name: "Before Instagram", width: 728, height: 90, fluid: true },
  home_footer: { name: "Homepage Footer", width: 728, height: 90, fluid: true }
} as const satisfies Record<HomepageAdPosition, { name: string; width: number; height: number; fluid: boolean }>;

export function isHomepageAdPosition(position: string): position is HomepageAdPosition {
  return Object.hasOwn(homepageAdSlots, position);
}
