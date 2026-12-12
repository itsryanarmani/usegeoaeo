# Changelog

All notable changes to geoaeo are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and geoaeo uses
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [0.8.0] - 2026-10-25

### Added

- `generateMarkdownPage` writes a markdown mirror: title, canonical URL, last
  updated, body, and related links.
- Audit check `ai-summary` (34 checks) requires `<meta name="ai-summary">` on every
  inspected page. `title` and `description` drop from 4 to 3 so the checks still sum
  to 100.
- `geoaeo gen ai-txt` writes an AI usage policy in the ai-txt v1.1.1 shape:
  `[identity]`, `[permissions]`, `[restrictions]`, `[attribution]`, `[scope]`,
  and `[contact]`. Facts come from `SiteConfig`. Scope exclusions come from
  `AI_EXCLUDED_PATHS` in `constants.ts`. `SiteConfig.contact` and
  `SiteConfig.lastUpdated` set the contact line and the date, so the CLI and
  MCP surfaces reach them from config; a library caller can override both.
- Audit check `ai-txt` (34 checks). It passes a live `/ai.txt` that carries
  `[identity]` and `[permissions]`, or a route whose source calls
  `generateAiTxt`. The `llms` and `llms-full` weights drop from 5 to 4 so the
  checks still sum to 100.
- `AI_SEARCH_AGENTS` and `AI_TRAINING_AGENTS` split the crawler list.
  `Claude-SearchBot`, `Claude-User`, and `Perplexity-User` join the search list.
  `SiteConfig.allowTrainingCrawlers` defaults to true; false disallows only the
  training crawlers. The `ai-crawlers` check reads the search list, so an
  opted-out site is not reported as blocking itself.
- `robots.txt` now disallows every path in `AI_EXCLUDED_PATHS` for all agents
  and points at `/llms.txt` and `/ai.txt`.

### Changed

- `generateMdmirror` writes the page shape. It defaults the canonical URL to the site
  root, the date to `SiteConfig.lastUpdated`, and the related links to the other
  configured pages, so `geoaeo gen mdmirror` reaches every field from config.
- `llms.txt` gains a `Core pages` section and a `Machine-readable` section that
  links `llms-full.txt`, `sitemap.xml`, and `ai.txt`.
- `llms-full.txt` gains a `Generated:` date, a `<!-- source: <url> -->` marker
  per block, and one block per configured page. The date comes from
  `SiteConfig.lastUpdated`, then the build date; a library caller can override
  it with `{ generated }`.


## [0.7.0] - 2026-10-25

### Added

- The Poppy protocol. `audit` scores `/.well-known/poppy.json`, `gen` writes
  one, and a directory audit looks for it under `.well-known` only.

### Fixed

- A URL audit requests only the site it was given. Markdown alternates,
  redirect hops, and IPv6 literals stay on that host, and a private, loopback,
  or link-local answer is refused unless the operator audits that local site.
- The address a name resolved to is the address the audit connects to, so a
  second answer cannot move the request somewhere else.
- Each response stops at 2 MiB and the whole audit stops at 8 MiB, counted
  after decompression. Compressed bodies are decoded instead of read as raw
  bytes, and a bodyless status stays inside the request.
- A request that answers with `101 Switching Protocols`, or closes before its
  response, settles instead of outliving its own timeout.
- The hosted audit keeps working on Workers, where the runtime has no
  `dns.lookup` to resolve a name.
- A live audit finds artifacts and pages that are served through a redirect.
- A Next.js `fill` image counts as a sized image in the HTML audit.
- The sitemap audit accepts an index and a urlset in either formatting.

## [0.6.0] - 2026-10-10

### Added

- `GEOAEO_ALLOWED_ROOTS` bounds the local paths `audit`, `gen`, and
  `humanize` accept. The CLI and the MCP server read it at startup.
  Separate roots with the platform path delimiter. An unset or empty
  value keeps every local path allowed. An `http` or `https` URL passed
  to `audit` stays allowed. A path outside the roots returns an error
  that names the path the caller passed.
