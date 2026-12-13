import { EmailCategory, HIGH_RISK_CATEGORIES, RiskLevel, Urgency } from "../types";

export interface ClassificationResult {
  category: EmailCategory;
  urgency: Urgency;
  riskLevel: RiskLevel;
  shouldQueryKnowledge: boolean;
}

const KEYWORD_RULES: Array<{ category: EmailCategory; patterns: RegExp[] }> = [
  {
    category: "follow_up",
    patterns: [/\bfollow[- ]?up\b/i, /\bchecking in\b/i, /\bprevious email\b/i, /\bprevious request\b/i, /\bany update\b/i],
  },
  {
    category: "complaint",
    patterns: [
      /\bbroke\b/i,
      /\bbroken\b/i,
      /\bunacceptable\b/i,
      /\bfurious\b/i,
      /\bfrustrated\b/i,
      /\bdisappointed\b/i,
      /\bdowntime\b/i,
      /\bterrible\b/i,
      /\bcomplaint\b/i,
    ],
  },
  {
    category: "refund_cancellation",
    patterns: [/\brefund\b/i, /\bcancel\b/i, /\bchargeback\b/i, /\bstop billing\b/i],
  },
  {
    category: "quote_request",
    patterns: [/\bhow much\b/i, /\bquote\b/i, /\bpricing\b/i, /\bcost\b/i, /\bbudget\b/i, /\bestimate\b/i],
  },
  {
    category: "troubleshooting",
    patterns: [
      /\berror\b/i,
      /\bfailing\b/i,
      /\bfailed\b/i,
      /\bnot working\b/i,
      /\bstopped working\b/i,
      /\bnot reaching\b/i,
      /\bnot getting\b/i,
      /\bnot being delivered\b/i,
      /\bredirect loop\b/i,
      /\bstuck\b/i,
      /\bdistorted\b/i,
      /\bbug\b/i,
      /\b500\b/i,
    ],
  },
  {
    category: "project_request",
    patterns: [
      /\bbuild a\b/i,
      /\bcustom feature\b/i,
      /\bnew feature\b/i,
      /\bcustom integration\b/i,
      /\btwo-way integration\b/i,
      /\bdevelop\b/i,
      /\bmobile app\b/i,
      /\bmulti-currency\b/i,
      /\bautomated pdf\b/i,
      /\bscope this out\b/i,
    ],
  },
];

export function classifyEmailHeuristic(subject: string, body: string): ClassificationResult {
  const combined = `${subject}\n${body}`;
  let category: EmailCategory = "how_to";

  // Explicit how-to questions ("How do I...", "Can you tell me how to...") stay how_to unless high-risk/troubleshooting
  const isExplicitHowTo = /^(how (do i|to|can)|where (do i|can i)|can you tell me how to)/i.test(
    `${subject.trim()} ${body.trim()}`
  );

  for (const rule of KEYWORD_RULES) {
    if (isExplicitHowTo && rule.category === "project_request") continue;
    if (rule.patterns.some((re) => re.test(combined))) {
      category = rule.category;
      break;
    }
  }

  let urgency: Urgency = "normal";
  if (/\burgent\b|\basap\b|\bdown\b|\bproduction\b|\bbroken\b/i.test(combined)) {
    urgency = "urgent";
  } else if (category === "complaint" || category === "refund_cancellation") {
    urgency = "high";
  } else if (category === "how_to") {
    urgency = "low";
  }

  let riskLevel: RiskLevel = "low";
  if (HIGH_RISK_CATEGORIES.has(category)) {
    riskLevel = "high";
  } else if (category === "troubleshooting" || category === "project_request" || category === "follow_up") {
    riskLevel = "medium";
  }

  const shouldQueryKnowledge =
    category === "how_to" ||
    category === "troubleshooting" ||
    category === "project_request" ||
    category === "quote_request";

  return { category, urgency, riskLevel, shouldQueryKnowledge };
}
