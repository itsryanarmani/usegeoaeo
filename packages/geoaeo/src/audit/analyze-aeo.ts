import type { load } from "cheerio";

type CheerioApi = ReturnType<typeof load>;

const QUESTION_LEAD = /^(?:what|how|why|when|where|which|who|can|does|do|is|are|should|will)\b/i;

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function checkHtmlQuestionFirstH2($: CheerioApi): boolean {
  const firstH2 = $("h2").first();
  if (firstH2.length === 0) return false;
  const headingText = firstH2.text().trim();
  if (!headingText.endsWith("?") && !QUESTION_LEAD.test(headingText)) return false;
  const nextText = firstH2.next("p, div").text().trim();
  if (!nextText) return true;
  const words = countWords(nextText);
  return words > 0 && words <= 100;
}

export function checkHtmlRawContent($: CheerioApi, prose: string): boolean {
  const hasSpaShell = $("#root, #app, #__next, #__nuxt").length > 0 && $("script").length > 0;
  if (!hasSpaShell) return true;
  if (countWords(prose) >= 30) return true;
  return $("p")
    .toArray()
    .some(
      (el: unknown) =>
        $(el as string)
          .text()
          .trim().length >= 20,
    );
}

function hasControlLabel(node: ReturnType<CheerioApi>, labelsFor: Set<string>): boolean {
  const attrs = ["aria-label", "aria-labelledby", "title", "placeholder", "value"];
  if (node.text().trim()) return true;
  if (attrs.some((attr) => Boolean(node.attr(attr)?.trim()))) return true;
  const id = node.attr("id")?.trim() ?? "";
  return Boolean((id && labelsFor.has(id)) || node.closest("label").length > 0);
}

export function checkHtmlSemanticA11y($: CheerioApi): boolean {
  if ($("main, article, nav, header, section, [role='main']").length === 0) return false;
  const labelsFor = new Set(
    $("label[for]")
      .toArray()
      .map(
        (el: unknown) =>
          $(el as string)
            .attr("for")
            ?.trim() ?? "",
      )
      .filter(Boolean),
  );
  return $("button, input:not([type='hidden'])")
    .toArray()
    .every((el: unknown) => hasControlLabel($(el as string), labelsFor));
}

export const PAGE_SIGNAL_KEYS = [
  "title",
  "description",
  "canonical",
  "canonicalHref",
  "og",
  "twitter",
  "jsonLd",
  "jsonLdTypes",
  "jsonLdBlocks",
  "jsonLdParseOk",
  "faqJsonLd",
  "favicon",
  "viewport",
  "imageSized",
  "lang",
  "h1",
  "earlyFaq",
  "faqSection",
  "directAnswer",
  "wordCount",
  "questionHeadings",
  "questionFirstH2",
  "rawHtmlContent",
  "semanticA11y",
  "freshness",
  "author",
  "headingOrder",
  "imageAlt",
  "metaRobotsOk",
  "hreflang",
  "aiSummary",
] as const;
