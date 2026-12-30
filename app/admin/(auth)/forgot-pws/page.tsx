import Link from "next/link";

export default function AdminForgotPasswordPage() {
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
              <h2>Reset Password</h2>
              <p>Ask your administrator to reset your password.</p>
              <Link href="/cf-panel" className="ad-btn ad-login-member mt-3">
                Back to sign in
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
