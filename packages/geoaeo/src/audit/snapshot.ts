import path from "node:path";
import type { BotReachabilityResult, PageSnapshot, TargetSnapshot } from "./types.js";
import { PAGE_EXTENSIONS } from "./constants.js";
// prettier-ignore
import { BROWSER_USER_AGENT, HTML_ACCEPT, createFetchPolicy, destinationAllowed, openAudit, readLimited, type AuditFetchPolicy as Policy, type OpenAuditOptions } from "./fetch-guard.js";
import { LIVE_AI_BOTS, blockedAgents, detectCdnManagedRobots } from "./robots-policy.js";
import { findArtifact, readOptional, walkFiles } from "./utils.js";

async function collectArtifacts(files: string[]): Promise<Map<string, string>> {
  const artifactNames = [
    "llms.txt",
    "llms-full.txt",
    "ai.txt",
    "sitemap.xml",
    "robots.txt",
    "webmcp.json",
  ];
  const artifacts = new Map<string, string>();
  for (const name of artifactNames) {
    const file =
      name === "webmcp.json"
        ? (findArtifact(files, name) ?? findArtifact(files, "webmcp"))
        : findArtifact(files, name);
    artifacts.set(name === "webmcp.json" ? "webmcp" : name, await readOptional(file));
  }
  const wellKnown: Array<[string, RegExp]> = [
    ["mcp-card", /well-known\/mcp\/server-card\.json|well-known\/mcp\.json/i],
    ["agent-card", /well-known\/agent-card\.json|well-known\/ai-plugin\.json/i],
    ["agent-skills", /well-known\/agent-skills(\/index)?\.json/i],
    ["api-catalog", /well-known\/api-catalog/i],
    ["poppy", /well-known\/poppy\.json/i],
  ];
  for (const [key, pattern] of wellKnown) {
    const file = files.find((candidate) => pattern.test(candidate.replaceAll("\\", "/")));
    artifacts.set(key, await readOptional(file));
  }
  return artifacts;
}

function collectMirrors(files: string[]): string[] {
  return files.filter(
    (file) => /\.md$|\.md\/route\.ts$/.test(file) && !/README|BUILD_BRIEF/i.test(file),
  );
}

async function collectPages(files: string[]): Promise<PageSnapshot[]> {
  const pages: PageSnapshot[] = [];
  const pageFiles = files.filter((file) => {
    if (/\.html?$/.test(file)) return true;
    return (
      PAGE_EXTENSIONS.has(path.extname(file)) &&
      /(?:^|\/)(?:page|layout)\.(?:tsx|jsx|mdx)$/.test(file)
    );
  });
  for (const file of pageFiles) {
    const source = await readOptional(file);
    if (source) pages.push({ url: file, source, isHtml: /\.html?$/.test(file) });
  }
  return pages;
}

export async function snapshotDirectory(directory: string): Promise<TargetSnapshot> {
  const files = await walkFiles(directory);
  const artifacts = await collectArtifacts(files);
  const mirrors = collectMirrors(files);
  const pages = await collectPages(files);
  const robots = artifacts.get("robots.txt") ?? "";
  return {
    artifacts,
    pages,
    mirrors,
    cdnManagedRobots: detectCdnManagedRobots(robots),
  };
}

export interface FetchedText {
  status: number;
  text: string;
  contentType: string;
  xRobotsTag: string;
}

const EMPTY_FETCH: FetchedText = { status: 0, text: "", contentType: "", xRobotsTag: "" };
const MAX_REDIRECTS = 5;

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

/** Detects WAF / bot-challenge responses so they are flagged as blocked rather than scored as SEO failures. */
export function isWafChallenge(fetched: FetchedText): boolean {
  if (fetched.status !== 403 && fetched.status !== 429 && fetched.status !== 503) return false;
  if (!fetched.text) return true;
  if (WAF_CHALLENGE_PATTERNS.some((pattern) => pattern.test(fetched.text))) return true;
  if (/<meta\b[^>]*noindex/i.test(fetched.text)) return true;
  return false;
}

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

async function fetchText(
  rawUrl: string,
  policy: Policy,
  options?: OpenAuditOptions,
): Promise<FetchedText> {
  try {
    let current = new URL(rawUrl);
    let requestUrl = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!(await destinationAllowed(current, policy))) return EMPTY_FETCH;
      const response = await openAudit(requestUrl, current, policy, options);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (!location || hop === MAX_REDIRECTS) return EMPTY_FETCH;
        current = new URL(location, current);
        requestUrl = current.href;
        continue;
      }
      if (options?.method === "HEAD") {
        await response.body?.cancel().catch(() => undefined);
        return {
          status: response.status,
          text: "",
          contentType: response.headers.get("content-type") ?? "",
          xRobotsTag: response.headers.get("x-robots-tag") ?? "",
        };
      }
      return await readBody(response, current, policy);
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
    /(?:^|;)\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType) ||
    /(?:^|;)\s*text\/plain\b/i.test(contentType);
  return { url, source: fetched.text, isHtml, xRobotsTag: fetched.xRobotsTag };
}

