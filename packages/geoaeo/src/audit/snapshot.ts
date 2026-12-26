import type { PageSnapshot, TargetSnapshot } from "./types.js";
// prettier-ignore
import { BROWSER_USER_AGENT, HTML_ACCEPT, createFetchPolicy, destinationAllowed, openAudit, readLimited, type AuditFetchPolicy as Policy, type OpenAuditOptions } from "./fetch-guard.js";
import { looksLikeHtmlDocument } from "./check-predicates.js";
import { detectCdnManagedRobots } from "./robots-policy.js";
import {
  checkBrokenInternalLinks,
  isWafChallenge,
  probeBotReachability,
  resolveOnTarget,
  selectDiverseSitemapUrls,
  type FetchedText,
} from "./live-probes.js";

export { isWafChallenge, selectDiverseSitemapUrls, type FetchedText };

export { snapshotDirectory } from "./snapshot-dir.js";

const EMPTY_FETCH: FetchedText = {
  status: 0,
  text: "",
  contentType: "",
  xRobotsTag: "",
};
const MAX_REDIRECTS = 5;

/** `skipBody` drops an answer before its body counts against the byte budget. */
interface FetchOptions extends OpenAuditOptions {
  skipBody?: (response: Response) => boolean;
}

const isErrorAnswer = (response: Response) => response.status >= 400;
const isErrorOrHtml = (response: Response) =>
  isErrorAnswer(response) || /\bhtml\b/i.test(response.headers.get("content-type") ?? "");

function isMarkdownContentType(contentType: string): boolean {
  return /(?:^|;)\s*text\/markdown\b/i.test(contentType);
}

async function readBody(response: Response, current: URL, policy: Policy): Promise<FetchedText> {
  if (response.url && new URL(response.url).host !== current.host) {
    await response.body?.cancel().catch(() => undefined);
    return EMPTY_FETCH;
  }
  const text = await readLimited(response, policy);
  if (text === undefined) return EMPTY_FETCH;
  // prettier-ignore
  return { status: response.status, text, contentType: response.headers.get("content-type") ?? "", xRobotsTag: response.headers.get("x-robots-tag") ?? "" };
}

async function finishResponse(
  response: Response,
  current: URL,
  policy: Policy,
  options?: FetchOptions,
): Promise<FetchedText> {
  if (options?.skipBody?.(response)) {
    await response.body?.cancel().catch(() => undefined);
    return EMPTY_FETCH;
  }
  if (options?.method !== "HEAD") return readBody(response, current, policy);
  await response.body?.cancel().catch(() => undefined);
  return {
    status: response.status,
    text: "",
    contentType: response.headers.get("content-type") ?? "",
    xRobotsTag: response.headers.get("x-robots-tag") ?? "",
  };
}

async function fetchText(
  rawUrl: string,
  policy: Policy,
  options?: FetchOptions,
): Promise<FetchedText> {
  try {
    let current = new URL(rawUrl);
    let requestUrl = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!(await destinationAllowed(current, policy))) return EMPTY_FETCH;
      const response = await openAudit(requestUrl, current, policy, options);
      if (response.status < 300 || response.status >= 400) {
        return await finishResponse(response, current, policy, options);
      }
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location || hop === MAX_REDIRECTS) return EMPTY_FETCH;
      current = new URL(location, current);
      requestUrl = current.href;
    }
    return EMPTY_FETCH;
  } catch {
    return EMPTY_FETCH;
  }
}

function pageFromFetch(url: string, fetched: FetchedText): PageSnapshot {
  const contentType = fetched.contentType.toLowerCase();
  const isHtml =
    !contentType ||
    /(?:^|;)\s*(?:text\/html|application\/xhtml\+xml|text\/plain)\b/i.test(contentType);
  return { url, source: fetched.text, isHtml, xRobotsTag: fetched.xRobotsTag };
}

