import { createServer, type Server } from "node:http";
import { afterEach, expect, it } from "vitest";
import { auditTarget } from "../src/audit.js";

// Ways a page audit can go wrong, listed before the fix:
// 1. /learn.html is scored on /learn.html/robots.txt, a path that cannot exist.
// 2. A docs site under /docs loses its own /docs/llms.txt to the root file.
// 3. An app answers 200 with HTML for every path, which hides the root file.
// 4. Large HTML answers use up the byte budget before the page is read.
// 5. An app under /docs answers 200 with HTML for unknown paths, and its own
//    /docs/sitemap.xml is then ignored.
// 6. /docs/robots.txt hides the real /robots.txt, which crawlers use.
// 7. A query on the root URL ends up in the file address.
// 8. The root sitemap pulls other pages in, so their content scores this page.

const PAGE =
  "<!doctype html><html><head><title>A page</title></head><body><h1>Bare</h1></body></html>";
const RICH = PAGE.replace(
  "</head>",
  '<meta property="og:title" content="x"><meta property="og:url" content="y"></head>',
);
let server: Server | undefined;

afterEach(() => {
  server?.close();
});

async function serve(files: Record<string, string>, fallback?: string): Promise<string> {
  server = createServer((req, res) => {
    const body = files[req.url ?? ""] ?? fallback;
    res.statusCode = body === undefined ? 404 : 200;
    if (body?.startsWith("<!doctype")) res.setHeader("content-type", "text/html");
    res.end(body ?? "");
  });
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}`;
}

function passed(report: Awaited<ReturnType<typeof auditTarget>>, id: string): boolean | undefined {
  return report.checks.find((check) => check.id === id)?.passed;
}

const root = {
  "/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
  "/llms.txt": "# Example",
  "/sitemap.xml": "<urlset><url><loc>https://example.com/rich.html</loc></url></urlset>",
  "/rich.html": RICH,
  "/learn.html": PAGE,
};

it("scores a page on the files at the site root, and on its own content", async () => {
  const base = await serve(root);
  const report = await auditTarget(`${base}/learn.html`);
  for (const id of ["robots", "llms", "sitemap"]) expect(passed(report, id), id).toBe(true);
  expect(report.pages).toEqual([`${base}/learn.html`]);
  expect(passed(report, "open-graph")).toBe(false);
});

it("finds the root files when the app answers every path with HTML", async () => {
  const base = await serve(root, PAGE);
  expect(passed(await auditTarget(`${base}/learn.html`), "robots")).toBe(true);
});

it("still reads the page when each HTML answer is large", async () => {
  const large = PAGE.replace("</body>", `${"x ".repeat(200_000)}</body>`);
  const base = await serve({ "/learn.html": large, "/robots.txt": root["/robots.txt"] }, large);
  const report = await auditTarget(`${base}/learn.html`);
  expect(report.pages).toEqual([`${base}/learn.html`]);
  expect(passed(report, "robots")).toBe(true);
});

it.each([undefined, PAGE])("keeps the files a site publishes under its own path", async (other) => {
  const files = {
    ...root,
    "/docs": PAGE,
    "/docs/sitemap.xml": "<urlset><url><loc>https://example.com/docs/rich</loc></url></urlset>",
    "/docs/rich": RICH,
  };
  const base = await serve(files, other);
  const report = await auditTarget(`${base}/docs`);
  expect(report.pages).toEqual([`${base}/docs`, `${base}/docs/rich`]);
});

it("trusts only the robots.txt at the origin", async () => {
  const files = { ...root, "/docs": PAGE, "/docs/robots.txt": root["/robots.txt"] };
  const base = await serve({ ...files, "/robots.txt": "User-agent: *\nDisallow: /" });
  expect(passed(await auditTarget(`${base}/docs`), "robots")).toBe(false);
});

it("finds the root files when the address has a query", async () => {
  const base = await serve({ ...root, "/?ref=a": PAGE });
  const report = await auditTarget(`${base}/?ref=a`);
  for (const id of ["robots", "llms", "sitemap"]) expect(passed(report, id), id).toBe(true);
});
