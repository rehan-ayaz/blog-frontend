"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import AdminPasswordField from "@/components/admin/AdminPasswordField";
import { canSaveNewPassword } from "@/backend/src/password-policy";
import { useRouter } from "next/navigation";
import { adminApiOrigin, adminFetch } from "@/lib/admin-api";
import { requestRecaptchaToken } from "@/components/public/recaptcha";
import { trackGoogleAuth } from "@/components/public/google-auth-event";

export default function AdminRegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [allowMedium, setAllowMedium] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSaveNewPassword(password, allowMedium)) { setError("Choose a stronger password or explicitly allow a Medium password."); return; }
    setError("");
    setLoading(true);
    try {
      const captchaToken = await requestRecaptchaToken(adminApiOrigin(), "signup");
      await adminFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ name, email, password, allowMediumPassword: allowMedium, captchaToken })
      });
      trackGoogleAuth("sign_up");
      router.push("/admin");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ad-auth-wrapper">
      <div className="ad-auth-box">
        <div className="row align-items-center">
          <div className="col-xl-6 col-lg-6 col-md-12 col-sm-12 col-12">
            <div className="ad-auth-img">
              <img src="/admin-assets/images/auth-img1.png" alt="ContentFlow" />
            </div>
          </div>
          <div className="col-xl-6 col-lg-6 col-md-12 col-sm-12 col-12">
            <div className="ad-auth-content" style={{ padding: "40px 50px 40px 20px" }}>
              <form onSubmit={onSubmit}>
                <h2>Create Account</h2>
                <p>Register a new ContentFlow author account.</p>
                {error ? <div className="alert alert-danger py-2">{error}</div> : null}
                <div className="ad-auth-form">
                  <div className="ad-auth-feilds mb-3">
                    <input
                      type="text"
                      placeholder="Full Name"
                      className="ad-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                    <span className="ad-auth-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    </span>
                  </div>
                  <div className="ad-auth-feilds mb-3">
                    <input
                      type="email"
                      placeholder="Email Address"
                      className="ad-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                    <span className="ad-auth-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="2" y="4" width="20" height="16" rx="2" />
                        <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                      </svg>
                    </span>
                  </div>
                  <AdminPasswordField id="register-password" mode="new" variant="auth" label="Password"
                    placeholder="Password" value={password} onChange={setPassword} required disabled={loading}
                    allowMedium={allowMedium} onAllowMediumChange={setAllowMedium} />
                </div>
                <div className="ad-auth-btn mt-4 d-flex flex-wrap align-items-center justify-content-between gap-3">
                  <button type="submit" className="ad-btn ad-login-member" disabled={loading || !canSaveNewPassword(password, allowMedium)}>
                    {loading ? "Creating..." : "Register"}
                  </button>
                  <p className="ad-register-text mb-0">
                    Already have an account? <Link href="/cf-panel">Sign In</Link>
                  </p>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
