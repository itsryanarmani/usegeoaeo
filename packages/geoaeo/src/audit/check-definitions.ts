import type { CheckDef } from "./check-types.js";
import {
  isFullSiteMap,
  isRobotsPolicy,
  isShortSiteMap,
  isSitemapXml,
  isPoppyDocument,
  isWebmcpManifest,
  isAiTxt,
} from "./check-predicates.js";
import { getPageCheckDefinitions } from "./check-definitions-page.js";

function artifactChecks(): CheckDef[] {
  return [
    {
      id: "llms",
      label: "/llms.txt",
      weight: 2,
      details: "Short site map is present.",
      passed: (ctx) => isShortSiteMap(ctx.artifacts.get("__llms")),
    },
    {
      id: "llms-full",
      label: "/llms-full.txt",
      weight: 2,
      details: "Full site map is present.",
      passed: (ctx) => isFullSiteMap(ctx.artifacts.get("__llmsFull")),
    },
    {
      id: "ai-txt",
      label: "/ai.txt",
      weight: 1,
      details: "An AI usage policy is published at /ai.txt.",
      passed: (ctx) => isAiTxt(ctx.artifacts.get("__aiTxt")),
    },
    {
      id: "sitemap",
      label: "/sitemap.xml",
      weight: 5,
      details: "A sitemap artifact is present.",
      passed: (ctx) => isSitemapXml(ctx.artifacts.get("__sitemap")),
    },
    {
      id: "robots",
      label: "/robots.txt",
      weight: 1,
      details: "Robots policy includes a sitemap URL.",
      passed: (ctx) => isRobotsPolicy(ctx.artifacts.get("__robots")),
    },
    {
      id: "webmcp",
      label: "WebMCP manifest",
      weight: 2,
      details: "A WebMCP-style tool manifest is present.",
      passed: (ctx) => isWebmcpManifest(ctx.artifacts.get("__webmcp")),
    },
  ];
}

function crawlerChecks(): CheckDef[] {
  return [
    {
      id: "ai-crawlers",
      label: "AI crawler access",
      weight: 3,
      details: "No named AI crawler is disallowed from /.",
      passed: (ctx) => ctx.blockedAiAgents.length === 0,
    },
    {
      id: "bot-reachability",
      label: "AI bot reachability",
      weight: 4,
      details: "All tested AI bots can reach / without WAF blocks or CDN robots overrides.",
      passed: (ctx) => !ctx.cdnManagedRobots && ctx.blockedLiveBots.length === 0,
    },
    {
      id: "markdown",
      label: "Markdown mirrors",
      weight: 4,
      details: "",
      passed: (ctx) => ctx.mirrors.length > 0,
    },
  ];
}

function discoveryChecks(): CheckDef[] {
  return [
    {
      id: "mcp-card",
      label: "MCP server card",
      weight: 2,
      details: "An MCP server card is published at /.well-known/mcp/server-card.json.",
      passed: (ctx) => ctx.has(ctx.artifacts.get("__mcpCard") ?? ""),
    },
    {
      id: "agent-card",
      label: "Agent card",
      weight: 2,
      details: "An agent card is published at /.well-known/agent-card.json.",
      passed: (ctx) => ctx.has(ctx.artifacts.get("__agentCard") ?? ""),
    },
    {
      id: "poppy",
      label: "Poppy discovery",
      weight: 2,
      details: "A Personal Agent Protocol document is published at /.well-known/poppy.json.",
      passed: (ctx) => isPoppyDocument(ctx.artifacts.get("__poppy")),
    },
    {
      id: "agent-skills",
      label: "Agent skills",
      weight: 1,
      details: "An agent-skills index is published under /.well-known/agent-skills/.",
      passed: (ctx) => ctx.has(ctx.artifacts.get("__agentSkills") ?? ""),
    },
  ];
}

export function getCheckDefinitions(): CheckDef[] {
  return [
    ...artifactChecks(),
    ...crawlerChecks(),
    ...discoveryChecks(),
    ...getPageCheckDefinitions(),
  ];
}
