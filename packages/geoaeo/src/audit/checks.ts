import type { AuditCheck, TargetSnapshot } from "./types.js";
import { AI_SEARCH_AGENTS } from "../generators/robots.js";
import { analyzePage } from "./analyze-page.js";
import { blockedAgents } from "./robots-policy.js";
import type { CheckContext, CheckDef } from "./check-types.js";
import { getCheckDefinitions } from "./check-definitions.js";
import {
  answerabilityDetails,
  faqSchemaDetails,
  findSharedCanonical,
  headerNoindex,
  schemaValidDetails,
} from "./check-predicates.js";
import { ROUTE_BACKED } from "./constants.js";

const ARTIFACT_ALIASES: Array<[string, string]> = [
  ["__llms", "llms.txt"],
  ["__llmsFull", "llms-full.txt"],
  ["__aiTxt", "ai.txt"],
  ["__sitemap", "sitemap.xml"],
  ["__robots", "robots.txt"],
  ["__webmcp", "webmcp"],
  ["__mcpCard", "mcp-card"],
  ["__agentCard", "agent-card"],
  ["__agentSkills", "agent-skills"],
  ["__apiCatalog", "api-catalog"],
  ["__poppy", "poppy"],
];

function aliasedArtifacts(snapshot: TargetSnapshot): Map<string, string> {
  const artifacts = new Map(snapshot.artifacts);
  for (const [alias, key] of ARTIFACT_ALIASES) {
    artifacts.set(alias, snapshot.artifacts.get(key) ?? "");
  }
  return artifacts;
}

function buildContext(snapshot: TargetSnapshot): CheckContext {
  const artifacts = aliasedArtifacts(snapshot);
  const robots = artifacts.get("__robots") ?? "";
  const pageSignals = snapshot.pages.map((page) => analyzePage(page.source, page.isHtml));
  const anyPage = (predicate: (page: ReturnType<typeof analyzePage>) => boolean) =>
    pageSignals.some(predicate);
  const allPage = (predicate: (page: ReturnType<typeof analyzePage>) => boolean) =>
    pageSignals.length > 0 && pageSignals.every(predicate);
  const jsonTypes = [...new Set(pageSignals.flatMap((page) => page.jsonLdTypes))];
  const has = (value: string) => value.trim().length > 0;
  const blockedAiAgents = blockedAgents(robots, AI_SEARCH_AGENTS);
  const botReachability = snapshot.botReachability ?? [];
  const blockedLiveBots = botReachability.filter((entry) => entry.blocked || !entry.robotsAllowed);
  const sharedCanonical = findSharedCanonical(snapshot.pages, pageSignals);
  return {
    artifacts,
    mirrors: snapshot.mirrors,
    pages: snapshot.pages,
    blockedAiAgents,
    blockedLiveBots,
    botReachability,
    brokenLinks: snapshot.brokenLinks ?? [],
    cdnManagedRobots: Boolean(snapshot.cdnManagedRobots),
    sharedCanonical,
    pageSignals,
    jsonTypes,
    has,
    anyPage,
    allPage,
  };
}

function metaTagNoindex(signals: CheckContext["pageSignals"]): boolean {
  return signals.some((page) => !page.metaRobotsOk);
}

function noindexReasons(header: boolean, meta: boolean): string {
  const reasons = [
    header ? "noindex set by X-Robots-Tag header" : "",
    meta ? "noindex set by meta tag" : "",
  ];
  return reasons.filter((reason) => reason.length > 0).join("; ");
}

function routeBackedDetail(key: string, ctx: CheckContext, fallback: string): string {
  return ctx.artifacts.get(key) === ROUTE_BACKED
    ? "Route handler found; body not verified from source."
    : fallback;
}

function botReachabilityDetails(ctx: CheckContext, fallback: string): string {
  const parts: string[] = [];
  if (ctx.cdnManagedRobots) {
    parts.push("CDN-managed robots.txt override disallows AI crawlers");
  }
  if (ctx.blockedLiveBots.length > 0) {
    const summary = ctx.blockedLiveBots
      .map((entry) =>
        entry.blocked
          ? `${entry.bot} (HTTP ${entry.status})`
          : `${entry.bot} (robots.txt Disallow)`,
      )
      .join(", ");
    parts.push(`Blocked bots: ${summary}`);
  }
  if (parts.length > 0) return `${parts.join("; ")}.`;
  if (ctx.botReachability.length > 0) {
    return `All ${ctx.botReachability.length} AI bots reached / cleanly.`;
  }
  return fallback;
}

const detailFns: Record<string, (ctx: CheckContext, check: CheckDef) => string> = {
  markdown: (ctx) =>
    ctx.mirrors.length
      ? `${ctx.mirrors.length} mirror file(s) found.`
      : "No page markdown mirrors were found.",
  "json-ld": (ctx) =>
    ctx.jsonTypes.length
      ? `Types: ${ctx.jsonTypes.join(", ")}.`
      : "No schema.org JSON-LD was found.",
  "meta-robots": (ctx, check) =>
    noindexReasons(headerNoindex(ctx.pages), metaTagNoindex(ctx.pageSignals)) || check.details,
  canonical: (ctx, check) =>
    ctx.sharedCanonical
      ? `All inspected pages declare the same canonical URL: ${ctx.sharedCanonical}.`
      : check.details,
  "ai-crawlers": (ctx, check) =>
    ctx.blockedAiAgents.length ? `Blocked: ${ctx.blockedAiAgents.join(", ")}.` : check.details,
  "bot-reachability": (ctx, check) => botReachabilityDetails(ctx, check.details),
  "broken-links": (ctx, check) =>
    ctx.brokenLinks.length
      ? `Broken internal links (${ctx.brokenLinks.length}): ${ctx.brokenLinks.slice(0, 3).join(", ")}.`
      : check.details,
  answerability: (ctx) => answerabilityDetails(ctx),
  "schema-valid": (ctx) => schemaValidDetails(ctx),
  "faq-schema": (ctx) => faqSchemaDetails(ctx),
};

function detailFor(check: CheckDef, ctx: CheckContext): string {
  return detailFns[check.id]?.(ctx, check) ?? check.details;
}

const CUSTOM_DETAIL_IDS = new Set([
  "ai-crawlers",
  "bot-reachability",
  "broken-links",
  "answerability",
  "schema-valid",
  "faq-schema",
]);

function applyFailurePrefix(check: AuditCheck, ctx: CheckContext): AuditCheck {
  const keepAsIs =
    check.passed ||
    CUSTOM_DETAIL_IDS.has(check.id) ||
    (check.id === "canonical" && ctx.sharedCanonical !== undefined) ||
    check.details.startsWith("noindex set by ");
  if (keepAsIs) return check;
  return { ...check, details: `Missing: ${check.details.toLowerCase()}` };
}

export function buildChecks(snapshot: TargetSnapshot): AuditCheck[] {
  const ctx = buildContext(snapshot);
  return getCheckDefinitions().map((check) =>
    applyFailurePrefix(
      {
        id: check.id,
        label: check.label,
        weight: check.weight,
        passed: check.passed(ctx),
        details: detailFor(check, ctx),
      },
      ctx,
    ),
  );
}
