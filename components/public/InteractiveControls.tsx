"use client";

import { useCallback,useEffect,useId,useRef,useState, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { shouldServeMediaDirectly } from "@/lib/database-media-url";
import { XIcon } from "./XIcon";
import { requestRecaptchaToken,fetchRecaptchaConfig,inlineRecaptchaMode,requestInlineRecaptchaToken,type LoginCheckboxToken } from "./recaptcha";
import { InlineRecaptcha } from "./InlineRecaptcha";
import type { RecaptchaSiteConfig } from "@/backend/src/google/recaptcha-contracts";
import { browserApiOrigin } from "@/lib/public-api-origin";
import type { PostSummary } from "@/lib/types";


export function NewsletterForm({
  placeholder = "Email address...",
  buttonLabel = "Sign Up"
}: { placeholder?: string; buttonLabel?: string } = {}) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [message, setMessage] = useState("");
  const [captchaConfig,setCaptchaConfig]=useState<RecaptchaSiteConfig|undefined>(undefined);
  const [configError,setConfigError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [widgetAttempt,setWidgetAttempt]=useState(0);
  const [verification,setVerification]=useState<LoginCheckboxToken|null>(null);
  const mode=captchaConfig===undefined?"loading":inlineRecaptchaMode(captchaConfig,"newsletter");
  const checkboxKey=mode==="checkbox"?captchaConfig?.siteKey:undefined;
  const verified=Boolean(checkboxKey&&verification?.siteKey===checkboxKey&&verification.token);
  const onToken=useCallback((token:string)=>setVerification(checkboxKey&&token?{siteKey:checkboxKey,token}:null),[checkboxKey]);
  const apiOrigin = browserApiOrigin;
  useEffect(()=>{
    let live=true;
    setConfigError(false);
    void fetchRecaptchaConfig(apiOrigin()).then(config=>{if(live){setCaptchaConfig(config);setConfigError(false);}}).catch(()=>{if(live){setCaptchaConfig(undefined);setConfigError(true);}});
    return()=>{live=false;};
  },[attempt]);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if(status==="loading")return;
    setStatus("loading");
    setMessage("");
    try {
      const origin=apiOrigin();
      const fresh=await fetchRecaptchaConfig(origin);
      setCaptchaConfig(fresh);
      const captchaToken=await requestInlineRecaptchaToken(fresh,"newsletter",verification);
      const res = await fetch(`${origin}/api/newsletter/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, captchaToken })
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "Subscription failed");
      setStatus("success");
      setMessage(data.message || "Subscribed successfully!");
      setEmail("");
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof Error ? err.message : "Could not subscribe");
    } finally {
      // Tokens are one-use; expiry and failed attempts always require a new token.
      setVerification(null);setWidgetAttempt(value=>value+1);
    }
  }
  return (
    <form onSubmit={onSubmit}>
      <div className="mb-2">
        <input className="form-control w-100 text-center" placeholder={placeholder} aria-label={placeholder.trim() || "Email address"}
          type="email" autoComplete="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      {checkboxKey&&<div className="mb-2"><InlineRecaptcha key={checkboxKey+":"+widgetAttempt} siteKey={checkboxKey} onToken={onToken} fullWidth/></div>}
      {(configError||mode==="unavailable")&&<p role="alert" className="small text-danger">Security verification could not load. <button type="button" onClick={()=>setAttempt(x=>x+1)}>Retry verification</button></p>}
      <button className="btn btn-default btn-full" type="submit" disabled={status==="loading"||mode==="loading"||mode==="unavailable"||(mode==="checkbox"&&!verified)}>
        {status === "loading" ? "Subscribing..." : buttonLabel}
      </button>
      {message ? (
        <p role={status==="error"?"alert":"status"} className={`mt-2 mb-0 small text-center ${status === "error" ? "text-danger" : "text-success"}`}>{message}</p>
      ) : null}
    </form>
  );
}

export function CommentForm({ postId }: { postId: number }) {
  const [authorName, setAuthorName] = useState("");
  const [authorEmail, setAuthorEmail] = useState("");
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<{ type: "idle" | "loading" | "success" | "error"; text: string }>({
    type: "idle",
    text: ""
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (status.type === "loading") return;
    setStatus({ type: "loading", text: "" });
    try {
      const captchaToken = await requestRecaptchaToken(browserApiOrigin(), "comment");
      const res = await fetch(`${browserApiOrigin()}/api/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          post_id: postId,
          author_name: authorName,
          author_email: authorEmail,
          content,
          captchaToken
        })
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not post comment");
      setStatus({ type: "success", text: "Comment submitted and awaiting moderation." });
      setAuthorName("");
      setAuthorEmail("");
      setContent("");
    } catch (err) {
      setStatus({ type: "error", text: err instanceof Error ? err.message : "Failed to submit comment" });
    }
  }

  return (
    <form id="comment-form" className="comment-form" onSubmit={onSubmit}>
      {status.text ? (
        <div role={status.type === "error" ? "alert" : "status"} className={`alert ${status.type === "error" ? "alert-danger" : "alert-success"} mb-3`}>
          {status.text}
        </div>
      ) : null}
      <div className="row">
        <div className="column col-md-12">
          <div className="form-group">
            <textarea
              className="form-control"
              rows={4}
              placeholder="Your comment here..."
              aria-label="Your comment"
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </div>
        </div>
        <div className="column col-md-6">
          <div className="form-group">
            <input
              type="text"
              className="form-control"
              placeholder="Your name"
              aria-label="Your name"
              autoComplete="name"
              required
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
            />
          </div>
        </div>
        <div className="column col-md-6">
          <div className="form-group">
            <input
              type="email"
              className="form-control"
              placeholder="Email address"
              aria-label="Email address"
              autoComplete="email"
              required
              value={authorEmail}
              onChange={(e) => setAuthorEmail(e.target.value)}
            />
          </div>
        </div>
      </div>
      <button type="submit" className="btn btn-default" disabled={status.type === "loading"}>
        {status.type === "loading" ? "Submitting..." : "Submit"}
      </button>
    </form>
  );
}