async function fetchSingleArtifact(
  base: string,
  paths: string[],
  policy: Policy,
  skipBody = isErrorAnswer,
): Promise<string> {
  for (const artifactPath of paths) {
    const result = await fetchText(`${base}${artifactPath}`, policy, { skipBody });
    if (result.status >= 200 && result.status < 400 && result.text) return result.text;
  }
  return "";
}

/** Crawlers read these only at the origin (RFC 9309, RFC 8615). */
const isOriginOnly = (path: string) => path === "/robots.txt" || path.startsWith("/.well-known/");

/**
 * Site files live at the origin, so auditing `/learn.html` must read
 * `/robots.txt`, not `/learn.html/robots.txt`. A site under a path, such as
 * `/docs`, keeps its own files first. An HTML answer under the path is an app
 * page, not a site file.
 */
async function fetchArtifacts(
  target: URL,
  base: string,
  policy: Policy,
): Promise<{ artifacts: Map<string, string>; ownSitemap: boolean }> {
  const artifactPaths: Array<[string, string[]]> = [
    ["llms.txt", ["/llms.txt"]],
    ["llms-full.txt", ["/llms-full.txt"]],
    ["ai.txt", ["/ai.txt"]],
    ["sitemap.xml", ["/sitemap.xml"]],
    ["robots.txt", ["/robots.txt"]],
    ["webmcp", ["/webmcp", "/webmcp.json"]],
    ["mcp-card", ["/.well-known/mcp/server-card.json", "/.well-known/mcp.json"]],
    ["agent-card", ["/.well-known/agent-card.json", "/.well-known/ai-plugin.json"]],
    ["agent-skills", ["/.well-known/agent-skills/index.json", "/.well-known/agent-skills.json"]],
    ["api-catalog", ["/.well-known/api-catalog"]],
    ["poppy", ["/.well-known/poppy.json"]],
  ];
  let ownSitemap = true;
  const entries = await Promise.all(
    artifactPaths.map(async ([name, paths]): Promise<[string, string]> => {
      if (target.pathname === "/" || paths.some(isOriginOnly))
        return [name, await fetchSingleArtifact(target.origin, paths, policy)];
      const own = await fetchSingleArtifact(base, paths, policy, isErrorOrHtml);
      if (own && !looksLikeHtmlDocument(own)) return [name, own];
      if (name === "sitemap.xml") ownSitemap = false;
      return [name, await fetchSingleArtifact(target.origin, paths, policy)];
    }),
  );
  const artifacts = new Map(entries);
  return { artifacts, ownSitemap };
}

