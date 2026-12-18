import type { CheckDef } from "./check-types.js";
import { headerNoindex, isAnswerable, isFaqSchemaPaired } from "./check-predicates.js";

function pageMetaChecks(): CheckDef[] {
  return [
    {
      id: "api-catalog",
      label: "API catalog",
      weight: 2,
      details: "An API catalog is published at /.well-known/api-catalog.",
      passed: (ctx) => ctx.has(ctx.artifacts.get("__apiCatalog") ?? ""),
    },
    {
      id: "title",
      label: "Page titles",
      weight: 3,
      details: "Every inspected page has a title.",
      passed: (ctx) => ctx.allPage((page) => page.title),
    },
    {
      id: "description",
      label: "Meta descriptions",
      weight: 3,
      details: "Every inspected page has a meta description.",
      passed: (ctx) => ctx.allPage((page) => page.description),
    },
    {
      id: "ai-summary",
      label: "AI summary meta",
      weight: 1,
      details: "Every inspected page carries a meta ai-summary tag.",
      passed: (ctx) => ctx.allPage((page) => page.aiSummary),
    },
    {
      id: "canonical",
      label: "Canonical links",
      weight: 3,
      details: "Every inspected page has a canonical URL.",
      passed: (ctx) => ctx.allPage((page) => page.canonical) && ctx.sharedCanonical === undefined,
    },
    {
      id: "open-graph",
      label: "Open Graph tags",
      weight: 3,
      details: "Open Graph tags are present.",
      passed: (ctx) => ctx.anyPage((page) => page.og),
    },
  ];
}

function pageSignalChecks(): CheckDef[] {
  return [
    {
      id: "twitter",
      label: "Twitter tags",
      weight: 2,
      details: "Twitter card tags are present.",
      passed: (ctx) => ctx.anyPage((page) => page.twitter),
    },
    {
      id: "json-ld",
      label: "JSON-LD",
      weight: 5,
      details: "",
      passed: (ctx) => ctx.anyPage((page) => page.jsonLd),
    },
    {
      id: "hreflang",
      label: "hreflang alternates",
      weight: 2,
      details: "Language alternates are declared.",
      passed: (ctx) => ctx.anyPage((page) => page.hreflang),
    },
    {
      id: "meta-robots",
      label: "Indexable",
      weight: 2,
      details: "No page is set to noindex.",
      passed: (ctx) => ctx.allPage((page) => page.metaRobotsOk) && !headerNoindex(ctx.pages),
    },
    {
      id: "image-alt",
      label: "Image alt text",
      weight: 1,
      details: "Every image has alt text.",
      passed: (ctx) => ctx.allPage((page) => page.imageAlt),
    },
  ];
}

function aeoStructureChecks(): CheckDef[] {
  return [
    {
      id: "raw-html-content",
      label: "Raw HTML content",
      weight: 2,
      details: "Key page content is present in raw HTML without requiring JS execution.",
      passed: (ctx) => ctx.allPage((page) => page.rawHtmlContent),
    },
    {
      id: "semantic-a11y",
      label: "Semantic HTML & labels",
      weight: 2,
      details: "Pages use semantic landmarks and labelled interactive controls.",
      passed: (ctx) => ctx.anyPage((page) => page.semanticA11y),
    },
    {
      id: "broken-links",
      label: "Internal links",
      weight: 2,
      details: "No broken internal links were found on inspected pages.",
      passed: (ctx) => ctx.brokenLinks.length === 0,
    },
  ];
}

function contentChecks(): CheckDef[] {
  return [
    {
      id: "heading-order",
      label: "Heading structure",
      weight: 3,
      details: "A page has one H1 and section H2s.",
      passed: (ctx) => ctx.anyPage((page) => page.headingOrder),
    },
    {
      id: "answerability",
      label: "Answer-first content",
      weight: 9,
      details:
        "A page opens with a concise, direct answer under a clear H1 and has enough body text to quote.",
      passed: (ctx) => ctx.anyPage(isAnswerable),
    },
    {
      id: "qa-framing",
      label: "Question framing",
      weight: 4,
      details: "Content is framed as questions an engine can quote.",
      passed: (ctx) =>
        ctx.anyPage((page) => page.questionFirstH2 || page.questionHeadings || page.earlyFaq),
    },
    {
      id: "freshness",
      label: "Freshness signals",
      weight: 5,
      details: "Pages show a published, updated, or 'as of' date.",
      passed: (ctx) => ctx.anyPage((page) => page.freshness),
    },
    {
      id: "author",
      label: "Author and E-E-A-T",
      weight: 5,
      details: "Pages name an author or organization.",
      passed: (ctx) => ctx.anyPage((page) => page.author),
    },
  ];
}

function schemaAndDocChecks(): CheckDef[] {
  return [
    {
      id: "schema-valid",
      label: "Valid JSON-LD",
      weight: 2,
      details: "",
      passed: (ctx) => ctx.allPage((page) => page.jsonLdParseOk),
    },
    {
      id: "faq-schema",
      label: "FAQ schema",
      weight: 3,
      details: "",
      passed: (ctx) => isFaqSchemaPaired(ctx),
    },
    {
      id: "favicon",
      label: "Favicon",
      weight: 1,
      details: "A favicon is declared.",
      passed: (ctx) => ctx.anyPage((page) => page.favicon),
    },
    {
      id: "viewport",
      label: "Viewport tag",
      weight: 2,
      details: "A viewport tag sets width=device-width.",
      passed: (ctx) => ctx.anyPage((page) => page.viewport),
    },
    {
      id: "image-size",
      label: "Sized images",
      weight: 1,
      details: "Every image sets width and height.",
      passed: (ctx) => ctx.allPage((page) => page.imageSized),
    },
    {
      id: "lang",
      label: "Page language",
      weight: 1,
      details: "The document declares its language.",
      passed: (ctx) => ctx.anyPage((page) => page.lang),
    },
  ];
}

export function getPageCheckDefinitions(): CheckDef[] {
  return [
    ...pageMetaChecks(),
    ...pageSignalChecks(),
    ...aeoStructureChecks(),
    ...schemaAndDocChecks(),
    ...contentChecks(),
  ];
}
