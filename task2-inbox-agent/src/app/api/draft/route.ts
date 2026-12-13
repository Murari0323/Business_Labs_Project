import { NextRequest, NextResponse } from "next/server";
import { generateEmailDraft } from "@/drafting/drafter";
import { classifyEmailHeuristic } from "@/email/classifier";
import { InboxFeedbackStore } from "@/feedback/store";
import { CustomerEmail } from "@/types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as CustomerEmail & { promptVersion?: string };
    const store = new InboxFeedbackStore();
    const heuristic = classifyEmailHeuristic(payload.subject, payload.body);
    const autonomyState = store.getCategoryAutonomy(heuristic.category);
    const learnedRules = store.getLearnedRules(heuristic.category);

    const result = await generateEmailDraft(payload, {
      autonomyEligible: autonomyState.autonomyEnabled,
      learnedRules,
      promptVersion: payload.promptVersion,
    });

    const interaction = store.saveDraftInteraction({
      emailId: payload.id,
      originalSubject: payload.subject,
      originalBody: payload.body,
      predictedCategory: result.draft.category,
      riskLevel: result.draft.riskLevel,
      knowledgeStatus: result.knowledge.status,
      sourceUrls: result.draft.sourceUrls,
      generatedDraft: result.draft.suggestedReply,
      promptVersion: result.promptVersion,
      modelUsed: result.modelUsed,
      latencyMs: result.latencyMs,
      costUsd: result.costUsd,
    });

    return NextResponse.json({
      interaction,
      draft: result.draft,
      knowledge: result.knowledge,
      autonomy: store.listAutonomyStates(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate draft" },
      { status: 500 }
    );
  }
}
