import type { AuditReport, FleetAuditReport } from "./types.js";

export function formatAuditReport(report: AuditReport): string {
  const statusTag = report.blocked ? " [BLOCKED]" : "";
  const lines = [`${report.target}: ${report.score}/100${statusTag}`, ""];
  if (report.blocked) {
    lines.push(`BLOCKED: ${report.blockedReason ?? "WAF or bot-challenge page detected."}`, "");
  }
  for (const check of report.checks)
    lines.push(`${check.passed ? "PASS" : "FAIL"}  ${check.label}: ${check.details}`);
  lines.push("", "Top fixes:");
  if (report.topFixes.length)
    report.topFixes.forEach((fix, index) => lines.push(`${index + 1}. ${fix}`));
  else lines.push("None.");
  return lines.join("\n");
}

export function formatFleetReport(fleet: FleetAuditReport): string {
  const header = [
    `Fleet audit: ${fleet.targets} target(s), avg ${fleet.averageScore}/100, blocked ${fleet.blockedCount}`,
    "",
    "Target | Score | Status | Blocked Bots | Top Fixes",
    "--- | --- | --- | --- | ---",
  ];
  const rows = fleet.results.map((entry) => {
    const status = entry.blocked ? "BLOCKED" : "OK";
    const bots = entry.blockedBots.length ? entry.blockedBots.join(", ") : "-";
    const fixes = entry.topFixes.length ? entry.topFixes.slice(0, 3).join(", ") : "None";
    return `${entry.target} | ${entry.score}/100 | ${status} | ${bots} | ${fixes}`;
  });
  return [...header, ...rows].join("\n");
}