- Six audit checks (25 to 31). `schema-valid` fails a JSON-LD block
  that does not parse or that misses a schema.org context; a `@graph`
  document passes on its shared context. `faq-schema` pairs visible
  FAQ copy with FAQPage JSON-LD that carries questions and accepted
  answers. `favicon`, `viewport`, `image-size`, and `lang` cover the
  document foundations: a declared icon, `width=device-width`, sized
  images, and a declared page language. Weights rebalanced so the 31
  checks still sum to 100.

### Fixed

- The `author` check counts Organization and Brand JSON-LD types. It
  promised author or organization but only matched Person signals, so a
  site identified only by Organization schema failed.
- `faq-schema` pairs on an FAQ section (the "frequently asked
  questions" phrase or a heading that reads exactly FAQ), not on the
  bare word. A page that only mentions FAQ as a config field or a
  file purpose no longer fails for missing FAQPage schema.
- `faq-schema` names a section by its heading. Body prose that quotes
  the phrase no longer counts, so docs about the check itself stop
  failing it.

## [0.5.0] - 2026-09-26

### Fixed

- The `geoaeo-mcp` bin starts the server. npm installs a bin as a symlink,
  so the auto-start guard compared the invoked path against the resolved
  file and never matched: the process exited 0 with no output and no
  error. It is the package's whole MCP surface, so it was unreachable for
  every installed user. A test spawns the bin through a symlink, because
  one that calls `dist/mcp.js` by its real path cannot fail on this.
- A URL audit fetches pages on the target's origin. Sitemaps carry
  absolute production URLs, so auditing a preview, a staging host or
  localhost fetched production and scored that instead. A redirect served
  by the target can no longer carry the fetch off-host either.
- The artifact checks judge a fetched body on what it is rather than on
  whether geoaeo generated it. `/llms-full.txt` passed only on bodies
  holding the headings this package emits, so a full site map written by
  a human or another tool failed. Empty bodies, HTML error pages and
  heading-only stubs still fail.
- `answerability` counts rendered prose on a directory audit. It counted
  raw source, so a page of imports and `className` strings with twelve
  words of copy cleared the floor.
- Every document that told a user to run `npx -y geoaeo-mcp` names a
  command that exists. That one is a 404 — `geoaeo-mcp` is a bin of the
  `geoaeo` package, not a package name.

### Added

- `answerability` folds in a 100-word floor, so the report's heaviest
  check means "opens with a direct answer and has something to quote".
- The MCP `gen` and `humanize` tools take an optional `directory`. A stdio
  server's working directory is wherever the client launched it, which is
  rarely the project the user means.
- `audit` and `humanize` return `structuredContent` alongside a short text
  summary, and both declare an open `outputSchema`.
- Every MCP tool carries a title, safety annotations and described input
  fields. `humanize` is marked destructive: it rewrites files in place
  when `write` is true.
- The MCP server declares session instructions and `listChanged: false`.
- `gen` returns a typed tool error with a stable `CONFIG_MISSING` or
  `CONFIG_INVALID` code instead of an unhandled exception, and the text
  names the command that fixes it.
- geoaeo installs as an agent plugin. `plugins/geoaeo/` carries manifests
  for Claude Code, Cursor and Codex, and a generated copy of the product
  skill that a check keeps in step with its source.

## [0.4.0] - 2026-09-25

### Fixed

- A URL audit reads the `X-Robots-Tag` response header. The indexable
  check fails when that header or the robots meta tag contains `noindex`,
  and the detail names which signal set it. A directory audit still
  checks only the meta tag.
- `audit` no longer passes a `robots.txt` that disallows AI crawlers. A new
  `ai-crawlers` check parses the policy's user-agent groups and fails, naming
  the blocked agents, when one is disallowed from `/`. `robots` keeps the
  presence-and-sitemap test at weight 1; the 25 checks still sum to 100.

### Changed

- The MCP `gen` tool accepts all ten artifacts and all ten JSON-LD kinds.
  Its two schemas now derive from the lists the CLI already used, so the
  two faces cannot drift again. MCP previously accepted six and four.

## [0.3.1] - 2026-09-14

### Fixed

- MCP server: `registerTool` is now bound to the server before it is called.
  It was invoked detached, so `this` was undefined inside the SDK method.
- MCP tool schemas use the Zod shapes the SDK accepts natively, replacing a
  brief detour through a `zod/v3` import.

### Added

- `mcpName` (`io.github.itsryanarmani/geoaeo`) in the package manifest, so the
  MCP registry can resolve the server. `server.json` moved with it.

### Changed

- Zod range tightened from `^4.0.0` to `^4.5.4`.
- `audit` and `init` split into smaller modules to fit the repo's lint
  budgets. No behaviour change.

## [0.3.0] - 2026-08-13

### Added

- Audit checks for the agent-discovery frontier: MCP server card
  (`/.well-known/mcp/server-card.json`), agent card (`/.well-known/agent-card.json`),
  agent skills (`/.well-known/agent-skills/`), and API catalog (`/.well-known/api-catalog`).
  Weights rebalanced so the 24 checks still sum to 100.


## [0.2.2] - 2026-08-12

### Fixed

- `audit` now reads `@type` from JSON-LD nodes inside a `@graph` wrapper, the common
  real-world shape it previously missed.

### Added

- `robots.txt` now explicitly welcomes AI answer-engine crawlers (GPTBot, ClaudeBot,
  PerplexityBot, Google-Extended, and more).


## [0.2.1] - 2026-08-12

### Fixed

- `--version` now derives from `package.json`, so the CLI version cannot drift.

## [0.2.0] - 2026-08-12

### Added

- Answerability scoring in `audit`: direct-answer detection, question framing, freshness,
  and author/E-E-A-T, plus hreflang, heading structure, image alt, and indexability. The
  audit now runs 20 weighted checks that sum to 100.
- JSON-LD kinds: Organization, WebSite (with SearchAction), Article, HowTo, Person, Review.
- Generators: OG image (SVG), RSS, hreflang block, and standalone Markdown mirror.
- `init` scaffolds for Astro, SvelteKit, Nuxt, and Remix.
- `audit --ci --min-score N` — exits non-zero below the threshold for pipelines.
- Release parity: `next` (staging) and `latest` (production) npm channels, both gated by
  the same verify step. See `RELEASING.md`.
- CI workflow, a CLI end-to-end test, a `LICENSE` (MIT), `.claude` skill and agent,
  `CLAUDE.md`, `AGENTS.md`, per-harness docs, examples, and the GEO/AEO checklist.

### Changed

- Renamed the package from the provisional `aeoly` to `geoaeo` (CLI `geoaeo`,
  MCP `geoaeo-mcp`, config `geoaeo.config.ts`).

## [0.1.0] - 2026-08-12

### Added

- `audit` — score a URL or local site 0–100 and list missing artifacts.
- `init` — scaffold GEO/AEO artifacts into a Next.js or static site.
- `gen` — generate `llms.txt`, `llms-full.txt`, `robots.txt`, `sitemap.xml`, JSON-LD, and
  a WebMCP manifest.
- `humanize` — find and rewrite AI-writing tells in copy.
- `geoaeo-mcp` — an MCP server exposing `audit`, `gen`, and `humanize`.

[Unreleased]: https://github.com/itsryanarmani/geoaeo/compare/v0.5.0...HEAD
[0.2.1]: https://github.com/itsryanarmani/geoaeo/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/itsryanarmani/geoaeo/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/itsryanarmani/geoaeo/releases/tag/v0.1.0