function parseSitemapUrls(sitemap: string): string[] {
  return [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map((m) => m[1]).filter(Boolean);
}

function markdownAlternate(source: string, pageUrl: string): string | undefined {
  const match = source
    .match(/<link\b[^>]*>/gi)
    ?.find(
      (tag) =>
        /\brel\s*=\s*["']?alternate\b/i.test(tag) &&
        /\btype\s*=\s*["']?text\/markdown\b/i.test(tag),
    );
  const href = match?.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
  if (!href) return undefined;
  try {
    return new URL(href, pageUrl).href;
  } catch {
    return undefined;
  }
}

interface PageFetchOutcome {
  page?: PageSnapshot;
  blocked?: boolean;
  blockedReason?: string;
}

function outcomeFromFetch(url: string, fetched: FetchedText): PageFetchOutcome {
  if (isWafChallenge(fetched)) {
    return {
      blocked: true,
      blockedReason: `HTTP ${fetched.status} WAF/bot-challenge page detected on ${url}`,
    };
  }
  const page = pageFromFetch(url, fetched);
  return fetched.text && page.isHtml ? { page } : {};
}

async function fetchHtmlPage(
  url: string,
  policy: Policy,
  mirrors: string[],
): Promise<PageFetchOutcome> {
  const first = await fetchText(url, policy, {
    headers: { accept: HTML_ACCEPT },
  });
  if (isWafChallenge(first)) return outcomeFromFetch(url, first);
  if (first.status >= 200 && first.status < 400 && isMarkdownContentType(first.contentType)) {
    if (first.text && !mirrors.includes(url)) mirrors.push(url);
    const retry = await fetchText(url, policy, {
      headers: { "user-agent": BROWSER_USER_AGENT, accept: HTML_ACCEPT },
    });
    return outcomeFromFetch(url, retry);
  }
  return outcomeFromFetch(url, first);
}

async function fetchSitemapPages(
  { base, home }: { base: string; home: PageFetchOutcome },
  sitemap: string,
  policy: Policy,
  mirrors: string[],
) {
  const pages: PageSnapshot[] = [];
  if (home.blocked) return { pages, blocked: true, blockedReason: home.blockedReason };
  if (home.page) pages.push(home.page);
  let target: URL;
  try {
    target = new URL(base);
  } catch {
    return { pages, blocked: false };
  }
  const seen = new Set<string>([target.href]);
  const sitemapUrls = parseSitemapUrls(sitemap);
  const buckets = /<sitemapindex\b/i.test(sitemap)
    ? await Promise.all(
        sitemapUrls.slice(0, 4).map(async (rawUrl) => {
          const url = resolveOnTarget(rawUrl, target);
          return url ? parseSitemapUrls((await fetchText(url, policy)).text) : [];
        }),
      )
    : [sitemapUrls];
  for (const url of selectDiverseSitemapUrls(buckets, target, seen, 4)) {
    seen.add(url);
    const outcome = await fetchHtmlPage(url, policy, mirrors);
    if (outcome.page) pages.push(outcome.page);
  }
  return { pages, blocked: false };
}

async function fetchMirrors(
  pages: PageSnapshot[],
  policy: Policy,
  negotiated: string[],
): Promise<string[]> {
  const mirrors = [...negotiated];
  for (const page of pages.slice(0, 4)) {
    if (mirrors.includes(page.url)) continue;
    const fallbacks = [
      markdownAlternate(page.source, page.url),
      `${page.url.replace(/\/$/, "")}.md`,
    ];
    if (new URL(page.url).pathname === "/")
      fallbacks.push(`${page.url.replace(/\/$/, "")}/index.md`);
    for (const mirrorUrl of fallbacks.filter((u): u is string => Boolean(u))) {
      const mirror = await fetchText(mirrorUrl, policy);
      if (mirror.status >= 200 && mirror.status < 400 && mirror.text) {
        mirrors.push(mirrorUrl);
        break;
      }
    }
  }
  return mirrors;
}

export async function snapshotUrl(siteUrl: string): Promise<TargetSnapshot> {
  const base = siteUrl.replace(/\/+$/, "");
  let target: URL;
  try {
    target = new URL(base);
  } catch {
    return { artifacts: new Map(), pages: [], mirrors: [] };
  }
  if (target.protocol !== "http:" && target.protocol !== "https:")
    return { artifacts: new Map(), pages: [], mirrors: [] };
  const policy = createFetchPolicy(target);
  const timer = setTimeout(() => policy.abort(), 25_000);
  timer.unref();
  try {
    const negotiated: string[] = [];
    // The page comes first, so site files cannot use up its time or bytes.
    const home = await fetchHtmlPage(base, policy, negotiated);
    const { artifacts, ownSitemap } = await fetchArtifacts(target, base, policy);
    const { pages, blocked, blockedReason } = await fetchSitemapPages(
      { base, home },
      // The root sitemap lists other pages. Their content must not score this one.
      ownSitemap ? (artifacts.get("sitemap.xml") ?? "") : "",
      policy,
      negotiated,
    );
    const robots = artifacts.get("robots.txt") ?? "";
    const [mirrors, botReachability, brokenLinks] = await Promise.all([
      fetchMirrors(pages, policy, negotiated),
      probeBotReachability(base, robots, policy, fetchText),
      blocked ? Promise.resolve([]) : checkBrokenInternalLinks(pages, target, policy, fetchText),
    ]);
    return {
      artifacts,
      pages,
      mirrors,
      blocked,
      blockedReason,
      botReachability,
      brokenLinks,
      cdnManagedRobots: detectCdnManagedRobots(robots),
    };
  } finally {
    clearTimeout(timer);
  }
}
