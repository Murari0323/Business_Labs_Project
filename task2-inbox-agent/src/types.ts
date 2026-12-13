import { z } from "zod";

export const EmailCategorySchema = z.enum([
  "how_to",
  "troubleshooting",
  "project_request",
  "refund_cancellation",
  "complaint",
  "quote_request",
  "follow_up",
]);

export type EmailCategory = z.infer<typeof EmailCategorySchema>;

export const RiskLevelSchema = z.enum(["low", "medium", "high"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const UrgencySchema = z.enum(["low", "normal", "high", "urgent"]);
export type Urgency = z.infer<typeof UrgencySchema>;

export const HIGH_RISK_CATEGORIES: ReadonlySet<EmailCategory> = new Set([
  "refund_cancellation",
  "complaint",
  "quote_request",
]);

export interface CustomerEmail {
  id: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
  expectedCategory?: EmailCategory;
  expectedRisk?: RiskLevel;
  keyFacts?: string[];
  split?: "dev" | "holdout";
}

export interface KnowledgeSource {
  article_id: string;
  title: string;
  url: string;
  section: string;
  snippet: string;
  relevance: number;
}

export interface KnowledgeQueryResult {
  available: boolean;
  status: "answered" | "insufficient_evidence" | "error" | "unavailable";
  answer: string;
  sources: KnowledgeSource[];
  confidence: number;
  needs_human: boolean;
  escalation_id: string | null;
  error_message?: string;
}

export const DraftOutputSchema = z.object({
  category: EmailCategorySchema,
  urgency: UrgencySchema,
  riskLevel: RiskLevelSchema,
  summary: z.string().min(5),
  suggestedReply: z.string().min(10),
  sourceUrls: z.array(z.string()),
  requiresHumanApproval: z.boolean(),
  autoSendEligible: z.boolean(),
  suggestedNextAction: z.string(),
  followUpDate: z.string().nullable(),
});

export type DraftOutput = z.infer<typeof DraftOutputSchema>;

export interface StoredInteraction {
  id: string;
  emailId: string;
  originalSubject: string;
  originalBody: string;
  predictedCategory: EmailCategory;
  riskLevel: RiskLevel;
  knowledgeStatus: string;
  sourceUrls: string[];
  generatedDraft: string;
  humanEditedReply: string | null;
  finalSentReply: string | null;
  approvalOutcome: "pending" | "approved_unchanged" | "approved_edited" | "rejected" | "escalated";
  correctionReason: string | null;
  promptVersion: string;
  modelUsed: string;
  latencyMs: number;
  costUsd: number;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryAutonomyState {
  category: EmailCategory;
  consecutiveUnedited: number;
  eligibleForAutonomy: boolean;
  autonomyEnabled: boolean;
  safetyLocked: boolean;
  totalReviewed: number;
  totalEdited: number;
  lastUpdated: string;
}
