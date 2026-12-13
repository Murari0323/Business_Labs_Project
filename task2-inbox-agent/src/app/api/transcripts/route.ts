import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  const dir = path.resolve(process.cwd(), "..", "task3-meeting-to-scope", "transcripts");
  const files = ["meeting_a.txt", "meeting_b.txt", "meeting_c_followup.txt"];
  const samples = files
    .filter((f) => fs.existsSync(path.join(dir, f)))
    .map((f) => ({
      filename: f,
      content: fs.readFileSync(path.join(dir, f), "utf-8"),
    }));
  return NextResponse.json({ samples });
}
