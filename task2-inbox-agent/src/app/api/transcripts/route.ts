import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  const monorepoDir = path.resolve(process.cwd(), "..", "task3-meeting-to-scope", "transcripts");
  const localFallbackDir = path.join(process.cwd(), "data", "transcripts");
  const dir = fs.existsSync(monorepoDir) ? monorepoDir : localFallbackDir;

  const files = ["meeting_a.txt", "meeting_b.txt", "meeting_c_followup.txt"];
  const samples = files
    .filter((f) => fs.existsSync(path.join(dir, f)))
    .map((f) => ({
      filename: f,
      content: fs.readFileSync(path.join(dir, f), "utf-8"),
    }));
  return NextResponse.json({ samples });
}