async function fetchSingleArtifact(base: string, paths: string[], policy: Policy): Promise<string> {
  for (const artifactPath of paths) {
    const result = await fetchText(`${base}${artifactPath}`, policy);
    if (result.status >= 200 && result.status < 400 && result.text) return result.text;
  }
  return "";
}

async function fetchArtifacts(base: string, policy: Policy): Promise<Map<string, string>> {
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
  const artifacts = new Map<string, string>();
  for (const [name, paths] of artifactPaths) {
    artifacts.set(name, await fetchSingleArtifact(base, paths, policy));
  }
  return artifacts;
}

function parseSitemapUrls(sitemap: string): string[] {
  return [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)]
    .map((match) => match[1])
    .filter(Boolean);
}

function isSitemapIndex(sitemap: string): boolean {
  return /<sitemapindex\b/i.test(sitemap);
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

/** Rewrite a sitemap <loc> onto the target's origin: keep the path, replace scheme, host and port. */
function resolveOnTarget(rawUrl: string, target: URL): string | undefined {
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

/** Sample sitemap URLs round-robin across shards and distinct path prefixes. */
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

  const takePass = (uniquePrefixOnly: boolean) => {
    let progressed = true;
    const cursors = normalized.map(() => 0);
    while (picked.length < limit && progressed) {
      progressed = false;
      for (let i = 0; i < normalized.length && picked.length < limit; i += 1) {
        const bucket = normalized[i];
        while (cursors[i] < bucket.length) {
          const candidate = bucket[cursors[i]];
          cursors[i] += 1;
          if (used.has(candidate)) continue;
          const prefix = pathPrefix(candidate);
          if (uniquePrefixOnly && usedPrefixes.has(prefix)) continue;
          used.add(candidate);
          usedPrefixes.add(prefix);
          picked.push(candidate);
          progressed = true;
          break;
        }
      }
    }
  };

  takePass(true);
  if (picked.length < limit) takePass(false);
  return picked;
}

interface PageFetchOutcome {
  page?: PageSnapshot;
  blocked?: boolean;
  blockedReason?: string;
}

async function fetchHtmlPage(
  url: string,
  policy: Policy,
  negotiatedMirrors: string[],
): Promise<PageFetchOutcome> {
  const first = await fetchText(url, policy, { headers: { accept: HTML_ACCEPT } });
  if (isWafChallenge(first)) {
    return {
      blocked: true,
      blockedReason: `HTTP ${first.status} WAF/bot-challenge page detected on ${url}`,
    };
  }
  if (first.status >= 200 && first.status < 400 && isMarkdownContentType(first.contentType)) {
    if (first.text && !negotiatedMirrors.includes(url)) negotiatedMirrors.push(url);
    const htmlRetry = await fetchText(url, policy, {
      headers: { "user-agent": BROWSER_USER_AGENT, accept: HTML_ACCEPT },
    });
    if (isWafChallenge(htmlRetry)) {
      return {
        blocked: true,
        blockedReason: `HTTP ${htmlRetry.status} WAF/bot-challenge page detected on ${url}`,
      };
    }
    if (htmlRetry.text && pageFromFetch(url, htmlRetry).isHtml) {
      return { page: pageFromFetch(url, htmlRetry) };
    }
    return {};
  }
  if (first.text && pageFromFetch(url, first).isHtml) {
    return { page: pageFromFetch(url, first) };
  }
  return {};
}

async function fetchSitemapPages(
  base: string,
  sitemap: string,
  policy: Policy,
  negotiatedMirrors: string[],
): Promise<{ pages: PageSnapshot[]; blocked: boolean; blockedReason?: string }> {
  const pages: PageSnapshot[] = [];
  const homeOutcome = await fetchHtmlPage(base, policy, negotiatedMirrors);
  if (homeOutcome.blocked) {
    return { pages, blocked: true, blockedReason: homeOutcome.blockedReason };
  }
  if (homeOutcome.page) pages.push(homeOutcome.page);
  let target: URL;
  try {
    target = new URL(base);
  } catch {
    return { pages, blocked: false };
  }
  const seen = new Set<string>([target.href]);
  const sitemapUrls = parseSitemapUrls(sitemap);
  const buckets = isSitemapIndex(sitemap)
    ? await Promise.all(
        sitemapUrls.slice(0, 4).map(async (rawUrl) => {
          const url = resolveOnTarget(rawUrl, target);
          if (!url) return [];
          return parseSitemapUrls((await fetchText(url, policy)).text);
        }),
      )
    : [sitemapUrls];

  const pageUrls = selectDiverseSitemapUrls(buckets, target, seen, 4);
  for (const url of pageUrls) {
    if (seen.has(url)) continue;
    seen.add(url);
    const outcome = await fetchHtmlPage(url, policy, negotiatedMirrors);
    if (outcome.page) pages.push(outcome.page);
  }
  return { pages, blocked: false };
}

async function fetchMirrors(
  pages: PageSnapshot[],
  policy: Policy,
  negotiatedMirrors: string[],
): Promise<string[]> {
  const mirrors = [...negotiatedMirrors];
  for (const page of pages.slice(0, 4)) {
    if (mirrors.includes(page.url)) continue;
    const alternate = markdownAlternate(page.source, page.url);
    const fallbacks = [alternate, `${page.url.replace(/\/$/, "")}.md`];
    if (new URL(page.url).pathname === "/")
      fallbacks.push(`${page.url.replace(/\/$/, "")}/index.md`);
    for (const mirrorUrl of fallbacks.filter((url): url is string => Boolean(url))) {
      const mirror = await fetchText(mirrorUrl, policy);
      if (mirror.status >= 200 && mirror.status < 400 && mirror.text) {
        mirrors.push(mirrorUrl);
        break;
      }
    }
  }
  return mirrors;
}

async function probeBotReachability(
  base: string,
  robotsTxt: string,
  policy: Policy,
): Promise<BotReachabilityResult[]> {
  const disallowed = new Set(blockedAgents(robotsTxt, LIVE_AI_BOTS));
  return Promise.all(
    LIVE_AI_BOTS.map(async (bot) => {
      const fetched = await fetchText(base, policy, {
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

const ASSET_EXTENSION = /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|pdf|zip|xml|json|txt|woff2?)$/i;

function extractInternalLinks(pages: PageSnapshot[], target: URL, maxLinks = 6): string[] {
  const alreadyFetched = new Set(
    pages.map((p) => {
      try {
        return new URL(p.url).href;
      } catch {
        return p.url;
      }
    }),
  );
  const links: string[] = [];
  const seen = new Set<string>(alreadyFetched);
  for (const page of pages) {
    if (!page.isHtml) continue;
    for (const match of page.source.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
      const raw = match[1].trim();
      if (!raw || /^(?:mailto:|tel:|javascript:|data:)/i.test(raw)) continue;
      let resolved: URL;
      try {
        resolved = new URL(raw, page.url);
      } catch {
        continue;
      }
      if (resolved.origin !== target.origin) continue;
      if (ASSET_EXTENSION.test(resolved.pathname)) continue;
      resolved.hash = "";
      if (seen.has(resolved.href)) continue;
      seen.add(resolved.href);
      links.push(resolved.href);
      if (links.length >= maxLinks) return links;
    }
  }
  return links;
}

async function checkBrokenInternalLinks(
  pages: PageSnapshot[],
  target: URL,
  policy: Policy,
): Promise<string[]> {
  const candidates = extractInternalLinks(pages, target, 6);
  if (candidates.length === 0) return [];
  const results = await Promise.all(
    candidates.map(async (url) => {
      let res = await fetchText(url, policy, {
        method: "HEAD",
        headers: { accept: HTML_ACCEPT },
      });
      if (res.status === 405 || res.status === 501) {
        res = await fetchText(url, policy, { headers: { accept: HTML_ACCEPT } });
      }
      return res.status >= 400 ? url : undefined;
    }),
  );
  return results.filter((url): url is string => Boolean(url));
}

export async function snapshotUrl(siteUrl: string): Promise<TargetSnapshot> {
  const base = siteUrl.replace(/\/+$/, "");
  let target: URL;
  try {
    target = new URL(base);
  } catch {
    return { artifacts: new Map(), pages: [], mirrors: [] };
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return { artifacts: new Map(), pages: [], mirrors: [] };
  }
  const policy = createFetchPolicy(target);
  const timer = setTimeout(() => policy.abort(), 25_000);
  timer.unref();
  try {
    const artifacts = await fetchArtifacts(base, policy);
    const sitemap = artifacts.get("sitemap.xml") ?? "";
    const robots = artifacts.get("robots.txt") ?? "";
    const negotiatedMirrors: string[] = [];
    const { pages, blocked, blockedReason } = await fetchSitemapPages(
      base,
      sitemap,
      policy,
      negotiatedMirrors,
    );
    const [mirrors, botReachability, brokenLinks] = await Promise.all([
      fetchMirrors(pages, policy, negotiatedMirrors),
      probeBotReachability(base, robots, policy),
      blocked ? Promise.resolve([]) : checkBrokenInternalLinks(pages, target, policy),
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