export function SocialShareButton({ slug, title }: { slug: string; title: string }) {
  const [open, setOpen] = useState(false);
  const encodedTitle = encodeURIComponent(title);
  const [shareOrigin, setShareOrigin] = useState(process.env.NEXT_PUBLIC_SITE_URL || "");
  useEffect(() => { if (!process.env.NEXT_PUBLIC_SITE_URL) setShareOrigin(window.location.origin); }, []);
  const encodedUrl = encodeURIComponent(`${shareOrigin.replace(/\/$/, "")}/blog/${slug}`);

  return (
    <div className="social-share me-auto">
      <button
        type="button"
        className={`toggle-button ${open ? "icon-close" : "icon-share"}`}
        aria-label="Toggle share options"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      />
      <ul className={`icons list-unstyled list-inline mb-0 ${open ? "visible" : ""}`}>
        <li className="list-inline-item">
          <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`} target="_blank" rel="noopener noreferrer" aria-label="Share on Facebook">
            <i className="fab fa-facebook-f" />
          </a>
        </li>
        <li className="list-inline-item">
          <a href={`https://x.com/intent/tweet?text=${encodedTitle}&url=${encodedUrl}`} target="_blank" rel="noopener noreferrer" aria-label="Share on X">
            <XIcon />
          </a>
        </li>
        <li className="list-inline-item">
          <a href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`} target="_blank" rel="noopener noreferrer" aria-label="Share on LinkedIn">
            <i className="fab fa-linkedin-in" />
          </a>
        </li>
      </ul>
    </div>
  );
}

export function HeroTabs({ popular, recent, popularLabel, recentLabel }: {
  popular: PostSummary[];
  recent: PostSummary[];
  popularLabel: string;
  recentLabel: string;
}) {
  const [tab, setTab] = useState<"popular" | "recent">("popular");
  const tabsId = useId();
  const popularRef = useRef<HTMLButtonElement>(null);
  const recentRef = useRef<HTMLButtonElement>(null);
  const list = tab === "popular" ? popular : recent;
  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    let next: "popular" | "recent";
    if (event.key === "Home") next = "popular";
    else if (event.key === "End") next = "recent";
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") next = tab === "popular" ? "recent" : "popular";
    else return;
    event.preventDefault();
    setTab(next);
    (next === "popular" ? popularRef.current : recentRef.current)?.focus();
  }

  return (
    <div className="post-tabs rounded bordered">
      <ul className="nav nav-tabs nav-pills nav-fill" role="tablist" aria-label="Featured post lists">
        <li className="nav-item" role="presentation">
          <button
            type="button"
            ref={popularRef}
            id={`${tabsId}-popular`}
            role="tab"
            aria-selected={tab === "popular"}
            aria-controls={`${tabsId}-panel`}
            tabIndex={tab === "popular" ? 0 : -1}
            className={`nav-link ${tab === "popular" ? "active" : ""}`}
            onKeyDown={handleTabKey}
            onClick={() => setTab("popular")}
          >
            {popularLabel}
          </button>
        </li>
        <li className="nav-item" role="presentation">
          <button
            type="button"
            ref={recentRef}
            id={`${tabsId}-recent`}
            role="tab"
            aria-selected={tab === "recent"}
            aria-controls={`${tabsId}-panel`}
            tabIndex={tab === "recent" ? 0 : -1}
            className={`nav-link ${tab === "recent" ? "active" : ""}`}
            onKeyDown={handleTabKey}
            onClick={() => setTab("recent")}
          >
            {recentLabel}
          </button>
        </li>
      </ul>
      <div className="tab-content">
        <div className="tab-pane fade show active d-flex flex-column justify-content-between h-100"
          id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`}>
          {list.slice(0, 4).map((post) => (
            <div key={post.id} className="post post-list-sm circle">
              <div className="thumb circle">
                <Link href={`/blog/${post.slug}`}>
                  <div className="inner">
                    <Image
                      src={post.featured_image} unoptimized={shouldServeMediaDirectly(post.featured_image)}
                      alt={post.title}
                      width={60}
                      height={60}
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
    </div>
  );
}
