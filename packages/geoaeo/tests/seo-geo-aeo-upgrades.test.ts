import { afterEach, describe, expect, it } from "vitest";
import { analyzePage, auditFleet, auditTarget, formatFleetReport } from "../src/audit.js";
import { detectCdnManagedRobots } from "../src/audit/robots-policy.js";
import { isWafChallenge, selectDiverseSitemapUrls } from "../src/audit/snapshot.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("v0.9.0 live audit false-failure fixes and AEO checks", () => {
  it("flags Cloudflare 403 challenge pages as blocked instead of scoring them as SEO failures", async () => {
    const target = "https://waf-blocked.example";
    const cfChallenge =
      '<!doctype html><html><head><title>Attention Required! | Cloudflare</title><meta name="robots" content="noindex"></head><body>Sorry, you have been blocked</body></html>';
    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === target) {
        return new Response(cfChallenge, {
          status: 403,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("", { status: 404 });
    };

    const report = await auditTarget(target);
    expect(report.blocked).toBe(true);
    expect(report.blockedReason).toMatch(/403/);
    expect(report.pages).toEqual([]);
    expect(
      isWafChallenge({
        status: 403,
        text: cfChallenge,
        contentType: "text/html",
        xRobotsTag: "",
      }),
    ).toBe(true);
  });

  it("handles markdown-serving homepages by crediting the mirror and fetching HTML for HTML checks", async () => {
    const target = "https://md-home.example";
    const html = `<!doctype html><html lang="en"><head><title>Home</title><meta name="description" content="Desc"><link rel="canonical" href="${target}/"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Demo"}</script></head><body><main><h1>Demo</h1><h2>What is Demo?</h2><p>Demo is a concise answer as of Dec 2026 with enough context to quote clearly.</p></main></body></html>`;
    const markdown = "# Demo\n\nConcise markdown homepage.";

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const ua = headers.get("user-agent") ?? "";
      if (url === target) {
        if (ua.includes("Chrome/")) {
          return new Response(html, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return new Response(markdown, {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
        });
      }
      return new Response("", { status: 404 });
    };

    const report = await auditTarget(target);
    expect(report.blocked).toBeUndefined();
    expect(report.pages).toContain(target);
    expect(report.checks.find((c) => c.id === "markdown")?.passed).toBe(true);
    expect(report.checks.find((c) => c.id === "title")?.passed).toBe(true);
    expect(report.checks.find((c) => c.id === "json-ld")?.passed).toBe(true);
    expect(report.checks.find((c) => c.id === "freshness")?.passed).toBe(true);
  });

  it("samples sitemap URLs across shards and distinct path prefixes", () => {
    const target = new URL("https://fleet.example");
    const buckets = [
      [
        "https://fleet.example/alternatives/a",
        "https://fleet.example/alternatives/b",
        "https://fleet.example/guides/intro",
      ],
      ["https://fleet.example/cities/nyc", "https://fleet.example/pricing/compare"],
    ];
    const picked = selectDiverseSitemapUrls(buckets, target, new Set([target.href]), 4);
    expect(picked).toEqual([
      "https://fleet.example/alternatives/a",
      "https://fleet.example/cities/nyc",
      "https://fleet.example/guides/intro",
      "https://fleet.example/pricing/compare",
    ]);
  });

  it("detects per-AI-bot live blocks and Cloudflare-managed robots.txt Disallow overrides", async () => {
    const target = "https://bot-test.example";
    const managedRobots = [
      "# BEGIN Cloudflare Managed content",
      "User-agent: GPTBot",
      "Disallow: /",
      "User-agent: meta-webindexer",
      "Disallow: /",
      "# END Cloudflare Managed Content",
      "Sitemap: https://bot-test.example/sitemap.xml",
    ].join("\n");
    expect(detectCdnManagedRobots(managedRobots)).toBe(true);

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ua = new Headers(init?.headers).get("user-agent") ?? "";
      if (url === `${target}/robots.txt`) {
        return new Response(managedRobots, { status: 200 });
      }
      if (url === target && ua === "ClaudeBot") {
        return new Response("Forbidden", { status: 403 });
      }
      if (url === target) {
        return new Response("<html><body><main><h1>Hi</h1></main></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("", { status: 404 });
    };

    const report = await auditTarget(target);
    expect(report.cdnManagedRobots).toBe(true);
    const botCheck = report.checks.find((c) => c.id === "bot-reachability");
    expect(botCheck?.passed).toBe(false);
    expect(botCheck?.details).toMatch(/CDN-managed robots\.txt/i);
    expect(botCheck?.details).toMatch(/ClaudeBot \(HTTP 403\)/);
    expect(botCheck?.details).toMatch(/meta-webindexer/);
  });

  it("checks raw HTML content, semantic landmarks/labels, question-led H2, and 'as of' dates", () => {
    const spaShell =
      '<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
    const spaSignals = analyzePage(spaShell, true);
    expect(spaSignals.rawHtmlContent).toBe(false);
    expect(spaSignals.semanticA11y).toBe(false);

    const goodPage = `<!doctype html><html lang="en"><body><main><h1>Pricing</h1><h2>How much does it cost?</h2><p>Plans start at $19/mo as of Dec 2026.</p><button aria-label="Start">Go</button></main></body></html>`;
    const goodSignals = analyzePage(goodPage, true);
    expect(goodSignals.rawHtmlContent).toBe(true);
    expect(goodSignals.semanticA11y).toBe(true);
    expect(goodSignals.questionFirstH2).toBe(true);
    expect(goodSignals.freshness).toBe(true);
  });

  it("detects broken internal links and supports multi-domain fleet audits", async () => {
    const siteA = "https://site-a.example";
    const siteB = "https://site-b.example";
    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === siteA) {
        return new Response(
          '<html><body><main><h1>Site A</h1><a href="/dead-page">Dead</a></main></body></html>',
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url === siteB) {
        return new Response("<html><body><main><h1>Site B</h1></main></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("", { status: 404 });
    };

    const fleet = await auditFleet([siteA, siteB], { concurrency: 2 });
    expect(fleet.targets).toBe(2);
    expect(fleet.results[0].report.brokenLinks).toContain(`${siteA}/dead-page`);
    expect(fleet.results[0].report.checks.find((c) => c.id === "broken-links")?.passed).toBe(false);
    expect(fleet.results[1].report.checks.find((c) => c.id === "broken-links")?.passed).toBe(true);

    const table = formatFleetReport(fleet);
    expect(table).toContain("Fleet audit: 2 target(s)");
    expect(table).toContain(siteA);
    expect(table).toContain(siteB);
  });
});
