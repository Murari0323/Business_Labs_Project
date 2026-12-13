import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { InboxFeedbackStore } from "@/feedback/store";
import { CustomerEmail } from "@/types";

export const runtime = "nodejs";

export async function GET() {
  const emailsPath = path.join(process.cwd(), "data", "emails.json");
  const emails = JSON.parse(fs.readFileSync(emailsPath, "utf-8")) as CustomerEmail[];
  const store = new InboxFeedbackStore();

  return NextResponse.json({
    emails,
    interactions: store.listInteractions(50),
    autonomy: store.listAutonomyStates(),
    learnedRules: store.listLearnedRules(20),
  });
}
