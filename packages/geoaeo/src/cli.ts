#!/usr/bin/env node
import { Command } from "commander";
import { assertAllowedPath, readAllowedRoots } from "./allowed-roots.js";
import { readFile } from "node:fs/promises";
import { auditFleet, auditTarget, formatAuditReport, formatFleetReport } from "./audit.js";
import { PKG_NAME, VERSION } from "./constants.js";
import { initProject } from "./commands/init.js";
import { generateArtifact, GENERATED_ARTIFACTS, type GeneratedArtifact } from "./commands/gen.js";
import { JSON_LD_KINDS, type JsonLdKind } from "./generators/index.js";
import { humanizeGlob } from "./commands/humanize.js";
import { submitIndexNow } from "./submit.js";

async function assertCliPath(input: string, allowHttpUrl = false): Promise<void> {
  await assertAllowedPath(input, readAllowedRoots(), allowHttpUrl);
}

interface AuditCliOptions {
  fleet?: string;
  concurrency: string;
  json?: boolean;
  ci?: boolean;
  minScore: string;
}

async function resolveAuditTargets(targets: string[], fleetFile?: string): Promise<string[]> {
  const list = [...targets];
  if (fleetFile) {
    await assertCliPath(fleetFile);
    const raw = await readFile(fleetFile, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const clean = line.replace(/#.*$/, "").trim();
      if (clean) list.push(clean);
    }
  }
  if (list.length === 0) throw new Error("audit: pass at least one target or --fleet <file>");
  await Promise.all(list.map((item) => assertCliPath(item, true)));
  return list;
}

async function runSingleAudit(
  target: string,
  options: AuditCliOptions,
  min: number,
): Promise<void> {
  const report = await auditTarget(target);
  process.stdout.write(
    options.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatAuditReport(report)}\n`,
  );
  if (!options.ci || (!report.blocked && report.score >= min)) return;
  const msg = report.blocked
    ? `geoaeo: target ${report.target} was blocked by WAF/bot challenge\n`
    : `geoaeo: score ${report.score} is below the required ${min}\n`;
  process.stderr.write(msg);
  process.exitCode = 1;
}

async function runFleetAudit(list: string[], options: AuditCliOptions, min: number): Promise<void> {
  const fleet = await auditFleet(list, { concurrency: Number(options.concurrency) || 4 });
  process.stdout.write(
    options.json ? `${JSON.stringify(fleet, null, 2)}\n` : `${formatFleetReport(fleet)}\n`,
  );
  if (!options.ci) return;
  const failing = fleet.results.filter((entry) => entry.blocked || entry.score < min);
  if (failing.length > 0) {
    process.stderr.write(
      `geoaeo: ${failing.length}/${fleet.targets} target(s) failed (--min-score ${min})\n`,
    );
    process.exitCode = 1;
  }
}

const program = new Command();

program
  .name(PKG_NAME)
  .version(VERSION)
  .description("GEO and AEO site artifacts for answer engines and agents.");

program
  .command("audit [targets...]")
  .description("Audit one or more live URLs or local site directories.")
  .option("--fleet <file>", "newline-delimited file of domains/URLs to audit")
  .option("--concurrency <n>", "concurrent audits in fleet mode", "4")
  .option("--json", "print JSON instead of the report")
  .option("--ci", "exit non-zero when any score is below --min-score")
  .option("--min-score <n>", "minimum passing score for --ci", "90")
  .action(async (targets: string[], options: AuditCliOptions) => {
    const list = await resolveAuditTargets(targets, options.fleet);
    const min = Number(options.minScore);
    if (list.length === 1 && !options.fleet) await runSingleAudit(list[0], options, min);
    else await runFleetAudit(list, options, min);
  });

program
  .command("init [directory]")
  .description("Scaffold GEO and AEO artifacts into a Next.js or static site.")
  .option("--force", "overwrite existing generated files")
  .action(async (directory = ".", options: { force?: boolean }) => {
    const result = await initProject({ directory, force: options.force });
    process.stdout.write(
      `${result.mode} project: created ${result.created.length}, skipped ${result.skipped.length}\n`,
    );
  });

program
  .command("gen <artifact>")
  .description("Generate one artifact from the local site config.")
  .option("-o, --output <file>", "write to a file instead of stdout")
  .option(
    "--type <kind>",
    `JSON-LD kind: ${JSON_LD_KINDS.slice(0, -1).join(", ")}, or ${JSON_LD_KINDS[JSON_LD_KINDS.length - 1]}`,
    "software",
  )
  .action(async (artifact: string, options: { output?: string; type: string }) => {
    if (!(GENERATED_ARTIFACTS as readonly string[]).includes(artifact))
      throw new Error(`Unknown artifact: ${artifact}`);
    await assertCliPath(process.cwd());
    const content = await generateArtifact(
      artifact as GeneratedArtifact,
      process.cwd(),
      options.type as JsonLdKind,
    );
    if (options.output) {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(options.output, content, "utf8");
    } else {
      process.stdout.write(content);
    }
  });

program
  .command("humanize <glob>")
  .description("Find AI-writing tells in copy files.")
  .option("--check", "report only and exit non-zero when tells are found")
  .option("--write", "rewrite prose files in place")
  .action(async (pattern: string, options: { check?: boolean; write?: boolean }) => {
    await assertCliPath(process.cwd());
    const results = await humanizeGlob(pattern, { write: options.write });
    let findings = 0;
    for (const [file, result] of results) {
      findings += result.findings.length;
      if (result.findings.length)
        process.stdout.write(`${file}: ${result.findings.length} finding(s)\n`);
    }
    if (options.check || !options.write) process.exitCode = findings ? 1 : 0;
  });

program
  .command("submit <url...>")
  .description("Announce URLs to IndexNow, which reaches Bing, Yandex, Naver, Seznam, and Yep.")
  .option("--host <host>", "host that owns the URLs (defaults to the first URL's host)")
  .option("--key <key>", "IndexNow key, served at https://<host>/<key>.txt (or INDEXNOW_KEY)")
  .option("--key-location <url>", "absolute URL of the key file")
  .option("--json", "print JSON instead of the summary")
  .action(
    async (
      urls: string[],
      options: { host?: string; key?: string; keyLocation?: string; json?: boolean },
    ) => {
      const key = options.key ?? process.env.INDEXNOW_KEY;
      if (!key) throw new Error("submit: pass --key or set INDEXNOW_KEY");
      const host = options.host ?? new URL(urls[0]).hostname;
      const result = await submitIndexNow({
        host,
        key,
        keyLocation: options.keyLocation,
        urls,
      });
      process.stdout.write(
        options.json
          ? `${JSON.stringify(result, null, 2)}\n`
          : `sent ${result.sent} URL(s) in ${result.batches} batch(es), last status ${result.status}\n`,
      );
    },
  );

program
  .command("mcp")
  .description("Run the MCP server over stdio.")
  .action(async () => {
    const { startMcpServer } = await import("./mcp.js");
    await startMcpServer();
  });

program.parseAsync().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
