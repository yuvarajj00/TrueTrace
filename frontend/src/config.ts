/**
 * Runtime frontend configuration.
 * In local Vite dev, empty base URL uses same-origin `/api/...` proxied to 127.0.0.1:8000.
 * In production split-origin (`app.` -> `api.`), set `VITE_API_BASE_URL=https://api.productensure.com`.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";

/**
 * Resolve the public Customer Verify Scanner PWA URL (`/app/`).
 * Derives `verify.<domain>/app/` from `portal.` / `app.` hosts automatically when
 * `VITE_VERIFY_BASE_URL` is not explicitly set.
 */
export function getCustomerVerifyScannerUrl(): string {
  const configured = (import.meta.env.VITE_VERIFY_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return `${configured.replace(/\/+$/, "")}/app/`;
  }
  if (typeof window !== "undefined") {
    const { protocol, hostname } = window.location;
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return `${protocol}//${hostname}:8000/app/`;
    }
    if (hostname.startsWith("portal.") || hostname.startsWith("app.")) {
      const domain = hostname.replace(/^(portal|app)\./, "");
      return `${protocol}//verify.${domain}/app/`;
    }
  }
  return "https://verify.productensure.com/app/";
}
