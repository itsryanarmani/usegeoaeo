import type { BotReachabilityResult, PageSnapshot } from "./types.js";
import {
  HTML_ACCEPT,
  type AuditFetchPolicy as Policy,
  type OpenAuditOptions,
} from "./fetch-guard.js";
import { LIVE_AI_BOTS, blockedAgents } from "./robots-policy.js";

export interface FetchedText {
  status: number;
  text: string;
  contentType: string;
  xRobotsTag: string;
}

export type Fetcher = (
  rawUrl: string,
  policy: Policy,
  options?: OpenAuditOptions,
) => Promise<FetchedText>;

const WAF_CHALLENGE_PATTERNS = [
  /attention required!\s*\|\s*cloudflare/i,
  /cf-browser-verification/i,
  /just a moment\.\.\./i,
  /challenge-platform/i,
  /_cf_chl_opt/i,
  /checking your browser/i,
  /ddos protection by cloudflare/i,
  /sorry,\s*you have been blocked/i,
  /enable javascript and cookies to continue/i,
];

const ASSET_EXTENSION = /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|pdf|zip|xml|json|txt|woff2?)$/i;

export function isWafChallenge(fetched: FetchedText): boolean {
  if (fetched.status !== 403 && fetched.status !== 429 && fetched.status !== 503) return false;
  if (!fetched.text) return true;
  if (WAF_CHALLENGE_PATTERNS.some((pattern) => pattern.test(fetched.text))) return true;
  return /<meta\b[^>]*noindex/i.test(fetched.text);
}

export function resolveOnTarget(rawUrl: string, target: URL): string | undefined {
  try {
    const loc = new URL(rawUrl, target.href);
    return `${target.origin}${loc.pathname}${loc.search}${loc.hash}`;
  } catch {
    return undefined;
  }
}

function pathPrefix(rawUrl: string): string {
  try {
    const seg = new URL(rawUrl).pathname.split("/").filter(Boolean)[0];
    return seg ? `/${seg}` : "/";
  } catch {
    return "/";
  }
}

interface BucketPickState {
  used: Set<string>;
  usedPrefixes: Set<string>;
  uniquePrefixOnly: boolean;
}

function pickFromBucket(
  bucket: string[],
  cursor: number,
  state: BucketPickState,
): { candidate?: string; nextCursor: number } {
  const { used, usedPrefixes, uniquePrefixOnly } = state;
  let idx = cursor;
  while (idx < bucket.length) {
    const candidate = bucket[idx];
    idx += 1;
    if (used.has(candidate)) continue;
    const prefix = pathPrefix(candidate);
    if (uniquePrefixOnly && usedPrefixes.has(prefix)) continue;
    used.add(candidate);
    usedPrefixes.add(prefix);
    return { candidate, nextCursor: idx };
  }
  return { nextCursor: idx };
}

export function selectDiverseSitemapUrls(
  buckets: string[][],
  target: URL,
  seen: Set<string>,
  limit = 4,
): string[] {
  const normalized = buckets.map((bucket) =>
    bucket
      .map((raw) => resolveOnTarget(raw, target))
      .filter((url): url is string => typeof url === "string" && url.length > 0 && !seen.has(url)),
  );
  const picked: string[] = [];
  const used = new Set<string>(seen);
  const usedPrefixes = new Set<string>();

  for (const uniquePrefixOnly of [true, false]) {
    const cursors = normalized.map(() => 0);
    let progressed = true;
    while (picked.length < limit && progressed) {
      progressed = false;
      for (let i = 0; i < normalized.length && picked.length < limit; i += 1) {
        const res = pickFromBucket(normalized[i], cursors[i], {
          used,
          usedPrefixes,
          uniquePrefixOnly,
        });
        cursors[i] = res.nextCursor;
        if (res.candidate) {
          picked.push(res.candidate);
          progressed = true;
        }
      }
    }
  }
  return picked;
}

export async function probeBotReachability(
  base: string,
  robotsTxt: string,
  policy: Policy,
  fetchOne: Fetcher,
): Promise<BotReachabilityResult[]> {
  const disallowed = new Set(blockedAgents(robotsTxt, LIVE_AI_BOTS));
  return Promise.all(
    LIVE_AI_BOTS.map(async (bot) => {
      const fetched = await fetchOne(base, policy, {
        headers: { "user-agent": bot, accept: HTML_ACCEPT },
      });
      const blocked =
        fetched.status === 403 ||
        fetched.status === 429 ||
        fetched.status === 503 ||
        isWafChallenge(fetched);
      return {
        bot,
        status: fetched.status,
        contentType: fetched.contentType,
        blocked,
        robotsAllowed: !disallowed.has(bot),
      };
    }),
  );
}

function normalizeInternalHref(rawHref: string, pageUrl: string, target: URL): string | undefined {
  const raw = rawHref.trim();
  if (!raw || /^(?:mailto:|tel:|javascript:|data:)/i.test(raw)) return undefined;
  try {
    const resolved = new URL(raw, pageUrl);
    if (resolved.origin !== target.origin || ASSET_EXTENSION.test(resolved.pathname))
      return undefined;
    resolved.hash = "";
    return resolved.href;
  } catch {
    return undefined;
  }
}

function extractInternalLinks(pages: PageSnapshot[], target: URL, maxLinks = 6): string[] {
  const seen = new Set<string>(
    pages.map((p) => {
      try {
        return new URL(p.url).href;
      } catch {
        return p.url;
      }
    }),
  );
  const links: string[] = [];
  for (const page of pages) {
    if (!page.isHtml) continue;
    for (const match of page.source.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
      const href = normalizeInternalHref(match[1], page.url, target);
      if (!href || seen.has(href)) continue;
      seen.add(href);
      links.push(href);
      if (links.length >= maxLinks) return links;
    }
  }
  return links;
}

export async function checkBrokenInternalLinks(
  pages: PageSnapshot[],
  target: URL,
  policy: Policy,
  fetchOne: Fetcher,
): Promise<string[]> {
  const candidates = extractInternalLinks(pages, target, 6);
  if (candidates.length === 0) return [];
  const results = await Promise.all(
    candidates.map(async (url) => {
      let res = await fetchOne(url, policy, { method: "HEAD", headers: { accept: HTML_ACCEPT } });
      if (res.status === 405 || res.status === 501) {
        res = await fetchOne(url, policy, { headers: { accept: HTML_ACCEPT } });
      }
      return res.status >= 400 ? url : undefined;
    }),
  );
  return results.filter((url): url is string => Boolean(url));
}
