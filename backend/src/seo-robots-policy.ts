// Shared parsing for the published robots.txt and Googlebot sitemap/audit policy.
export type RobotGroup = { userAgent: string[]; allow: string[]; disallow: string[]; crawlDelay?: number };

export const defaultRobotGroup: RobotGroup = { userAgent:["*"], allow:["/"], disallow:["/admin","/api"] };

export function parseRobotsRules(content: string) {
  const groups: RobotGroup[] = [];
  const sitemaps = new Set<string>();
  let group: RobotGroup | undefined;
  let hasRules = false;
  for (const line of content.split(/\r?\n/)) {
    const directive = line.match(/^\s*([\w-]+)\s*:\s*([^#]*)/);
    if (!directive) continue;
    const key = directive[1]!.toLowerCase(), value = directive[2]!.trim();
    if (key === "sitemap") {
      if (/^https?:\/\/\S+$/i.test(value)) sitemaps.add(value);
      continue;
    }
    if (key === "user-agent" && value) {
      if (!group || hasRules) {
        group = { userAgent: [], allow: [], disallow: [] };
        groups.push(group);
        hasRules = false;
      }
      group.userAgent.push(value);
    } else if (group && (key === "allow" || key === "disallow")) {
      hasRules = true;
      if (value) group[key].push(value);
    } else if (group && key === "crawl-delay" && /^\d+(?:\.\d+)?$/.test(value)) {
      group.crawlDelay = Number(value);
    }
  }
  return { groups, sitemaps:[...sitemaps] };
}

function normalize(value: string) {
  return value.replace(/%[0-9a-f]{2}/gi,m=>{
    const ch=String.fromCharCode(parseInt(m.slice(1),16));
    return /^[A-Za-z0-9._~-]$/.test(ch)?ch:m.toUpperCase();
  }).replace(/[^\x00-\x7f]+/gu, text=>{try{return encodeURI(text)}catch{return text}});
}

// Match * and trailing $ without unbounded regular-expression backtracking.
function matches(rule:string,path:string) {
  const end=rule.endsWith("$"), pattern=end?rule.slice(0,-1):rule;
  const parts=pattern.split("*");
  if (!path.startsWith(parts[0]!)) return false;
  if (parts.length===1) return !end || path===pattern;
  let cursor=parts[0]!.length;
  for (let i=1;i<parts.length;i++) {
    const part=parts[i]!;
    if (end&&i===parts.length-1) return path.endsWith(part)&&path.length-part.length>=cursor;
    const at=path.indexOf(part,cursor);
    if (at<0) return false;
    cursor=at+part.length;
  }
  return true;
}

export function googlebotCrawlAllowed(content:string|undefined,path:string):boolean {
  const parsed=parseRobotsRules(content||"").groups;
  const groups=parsed.length?parsed:[defaultRobotGroup];
  const specific=groups.filter(g=>g.userAgent.some(a=>a.toLowerCase()==="googlebot"));
  const applicable=specific.length?specific:groups.filter(g=>g.userAgent.includes("*"));
  const normalized=normalize(path);
  let longest=-1, allowed=true;
  for (const group of applicable) for (const action of ["disallow","allow"] as const) for (const raw of group[action]) {
    if (!raw.startsWith("/")) continue;
    const rule=normalize(raw);
    if (!matches(rule,normalized)) continue;
    const length=rule.length;
    if (length>longest || length===longest&&action==="allow") {longest=length;allowed=action==="allow";}
  }
  return allowed;
}
