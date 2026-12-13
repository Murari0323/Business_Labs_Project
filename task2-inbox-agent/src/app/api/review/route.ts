import { NextRequest, NextResponse } from "next/server";
import { InboxFeedbackStore } from "@/feedback/store";
import { EmailCategory } from "@/types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      type?: "decision" | "toggle_autonomy" | "undo_rule";
      interactionId?: string;
      action?: "approve" | "edit" | "reject" | "escalate";
      finalReply?: string;
      correctionReason?: string;
      category?: EmailCategory;
      enabled?: boolean;
      ruleId?: string;
      active?: boolean;
    };

    const store = new InboxFeedbackStore();

    if (body.type === "undo_rule" && body.ruleId) {
      store.setLearnedRuleActive(body.ruleId, Boolean(body.active));
      return NextResponse.json({ learnedRules: store.listLearnedRules(20) });
    }

    if (body.type === "toggle_autonomy" && body.category) {
      const updated = store.setCategoryAutonomyEnabled(body.category, Boolean(body.enabled));
      return NextResponse.json({ autonomy: store.listAutonomyStates(), updated });
    }

    if (!body.interactionId || !body.action) {
      return NextResponse.json({ error: "interactionId and action are required" }, { status: 400 });
    }

    const res = store.recordHumanDecision({
      interactionId: body.interactionId,
      action: body.action,
      finalReply: body.finalReply,
      correctionReason: body.correctionReason,
    });

    return NextResponse.json({
      interaction: res.interaction,
      autonomy: store.listAutonomyStates(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Review failed" },
      { status: 400 }
    );
  }
}
