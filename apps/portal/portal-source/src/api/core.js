// Browser API client for core; keeps endpoint and fetch details out of the screens.
import { getLocalPreviewResponse } from "../preview-api.js";

export function portalApiUrl(url) {
  const standalone = /^santipruebas(?:--[^.]+)?\.netlify\.app$/i.test(window.location.hostname);
  return url.startsWith("/api/") && !standalone ? "/portal" + url : url;
}

async function request(method, url, body) {
  const preview = await getLocalPreviewResponse(method, url, body);
  if (preview?.active) return preview.data;
  const opts = { method, credentials: "same-origin", headers: {} };
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  // Each app's functions are mounted under its own path prefix on the shared Robin site.
  const publicUrl = portalApiUrl(url);
  const resp = await fetch(publicUrl, opts);
  let data = null;
  try { data = await resp.json(); } catch (error) { console.warn("[api] optional operation failed", error && error.message); }
  if (!resp.ok) {
    const err = new Error(
      (data && (data.error + (data.detail ? ": " + data.detail : ""))) ||
        "HTTP " + resp.status
    );
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request("GET", url),
  post: (url, body) => request("POST", url, body),
};
