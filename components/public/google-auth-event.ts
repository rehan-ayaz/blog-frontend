export const googleAuthEventKey = "contentflow-google-auth-event";

export function trackGoogleAuth(event: "login" | "sign_up") {
  try {
    const consent = JSON.parse(localStorage.getItem("contentflow-privacy-v1") ?? "null");
    if (consent?.analytics === true) sessionStorage.setItem(googleAuthEventKey, event);
  } catch { /* Analytics must never interfere with authentication. */ }
}
