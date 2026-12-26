import Link from "next/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@template/ui/primitives/table";

/** How the checklist maps onto the audit score, and what geoaeo does not do. */

const auditChecks = [
  { id: "llms", label: "/llms.txt", weight: 2, section: "4.1" },
  { id: "llms-full", label: "/llms-full.txt", weight: 2, section: "4.2" },
  { id: "ai-txt", label: "/ai.txt", weight: 1, section: "4.3" },
  { id: "sitemap", label: "/sitemap.xml", weight: 5, section: "9.1" },
  { id: "robots", label: "/robots.txt", weight: 1, section: "9.2" },
  { id: "webmcp", label: "WebMCP manifest", weight: 2, section: "6.1" },
  { id: "ai-crawlers", label: "AI crawler access", weight: 3, section: "1.2" },
  { id: "bot-reachability", label: "AI bot reachability", weight: 4, section: "—" },
  { id: "markdown", label: "Markdown mirrors", weight: 4, section: "5.1" },
  { id: "mcp-card", label: "MCP server card", weight: 2, section: "—" },
  { id: "agent-card", label: "Agent card", weight: 2, section: "—" },
  { id: "poppy", label: "Poppy discovery", weight: 2, section: "—" },
  { id: "agent-skills", label: "Agent skills", weight: 1, section: "—" },
  { id: "api-catalog", label: "API catalog", weight: 2, section: "—" },
  { id: "title", label: "Page titles", weight: 3, section: "2.2" },
  { id: "description", label: "Meta descriptions", weight: 3, section: "2.2" },
  { id: "ai-summary", label: "AI summary meta", weight: 1, section: "2.2" },
  { id: "canonical", label: "Canonical links", weight: 3, section: "8.1" },
  { id: "open-graph", label: "Open Graph tags", weight: 3, section: "10.1" },
  { id: "twitter", label: "Twitter tags", weight: 2, section: "10.2" },
  { id: "json-ld", label: "JSON-LD", weight: 5, section: "3.1" },
  { id: "hreflang", label: "hreflang alternates", weight: 2, section: "11.1" },
  { id: "meta-robots", label: "Indexable", weight: 2, section: "—" },
  { id: "image-alt", label: "Image alt text", weight: 1, section: "—" },
  { id: "raw-html-content", label: "Raw HTML content", weight: 2, section: "1.1" },
  { id: "semantic-a11y", label: "Semantic HTML & labels", weight: 2, section: "—" },
  { id: "broken-links", label: "Internal links", weight: 2, section: "—" },
  { id: "schema-valid", label: "Valid JSON-LD", weight: 2, section: "3.1" },
  { id: "faq-schema", label: "FAQ schema", weight: 3, section: "3.2" },
  { id: "favicon", label: "Favicon", weight: 1, section: "—" },
  { id: "viewport", label: "Viewport tag", weight: 2, section: "—" },
  { id: "image-size", label: "Sized images", weight: 1, section: "—" },
  { id: "lang", label: "Page language", weight: 1, section: "—" },
  { id: "heading-order", label: "Heading structure", weight: 3, section: "2.1" },
  { id: "answerability", label: "Answer-first content", weight: 9, section: "7.1" },
  { id: "qa-framing", label: "Question framing", weight: 4, section: "7.2" },
  { id: "freshness", label: "Freshness signals", weight: 5, section: "8.2" },
  { id: "author", label: "Author and E-E-A-T", weight: 5, section: "8.3" },
];
export function AuditScoreMapSection() {
  return (
    <section id="audit-score-map" className="scroll-mt-24 mb-12 space-y-4">
      <h2 className="text-fluid-xl sm:text-2xl font-bold tracking-tight">Audit score map</h2>
      <p className="text-sm text-muted-foreground leading-relaxed">
        These are the live <code className="font-mono text-xs">audit</code> check IDs and weights.
        The score is earned weight / total weight, rounded 0–100. 38 checks, total weight: 100.
      </p>
      <div className="rounded-xl border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>Label</TableHead>
              <TableHead className="text-right">Weight</TableHead>
              <TableHead>Checklist section</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {auditChecks.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-mono text-xs">{row.id}</TableCell>
                <TableCell>{row.label}</TableCell>
                <TableCell className="text-right tabular-nums">{row.weight}</TableCell>
                <TableCell className="text-muted-foreground">{row.section}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export function FixLoopSection() {
  return (
    <section id="fix-loop" className="scroll-mt-24 mb-12 space-y-4">
      <h2 className="text-fluid-xl sm:text-2xl font-bold tracking-tight">Recommended fix loop</h2>
      <p className="text-sm text-muted-foreground leading-relaxed">
        Same loop through MCP: tools <code className="font-mono text-xs">audit</code>,{" "}
        <code className="font-mono text-xs">gen</code>,{" "}
        <code className="font-mono text-xs">humanize</code> on{" "}
        <code className="font-mono text-xs">npx geoaeo mcp</code>.
      </p>
      <pre className="overflow-x-auto rounded-lg border border-border bg-muted/50 p-4 text-xs font-mono leading-relaxed">{`# 1. Measure
npx geoaeo audit https://example.com
npx geoaeo audit ./apps/website

# 2. Scaffold what you can
npx geoaeo init ./apps/website

# 3. Fill gaps from geoaeo.config.ts
npx geoaeo gen llms --output public/llms.txt
npx geoaeo gen llms-full --output public/llms-full.txt
npx geoaeo gen sitemap --output public/sitemap.xml
npx geoaeo gen robots --output public/robots.txt
npx geoaeo gen webmcp --output public/webmcp.json
npx geoaeo gen jsonld --type faq

# 4. Clean prose on key pages
npx geoaeo humanize 'content/**/*.md' --check
npx geoaeo humanize 'content/**/*.md' --write

# 5. Re-measure
npx geoaeo audit ./apps/website`}</pre>
    </section>
  );
}

export function NonGoalsSection() {
  return (
    <section id="non-goals" className="scroll-mt-24 space-y-4">
      <h2 className="text-fluid-xl sm:text-2xl font-bold tracking-tight">
        Explicit non-goals (current product)
      </h2>
      <p className="text-sm text-muted-foreground leading-relaxed">geoaeo does not today:</p>
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
        <li>Replace a full SEO crawler (JS rendering, log-file analysis, backlink graphs).</li>
        <li>Guarantee citations in ChatGPT, Perplexity, Gemini, or any named engine.</li>
        <li>Host your artifacts or monitor citation share over time.</li>
        <li>
          Ship framework plugins beyond <code className="font-mono text-xs">init</code>
          &apos;s Next App Router vs static file split.
        </li>
      </ul>
      <p className="text-sm text-muted-foreground leading-relaxed">
        When a checklist row is marked Not covered yet, treat it as manual work or a future version,
        not as a hidden flag. See <code className="font-mono text-xs">
          docs/ROADMAP.md
        </code> and{" "}
        <code className="font-mono text-xs">docs/ENHANCEMENTS.md</code>. Compare the three shipped
        targets on the{" "}
        <Link href="/examples" className="text-foreground underline underline-offset-4">
          examples page
        </Link>
        .
      </p>
    </section>
  );
}
