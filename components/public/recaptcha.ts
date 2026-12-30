import { recaptchaSiteConfig, type RecaptchaAction, type RecaptchaVersion, type RecaptchaSiteConfig } from "@/backend/src/google/recaptcha-contracts";

type EnterpriseCaptcha = {
  ready(callback: () => void): void;
  execute(siteKey: string, options: { action: RecaptchaAction }): Promise<string>;
};
type ClassicCaptcha = EnterpriseCaptcha & {
  render(node: HTMLElement, options: Record<string, unknown>): number;
  reset(widget: number): void;
};

const unavailable = () => new Error("Security verification is temporarily unavailable. Try again shortly.");
let loading: { key: string; promise: Promise<EnterpriseCaptcha | ClassicCaptcha> } | undefined;

function loadRecaptcha(siteKey: string, version: RecaptchaVersion) {
  const key = `${version}:${siteKey}`;
  if (loading?.key === key) return loading.promise;
  const v2 = version === "v2_checkbox" || version === "v2_invisible";
  const script = document.createElement("script");
  script.src = `https://www.google.com/recaptcha/${version === "enterprise" ? "enterprise" : "api"}.js?render=${v2 ? "explicit" : encodeURIComponent(siteKey)}`;
  script.async = true;
  script.nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
  const promise = new Promise<EnterpriseCaptcha | ClassicCaptcha>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(unavailable()), 8000);
    script.onload = () => {
      const root = (window as Window & { grecaptcha?: ClassicCaptcha & { enterprise?: EnterpriseCaptcha } }).grecaptcha;
      const api = version === "enterprise" ? root?.enterprise : root;
      if (!api) {
        clearTimeout(timer);
        reject(unavailable());
        return;
      }
      api.ready(() => {
        clearTimeout(timer);
        resolve(api);
      });
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(unavailable());
    };
    document.head.append(script);
  }).catch((error: unknown) => {
    script.remove();
    if (loading?.key === key) loading = undefined;
    throw error;
  });
  loading = { key, promise };
  return promise;
}

function challenge(api: ClassicCaptcha, siteKey: string, invisible: boolean) {
  return new Promise<string>((resolve, reject) => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "Security verification");
    const widget = document.createElement("div");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    const root = invisible ? document.createElement("div") : dialog;
    root.append(widget, cancel);
    let id: number | undefined;
    let settled = false;
    const finish = (token?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { if (id !== undefined) api.reset(id); } finally { root.remove(); }
      if (token) resolve(token);
      else reject(unavailable());
    };
    const timer = window.setTimeout(() => finish(), 120000);
    cancel.addEventListener("click", () => finish());
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(); });
    document.body.append(root);
    try {
      if (!invisible) dialog.showModal();
      id = api.render(widget, { sitekey: siteKey, size: invisible ? "invisible" : "compact", callback: (token: string) => finish(token),
        "expired-callback": () => finish(), "error-callback": () => finish() });
      if (invisible) void (api.execute as unknown as (widget: number) => void)(id);
    } catch { finish(); }
  });
}

export async function fetchRecaptchaConfig(apiOrigin = ""): Promise<RecaptchaSiteConfig> {
  const res = await fetch(`${apiOrigin}/api/google/recaptcha/site-config`, { cache: "no-store", signal: AbortSignal.timeout(5000) })
    .catch(() => { throw unavailable(); });
  if (!res.ok) throw unavailable();
  const { config } = await res.json();
  const parsed = recaptchaSiteConfig.safeParse(config);
  if (!parsed.success) throw unavailable();
  return parsed.data;
}

export type RecaptchaCheckboxSize = "normal" | "compact";
type CheckboxAppearance = { theme: "light" | "dark"; size: RecaptchaCheckboxSize };

