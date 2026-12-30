export const SOCIAL_PLATFORMS = [
  { id: "facebook", name: "Facebook" },
  { id: "instagram", name: "Instagram" },
  { id: "youtube", name: "YouTube" },
  { id: "tiktok", name: "TikTok" },
  { id: "whatsapp", name: "WhatsApp" },
  { id: "messenger", name: "Messenger" },
  { id: "snapchat", name: "Snapchat" },
  { id: "x", name: "X (Twitter)" },
  { id: "linkedin", name: "LinkedIn" },
  { id: "pinterest", name: "Pinterest" },
  { id: "reddit", name: "Reddit" },
  { id: "telegram", name: "Telegram" },
  { id: "discord", name: "Discord" },
  { id: "threads", name: "Threads" },
  { id: "twitch", name: "Twitch" },
  { id: "wechat", name: "WeChat" },
  { id: "weibo", name: "Weibo" },
  { id: "douyin", name: "Douyin" },
  { id: "qq", name: "QQ" },
  { id: "line", name: "LINE" },
  { id: "kakaotalk", name: "KakaoTalk" },
  { id: "vk", name: "VK (VKontakte)" },
  { id: "tumblr", name: "Tumblr" },
  { id: "quora", name: "Quora" },
  { id: "medium", name: "Medium" },
  { id: "signal", name: "Signal" },
  { id: "viber", name: "Viber" },
  { id: "imo", name: "IMO" },
  { id: "bluesky", name: "Bluesky" },
  { id: "mastodon", name: "Mastodon" },
  { id: "flickr", name: "Flickr" },
  { id: "behance", name: "Behance" },
  { id: "dribbble", name: "Dribbble" },
  { id: "vimeo", name: "Vimeo" },
  { id: "dailymotion", name: "Dailymotion" },
  { id: "bilibili", name: "Bilibili" },
  { id: "kwai", name: "Kwai" },
  { id: "likee", name: "Likee" },
  { id: "clubhouse", name: "Clubhouse" },
  { id: "nextdoor", name: "Nextdoor" },
  { id: "rumble", name: "Rumble" },
  { id: "kick", name: "Kick" },
  { id: "soundcloud", name: "SoundCloud" },
  { id: "amino", name: "Amino" },
  { id: "zalo", name: "Zalo" },
  { id: "badoo", name: "Badoo" },
  { id: "tinder", name: "Tinder" },
  { id: "bumble", name: "Bumble" },
  { id: "myanimelist", name: "MyAnimeList" },
  { id: "letterboxd", name: "Letterboxd" },
  { id: "roblox", name: "Roblox" },
  { id: "steam", name: "Steam Community" },
] as const;

export type SocialPlatformId = (typeof SOCIAL_PLATFORMS)[number]["id"] | "github";
export const SOCIAL_PLATFORM_IDS: readonly SocialPlatformId[] = [...SOCIAL_PLATFORMS.map((platform) => platform.id), "github"];
export const LEGACY_GITHUB = { id: "github", name: "GitHub" } as const;
export const SOCIAL_SEARCH_ALIASES: Partial<Record<SocialPlatformId, string>> = {
  x: "twitter", vk: "vkontakte", steam: "valve steam community", imo: "imo messenger",
  messenger: "facebook messenger", douyin: "抖音", weibo: "sina 微博", wechat: "微信",
  qq: "腾讯", kakaotalk: "카카오톡 kakao talk", myanimelist: "mal my anime list",
  whatsapp: "whats app", soundcloud: "sound cloud", youtube: "you tube"
};

export function getSocialPlatform(id: string) {
  return id === LEGACY_GITHUB.id ? LEGACY_GITHUB : SOCIAL_PLATFORMS.find((platform) => platform.id === id);
}
