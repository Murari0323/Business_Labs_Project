import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyEmailHeuristic } from "../src/email/classifier";
import { AUTONOMY_THRESHOLD, InboxFeedbackStore } from "../src/feedback/store";
import { generateEmailDraft } from "../src/drafting/drafter";
import { KnowledgeBrainClient } from "../src/knowledge-client/client";
import { CustomerEmail } from "../src/types";

describe("Task 2 Inbox Agent", () => {
  it("contains at least 50 realistic customer emails", () => {
    const raw = fs.readFileSync(path.join(process.cwd(), "data", "emails.json"), "utf-8");
    const emails = JSON.parse(raw) as CustomerEmail[];
    expect(emails.length).toBeGreaterThanOrEqual(50);
  });

  it("classifies categories and flags high-risk requests", () => {
    expect(classifyEmailHeuristic("How to upload logo?", "Where do I change logo?").category).toBe("how_to");
    const refund = classifyEmailHeuristic("Cancel & refund", "Please cancel my plan and refund me.");
    expect(refund.category).toBe("refund_cancellation");
    expect(refund.riskLevel).toBe("high");
  });

  it("enforces 20-consecutive-approval rule, resets on edit, and locks high-risk categories", () => {
    const dbPath = path.join(os.tmpdir(), `inbox_test_${Date.now()}.db`);
    const store = new InboxFeedbackStore(dbPath);

    // High-risk category is safety-locked even after 20 approvals
    expect(store.getCategoryAutonomy("refund_cancellation").safetyLocked).toBe(true);

    // Low-risk category reaches eligibility after 20 unedited approvals
    for (let i = 0; i < AUTONOMY_THRESHOLD; i++) {
      const saved = store.saveDraftInteraction({
        emailId: `EM-${i}`,
        originalSubject: "How to change logo",
        originalBody: "Where is logo upload?",
        predictedCategory: "how_to",
        riskLevel: "low",
        knowledgeStatus: "answered",
        sourceUrls: ["https://example.com/logo"],
        generatedDraft: "Go to Settings > Design Settings.",
        promptVersion: "inbox-v1.1",
        modelUsed: "test",
        latencyMs: 10,
        costUsd: 0,
      });
      store.recordHumanDecision({
        interactionId: saved.id,
        action: "approve",
        finalReply: "Go to Settings > Design Settings.",
      });
    }

    const eligibleState = store.getCategoryAutonomy("how_to");
    expect(eligibleState.consecutiveUnedited).toBe(20);
    expect(eligibleState.eligibleForAutonomy).toBe(true);

    const enabledState = store.setCategoryAutonomyEnabled("how_to", true);
    expect(enabledState.autonomyEnabled).toBe(true);

    // An edited draft resets consecutive count and disables autonomy
    const edited = store.saveDraftInteraction({
      emailId: "EM-21",
      originalSubject: "Logo",
      originalBody: "Logo",
      predictedCategory: "how_to",
      riskLevel: "low",
      knowledgeStatus: "answered",
      sourceUrls: [],
      generatedDraft: "Draft A",
      promptVersion: "inbox-v1.1",
      modelUsed: "test",
      latencyMs: 10,
      costUsd: 0,
    });
    const afterEdit = store.recordHumanDecision({
      interactionId: edited.id,
      action: "edit",
      finalReply: "Draft A (corrected by human)",
      correctionReason: "Mention exact tab name",
    });
    expect(afterEdit.autonomy.consecutiveUnedited).toBe(0);
    expect(afterEdit.autonomy.autonomyEnabled).toBe(false);
    expect(store.getLearnedRules("how_to")).toContain("Mention exact tab name");
  });

  it("handles Knowledge Brain unavailability safely without fabricating product answers", async () => {
    const deadClient = new KnowledgeBrainClient("http://127.0.0.1:59999", 500);
    const res = await generateEmailDraft(
      {
        id: "EM-DOWN",
        senderName: "Test User",
        senderEmail: "test@example.com",
        subject: "How do I configure Stripe?",
        body: "Where are Stripe keys?",
        receivedAt: new Date().toISOString(),
      },
      { knowledgeClient: deadClient }
    );
    expect(res.knowledge.available).toBe(false);
    expect(res.draft.requiresHumanApproval).toBe(true);
    expect(res.draft.autoSendEligible).toBe(false);
  });
});