/** Render a real Google checkbox into a form field. Its token never enters form values. */
export function mountRecaptchaCheckbox(node: HTMLElement, siteKey: string, appearance: CheckboxAppearance, onToken: (token: string) => void, onError: () => void) {
  let active = true;
  let widget: number | undefined;
  let api: ClassicCaptcha | undefined;
  void loadRecaptcha(siteKey, "v2_checkbox").then(loaded => {
    if (!active) return;
    api = loaded as ClassicCaptcha;
    const host = document.createElement("div");
    node.replaceChildren(host);
    widget = api.render(host, {
      sitekey: siteKey,
      size: appearance.size,
      theme: appearance.theme,
      callback: (token: string) => { if (active) onToken(token); },
      "expired-callback": () => { if (active) onToken(""); },
      "error-callback": () => { if (active) { onToken(""); onError(); } }
    });
  }).catch(() => { if (active) { onToken(""); onError(); } });
  return () => {
    active = false;
    try { if (widget !== undefined) api?.reset(widget); } catch { /* widget already detached */ }
    node.replaceChildren();
    onToken("");
  };
}

async function requestTokenForConfig(config: RecaptchaSiteConfig, action: RecaptchaAction, explicitProtection = false): Promise<string | undefined> {
  if (!config) {
    if (explicitProtection) throw unavailable();
    return undefined;
  }
  if (!explicitProtection && !config.forms.includes(action)) return undefined;
  if (!config.available) throw unavailable();
  const { siteKey, version } = config;
  const api = await loadRecaptcha(siteKey, version);
  if (version === "v2_checkbox" || version === "v2_invisible") return challenge(api as ClassicCaptcha, siteKey, version === "v2_invisible");
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(unavailable()), 8000);
    api.execute(siteKey, { action }).then(resolve, () => reject(unavailable())).finally(() => clearTimeout(timeout));
  });
}


export async function requestRecaptchaToken(apiOrigin: string, action: RecaptchaAction, explicitProtection = false): Promise<string | undefined> {
  return requestTokenForConfig(await fetchRecaptchaConfig(apiOrigin), action, explicitProtection);
}

export type LoginCheckboxToken = { siteKey: string; token: string };

export function loginRecaptchaMode(config: RecaptchaSiteConfig): "off" | "unavailable" | "checkbox" | "automatic" {
  if (!config || !config.forms.includes("login")) return "off";
  if (!config.available) return "unavailable";
  return config.version === "v2_checkbox" ? "checkbox" : "automatic";
}

/** Login never opens the classic checkbox dialog. Only the inline widget can supply that token. */
export async function requestLoginRecaptchaToken(config: RecaptchaSiteConfig, verification: LoginCheckboxToken | null): Promise<string | undefined> {
  const mode = loginRecaptchaMode(config);
  if (mode === "unavailable") throw unavailable();
  if (mode === "off") return undefined;
  if (mode === "checkbox") {
    if (!verification?.token || verification.siteKey !== config?.siteKey) {
      throw new Error("Complete the reCAPTCHA checkbox before signing in.");
    }
    return verification.token;
  }
  return requestTokenForConfig(config, "login");
}

export function inlineRecaptchaMode(config:RecaptchaSiteConfig,action:RecaptchaAction):"off"|"unavailable"|"checkbox"|"automatic"{
  if(!config||!config.forms.includes(action))return"off";
  if(!config.available)return"unavailable";
  return config.version==="v2_checkbox"?"checkbox":"automatic";
}
export async function requestInlineRecaptchaToken(config:RecaptchaSiteConfig,action:RecaptchaAction,verification:LoginCheckboxToken|null):Promise<string|undefined>{
  const mode=inlineRecaptchaMode(config,action);
  if(mode==="unavailable")throw unavailable();
  if(mode==="off")return undefined;
  if(mode==="checkbox"){
    if(!verification?.token||verification.siteKey!==config?.siteKey)throw new Error("Complete the reCAPTCHA checkbox before submitting.");
    return verification.token;
  }
  return requestTokenForConfig(config,action);
}
