export interface AuditCheck {
  id: string;
  label: string;
  passed: boolean;
  weight: number;
  details: string;
}

export interface BotReachabilityResult {
  bot: string;
  status: number;
  contentType: string;
  blocked: boolean;
  robotsAllowed: boolean;
}

export interface AuditReport {
  target: string;
  score: number;
  checks: AuditCheck[];
  pages: string[];
  topFixes: string[];
  blocked?: boolean;
  blockedReason?: string;
  botReachability?: BotReachabilityResult[];
  brokenLinks?: string[];
  cdnManagedRobots?: boolean;
}

export interface FleetAuditEntry {
  target: string;
  score: number;
  blocked: boolean;
  blockedReason?: string;
  blockedBots: string[];
  topFixes: string[];
  report: AuditReport;
}

export interface FleetAuditReport {
  targets: number;
  averageScore: number;
  blockedCount: number;
  results: FleetAuditEntry[];
}

export interface PageSnapshot {
  url: string;
  source: string;
  isHtml: boolean;
  /** X-Robots-Tag from a live response. Directory snapshots omit it. */
  xRobotsTag?: string;
}

export interface TargetSnapshot {
  artifacts: Map<string, string>;
  pages: PageSnapshot[];
  mirrors: string[];
  blocked?: boolean;
  blockedReason?: string;
  botReachability?: BotReachabilityResult[];
  brokenLinks?: string[];
  cdnManagedRobots?: boolean;
}

export interface PageSignals {
  title: boolean;
  description: boolean;
  canonical: boolean;
  canonicalHref: string;
  og: boolean;
  twitter: boolean;
  jsonLd: boolean;
  jsonLdTypes: string[];
  jsonLdBlocks: number;
  jsonLdParseOk: boolean;
  faqJsonLd: boolean;
  favicon: boolean;
  viewport: boolean;
  imageSized: boolean;
  lang: boolean;
  h1: boolean;
  earlyFaq: boolean;
  faqSection: boolean;
  directAnswer: boolean;
  wordCount: number;
  questionHeadings: boolean;
  questionFirstH2: boolean;
  freshness: boolean;
  author: boolean;
  headingOrder: boolean;
  imageAlt: boolean;
  metaRobotsOk: boolean;
  hreflang: boolean;
  aiSummary: boolean;
  rawHtmlContent: boolean;
  semanticA11y: boolean;
}
