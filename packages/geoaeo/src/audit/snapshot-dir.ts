import path from "node:path";
import type { PageSnapshot, TargetSnapshot } from "./types.js";
import { PAGE_EXTENSIONS } from "./constants.js";
import { detectCdnManagedRobots } from "./robots-policy.js";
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
  const robots = artifacts.get("robots.txt") ?? "";
  return {
    artifacts,
    pages: await collectPages(files),
    mirrors: collectMirrors(files),
    cdnManagedRobots: detectCdnManagedRobots(robots),
  };
}
