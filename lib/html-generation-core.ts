// Shared pieces of the AI HTML generators: the Azure model and the sanitiser
// every generated document goes through before it may reach an iframe.
//
// Used by /api/generate-html (AI 生成圖解) and /api/custom-tools/generate
// (老師自訂工具 apps). No "server-only" import on purpose: the generation check
// script loads this file with tsx. Importing it reads no environment variable;
// the provider is created on the first htmlGenModel() call.

import { createAzure } from "@ai-sdk/azure";
import type { LanguageModel } from "ai";

export const HTML_GEN_DEPLOYMENT =
  process.env.AZURE_OPENAI_HTML_DEPLOYMENT ??
  process.env.AZURE_OPENAI_DEPLOYMENT ??
  "gpt-5.3-codex";

let htmlGenProvider: ReturnType<typeof createAzure> | null = null;

/**
 * Dedicated Azure provider for the HTML generators.
 * Uses gpt-5.3-codex with API version 2026-02-24, independent from the shared
 * AZURE_OPENAI_DEPLOYMENT used by the other subjects. Falls back to the shared
 * config when the HTML-specific env vars are not set.
 */
export function htmlGenModel(): LanguageModel {
  htmlGenProvider ??= createAzure({
    resourceName: process.env.AZURE_RESOURCE_NAME,
    apiKey: process.env.AZURE_API_KEY,
    // Azure codex models use the Responses API, which @ai-sdk/azure v3 serves via
    // the new /openai/v1 endpoint. That endpoint only accepts api-version=preview
    // (dated versions like 2025-04-01-preview are rejected / 404 on this path).
    apiVersion: process.env.AZURE_OPENAI_HTML_API_VERSION ?? "preview",
  });
  return htmlGenProvider(HTML_GEN_DEPLOYMENT);
}

export function stripCodeFences(html: string): string {
  return html
    .replace(/^```html\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

/**
 * Whitelist of trusted external hosts that generated tools are allowed to load
 * scripts / styles / fonts from. Using a whitelist (rather than a blocklist of
 * known-bad hosts) keeps the generated HTML small — the model can pull in well
 * known libraries (KaTeX, Chart.js, MathJax, …) from a pinned CDN instead of
 * re-implementing everything inline — while still guaranteeing that compromised
 * hosts such as polyfill.io can never sneak in.
 *
 * A reference is allowed when its host exactly matches an entry below or is a
 * subdomain of one. Relative paths, data: / blob: URLs and in-page anchors are
 * always allowed (they are not external).
 */
export const ALLOWED_EXTERNAL_HOSTS = [
  "cdn.jsdelivr.net",
  "unpkg.com",
  "cdnjs.cloudflare.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
];

/** Extract the lowercased host from an absolute or protocol-relative URL. */
export function getExternalHost(url: string): string | null {
  const match = url.trim().match(/^(?:https?:)?\/\/([^/?#]+)/i);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Returns true when the reference is safe to keep: either it is not an external
 * URL at all (relative / data: / blob: / anchor) or its host is on the
 * whitelist (exact match or subdomain).
 */
export function isAllowedExternalUrl(url: string): boolean {
  const host = getExternalHost(url);
  if (!host) return true; // not an external absolute URL
  return ALLOWED_EXTERNAL_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

/**
 * Strip any <script src="..."> / <link href="..."> that points at a host which
 * is not on the whitelist. The system prompt already tells the model which CDNs
 * are permitted, but we defensively enforce it server-side so a stray external
 * reference (e.g. the compromised polyfill.io) can never reach the iframe.
 */
export function removeDisallowedExternalAssets(html: string): string {
  return (
    html
      // Drop full <script ...></script> blocks whose src is not whitelisted.
      .replace(/<script\b[^>]*\bsrc\s*=\s*(['"])(.*?)\1[^>]*>[\s\S]*?<\/script>/gi, (match, _q, src) =>
        isAllowedExternalUrl(src) ? match : ""
      )
      // Drop self-closing / void <script src=...> tags too.
      .replace(/<script\b[^>]*\bsrc\s*=\s*(['"])(.*?)\1[^>]*\/?>/gi, (match, _q, src) =>
        isAllowedExternalUrl(src) ? match : ""
      )
      // Drop <link ... href="..."> (stylesheets, preconnect, preload, …) that
      // point at a non-whitelisted host.
      .replace(/<link\b[^>]*\bhref\s*=\s*(['"])(.*?)\1[^>]*\/?>/gi, (match, _q, href) =>
        isAllowedExternalUrl(href) ? match : ""
      )
  );
}

/**
 * Strip code fences and non-whitelisted external assets, and wrap a fragment
 * in a full document. The defaults reproduce the AI 生成圖解 wrapper.
 */
export function ensureHtmlDocument(
  html: string,
  fallbackTitle = "AI 生成圖解",
  lang = "zh-Hant",
): string {
  const cleaned = removeDisallowedExternalAssets(stripCodeFences(html));
  if (/<!doctype html>/i.test(cleaned) || /<html[\s>]/i.test(cleaned)) {
    return cleaned;
  }

  // The title can come from the model and is added after sanitising, so it is
  // escaped (a "</title><script src=…>" title would otherwise skip the whitelist).
  const escape = (text: string) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  return `<!doctype html>
<html lang="${escape(lang)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escape(fallbackTitle)}</title>
  </head>
  <body>
    ${cleaned}
  </body>
</html>`;
}
