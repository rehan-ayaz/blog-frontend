"use client";

import { useCallback, useContext, useEffect, useState, type FormEvent } from "react";
import { AdminBrand } from "@/app/admin/(auth)/brand";
import Link from "next/link";
import AdminPasswordField from "@/components/admin/AdminPasswordField";
import { useRouter } from "next/navigation";
import { adminApiOrigin, adminFetch } from "@/lib/admin-api";
import { fetchRecaptchaConfig, loginRecaptchaMode, requestLoginRecaptchaToken, type LoginCheckboxToken } from "@/components/public/recaptcha";
import { InlineRecaptcha } from "@/components/public/InlineRecaptcha";
import type { RecaptchaSiteConfig } from "@/backend/src/google/recaptcha-contracts";
import { trackGoogleAuth } from "@/components/public/google-auth-event";

export default function AdminLoginPage() {
  const router = useRouter();
  const brand = useContext(AdminBrand);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [captchaConfig, setCaptchaConfig] = useState<RecaptchaSiteConfig | undefined>(undefined);
  const [captchaError, setCaptchaError] = useState("");
  const [configAttempt, setConfigAttempt] = useState(0);
  const [checkboxAttempt, setCheckboxAttempt] = useState(0);
  const [verification, setVerification] = useState<LoginCheckboxToken | null>(null);
  const captchaMode = captchaConfig === undefined ? "loading" : loginRecaptchaMode(captchaConfig);
  const checkboxKey = captchaMode === "checkbox" ? captchaConfig?.siteKey : undefined;
  const verified = Boolean(checkboxKey && verification?.siteKey === checkboxKey && verification.token);
  const onCheckboxToken = useCallback((token: string) => {
    setVerification(checkboxKey && token ? { siteKey: checkboxKey, token } : null);
  }, [checkboxKey]);

  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void fetchRecaptchaConfig(adminApiOrigin()).then(config => {
        if (!active || current !== generation) return;
        setCaptchaConfig(config);
        setCaptchaError("");
      }).catch(() => {
        if (!active || current !== generation) return;
        setCaptchaConfig(undefined);
        setCaptchaError("Security verification could not be loaded. Retry before signing in.");
      });
    };
    refresh();
    // A return from the settings tab detects newly connected or changed protection.
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; document.removeEventListener("visibilitychange", onVisible); };
  }, [configAttempt]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (loading) return;
    const loginIdentifier = identifier.trim();
    const validIdentifier = loginIdentifier.includes("@")
      ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginIdentifier)
      : /^[a-z0-9][a-z0-9._-]{2,63}$/.test(loginIdentifier.toLowerCase());
    if (!validIdentifier) { setError("Enter a valid email address or username."); return; }
    setLoading(true);
    let usedCheckbox = false;
    try {
      // Recheck server configuration so protection enabled or changed since page load
      // cannot fall back to an outdated checkbox or open the old modal.
      const current = await fetchRecaptchaConfig(adminApiOrigin());
      setCaptchaConfig(current);
      setCaptchaError("");
      const captchaToken = await requestLoginRecaptchaToken(current, verification);
      usedCheckbox = loginRecaptchaMode(current) === "checkbox";
      const session = await adminFetch<{ user?: { role?: string } }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier: loginIdentifier, password, captchaToken, rememberMe })
      });
      trackGoogleAuth("login");
      const role = session.user?.role;
      router.push(role === "subscriber" ? "/admin/profile" : role === "author" || role === "contributor" ? "/admin/posts" : "/admin");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in. Try again.");
    } finally {
      if (usedCheckbox) {
        setVerification(null);
        setCheckboxAttempt(value => value + 1);
      }
      setLoading(false);
    }
  }

  return (
    <div className="ad-auth-wrapper">
      <div className="ad-auth-box">
        <div className="row align-items-center">
          <div className="col-xl-6 col-lg-6 col-md-12 col-sm-12 col-12">
            <div className="ad-auth-img">
              <img src="/admin-assets/images/auth-img1.png" alt={brand} />
            </div>
          </div>
          <div className="col-xl-6 col-lg-6 col-md-12 col-sm-12 col-12">
            <div className="ad-auth-content" style={{ padding: "40px 50px 40px 20px" }}>
              <form onSubmit={onSubmit}>
                <h2>Welcome back</h2>
                <p>Sign in to access your {brand} Admin workspace.</p>
                {error ? <div className="alert alert-danger py-2" role="alert">{error}</div> : null}
                <div className="ad-auth-form">
                  <div className="ad-auth-feilds mb-3">
                    <input
                      type="text"
                      placeholder="Email or username"
                      aria-label="Email or username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={254}
                      className="ad-input"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      required
                    />
                    <span className="ad-auth-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="2" y="4" width="20" height="16" rx="2" />
                        <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                      </svg>
                    </span>
                  </div>
                  <AdminPasswordField id="login-password" mode="existing" variant="auth" label="Password"
                    placeholder="Password" value={password} onChange={setPassword} required />
                </div>
                <div className="d-flex justify-content-between align-items-center mt-2">
                  <label className="ad-checkbox mb-0">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    <span>Remember me</span>
                  </label>
                  <Link href="/admin/forgot-pws" className="ad-forgot-link">Forgot password?</Link>
                </div>
                {captchaError ? <div className="mt-3" role="alert">
                  {captchaError} <button type="button" className="ad-forgot-link border-0 bg-transparent p-0" onClick={() => setConfigAttempt(value => value + 1)}>Retry verification</button>
                </div> : captchaMode === "loading" ? <p className="mt-3" role="status">Loading security verification...</p>
                  : captchaMode === "unavailable" ? <div className="mt-3" role="alert">Security verification is temporarily unavailable. <button type="button" className="ad-forgot-link border-0 bg-transparent p-0" onClick={() => setConfigAttempt(value => value + 1)}>Retry verification</button></div>
                  : checkboxKey ? <div className="mt-3">
                    <InlineRecaptcha key={checkboxKey + ":" + checkboxAttempt} siteKey={checkboxKey} onToken={onCheckboxToken} />
                  </div> : null}
                <div className="ad-auth-btn mt-4 d-flex flex-wrap align-items-center justify-content-between gap-3">
                  <button type="submit" className="ad-btn ad-login-member" disabled={loading || Boolean(captchaError) || captchaMode === "loading" || captchaMode === "unavailable" || (captchaMode === "checkbox" && !verified)}>
                    {loading ? "Signing in…" : "Sign in"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
