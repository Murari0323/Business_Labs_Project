import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  CategoryAutonomyState,
  EmailCategory,
  EmailCategorySchema,
  HIGH_RISK_CATEGORIES,
  StoredInteraction,
} from "../types";

export const AUTONOMY_THRESHOLD = 20;

export function normalizeReplyForComparison(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim();
}

export class InboxFeedbackStore {
  private readonly db: DatabaseSyncType;

  constructor(dbPath?: string) {
    const resolved = dbPath ?? path.join(process.cwd(), "data", "inbox_agent.db");
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const sqliteMod = (process as unknown as { getBuiltinModule: (id: string) => { DatabaseSync: new (p: string) => DatabaseSyncType } }).getBuiltinModule("node:sqlite");
    this.db = new sqliteMod.DatabaseSync(resolved);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS interactions (
        id TEXT PRIMARY KEY,
        email_id TEXT NOT NULL,
        original_subject TEXT NOT NULL,
        original_body TEXT NOT NULL,
        predicted_category TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        knowledge_status TEXT NOT NULL,
        source_urls_json TEXT NOT NULL,
        generated_draft TEXT NOT NULL,
        human_edited_reply TEXT,
        final_sent_reply TEXT,
        approval_outcome TEXT NOT NULL,
        correction_reason TEXT,
        prompt_version TEXT NOT NULL,
        model_used TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        cost_usd REAL NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS category_autonomy (
        category TEXT PRIMARY KEY,
        consecutive_unedited INTEGER NOT NULL DEFAULT 0,
        eligible_for_autonomy INTEGER NOT NULL DEFAULT 0,
        autonomy_enabled INTEGER NOT NULL DEFAULT 0,
        safety_locked INTEGER NOT NULL DEFAULT 0,
        total_reviewed INTEGER NOT NULL DEFAULT 0,
        total_edited INTEGER NOT NULL DEFAULT 0,
        last_updated TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learned_rules (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        rule_text TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
    `);

    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO category_autonomy
      (category, consecutive_unedited, eligible_for_autonomy, autonomy_enabled, safety_locked, total_reviewed, total_edited, last_updated)
      VALUES (?, 0, 0, 0, ?, 0, 0, ?)
    `);
    for (const cat of EmailCategorySchema.options) {
      stmt.run(cat, HIGH_RISK_CATEGORIES.has(cat) ? 1 : 0, now);
    }
  }

  saveDraftInteraction(input: Omit<StoredInteraction, "id" | "humanEditedReply" | "finalSentReply" | "approvalOutcome" | "correctionReason" | "createdAt" | "updatedAt">): StoredInteraction {
    const id = `int_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO interactions (
          id, email_id, original_subject, original_body, predicted_category, risk_level,
          knowledge_status, source_urls_json, generated_draft, human_edited_reply, final_sent_reply,
          approval_outcome, correction_reason, prompt_version, model_used, latency_ms, cost_usd,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'pending', NULL, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.emailId,
        input.originalSubject,
        input.originalBody,
        input.predictedCategory,
        input.riskLevel,
        input.knowledgeStatus,
        JSON.stringify(input.sourceUrls),
        input.generatedDraft,
        input.promptVersion,
        input.modelUsed,
        input.latencyMs,
        input.costUsd,
        now,
        now
      );

    return {
      ...input,
      id,
      humanEditedReply: null,
      finalSentReply: null,
      approvalOutcome: "pending",
      correctionReason: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  recordHumanDecision(params: {
    interactionId: string;
    action: "approve" | "edit" | "reject" | "escalate";
    finalReply?: string;
    correctionReason?: string;
  }): { interaction: StoredInteraction; autonomy: CategoryAutonomyState } {
    const row = this.db
      .prepare("SELECT * FROM interactions WHERE id = ?")
      .get(params.interactionId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Interaction not found: ${params.interactionId}`);
    }

    const category = row.predicted_category as EmailCategory;
    const generatedDraft = String(row.generated_draft);
    const finalReply = params.finalReply ?? generatedDraft;
    const now = new Date().toISOString();

    const isUnchanged =
      params.action === "approve" &&
      normalizeReplyForComparison(finalReply) === normalizeReplyForComparison(generatedDraft);

    let outcome: StoredInteraction["approvalOutcome"] = "approved_unchanged";
    if (params.action === "reject") {
      outcome = "rejected";
    } else if (params.action === "escalate") {
      outcome = "escalated";
    } else if (!isUnchanged) {
      outcome = "approved_edited";
    }

    this.db
      .prepare(
        `UPDATE interactions
         SET human_edited_reply = ?, final_sent_reply = ?, approval_outcome = ?, correction_reason = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        isUnchanged ? null : finalReply,
        params.action === "reject" || params.action === "escalate" ? null : finalReply,
        outcome,
        params.correctionReason ?? null,
        now,
        params.interactionId
      );

    if (params.correctionReason && params.correctionReason.trim().length > 4) {
      this.db
        .prepare("INSERT INTO learned_rules (id, category, rule_text, active, created_at) VALUES (?, ?, ?, 1, ?)")
        .run(`rule_${crypto.randomUUID().slice(0, 8)}`, category, params.correctionReason.trim(), now);
    }

    // Update 20-consecutive-approval counter
    const autoRow = this.db
      .prepare("SELECT * FROM category_autonomy WHERE category = ?")
      .get(category) as Record<string, unknown>;

    const safetyLocked = Boolean(autoRow.safety_locked) || HIGH_RISK_CATEGORIES.has(category);
    let consecutive = Number(autoRow.consecutive_unedited);
    let totalReviewed = Number(autoRow.total_reviewed) + 1;
    let totalEdited = Number(autoRow.total_edited);
    let autonomyEnabled = Boolean(autoRow.autonomy_enabled);

    if (outcome === "approved_unchanged") {
      consecutive += 1;
    } else {
      // Reset streak on any edit, rejection, or escalation; disable autonomy if quality drops
      consecutive = 0;
      totalEdited += 1;
      autonomyEnabled = false;
    }

    const eligible = !safetyLocked && consecutive >= AUTONOMY_THRESHOLD;
    this.db
      .prepare(
        `UPDATE category_autonomy
         SET consecutive_unedited = ?, eligible_for_autonomy = ?, autonomy_enabled = ?,
             total_reviewed = ?, total_edited = ?, last_updated = ?
         WHERE category = ?`
      )
      .run(consecutive, eligible ? 1 : 0, autonomyEnabled ? 1 : 0, totalReviewed, totalEdited, now, category);

    const updated = this.getInteraction(params.interactionId)!;
    const autonomy = this.getCategoryAutonomy(category);
    return { interaction: updated, autonomy };
  }

  setCategoryAutonomyEnabled(category: EmailCategory, enabled: boolean): CategoryAutonomyState {
    const state = this.getCategoryAutonomy(category);
    if (state.safetyLocked) {
      throw new Error(`Category '${category}' is safety-locked and cannot use autonomous sending.`);
    }
    if (enabled && !state.eligibleForAutonomy) {
      throw new Error(`Category '${category}' needs ${AUTONOMY_THRESHOLD} consecutive unedited approvals first.`);
    }
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE category_autonomy SET autonomy_enabled = ?, last_updated = ? WHERE category = ?")
      .run(enabled ? 1 : 0, now, category);
    return this.getCategoryAutonomy(category);
  }

  getCategoryAutonomy(category: EmailCategory): CategoryAutonomyState {
    const r = this.db
      .prepare("SELECT * FROM category_autonomy WHERE category = ?")
      .get(category) as Record<string, unknown>;
    return {
      category: r.category as EmailCategory,
      consecutiveUnedited: Number(r.consecutive_unedited),
      eligibleForAutonomy: Boolean(r.eligible_for_autonomy),
      autonomyEnabled: Boolean(r.autonomy_enabled),
      safetyLocked: Boolean(r.safety_locked),
      totalReviewed: Number(r.total_reviewed),
      totalEdited: Number(r.total_edited),
      lastUpdated: String(r.last_updated),
    };
  }

  listAutonomyStates(): CategoryAutonomyState[] {
    const rows = this.db.prepare("SELECT category FROM category_autonomy ORDER BY category").all() as Array<{
      category: EmailCategory;
    }>;
    return rows.map((r) => this.getCategoryAutonomy(r.category));
  }

  getLearnedRules(category: EmailCategory): string[] {
    const rows = this.db
      .prepare("SELECT rule_text FROM learned_rules WHERE category = ? AND active = 1 ORDER BY created_at DESC LIMIT 5")
      .all(category) as Array<{ rule_text: string }>;
    return rows.map((r) => r.rule_text);
  }

  listLearnedRules(limit: number = 30): Array<{ id: string; category: EmailCategory; ruleText: string; active: boolean; createdAt: string }> {
    const rows = this.db
      .prepare("SELECT id, category, rule_text, active, created_at FROM learned_rules ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      category: r.category as EmailCategory,
      ruleText: String(r.rule_text),
      active: Boolean(r.active),
      createdAt: String(r.created_at),
    }));
  }

  setLearnedRuleActive(ruleId: string, active: boolean): void {
    this.db.prepare("UPDATE learned_rules SET active = ? WHERE id = ?").run(active ? 1 : 0, ruleId);
  }

  getInteraction(id: string): StoredInteraction | null {
    const r = this.db.prepare("SELECT * FROM interactions WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      emailId: String(r.email_id),
      originalSubject: String(r.original_subject),
      originalBody: String(r.original_body),
      predictedCategory: r.predicted_category as EmailCategory,
      riskLevel: r.risk_level as StoredInteraction["riskLevel"],
      knowledgeStatus: String(r.knowledge_status),
      sourceUrls: JSON.parse(String(r.source_urls_json || "[]")),
      generatedDraft: String(r.generated_draft),
      humanEditedReply: r.human_edited_reply ? String(r.human_edited_reply) : null,
      finalSentReply: r.final_sent_reply ? String(r.final_sent_reply) : null,
      approvalOutcome: r.approval_outcome as StoredInteraction["approvalOutcome"],
      correctionReason: r.correction_reason ? String(r.correction_reason) : null,
      promptVersion: String(r.prompt_version),
      modelUsed: String(r.model_used),
      latencyMs: Number(r.latency_ms),
      costUsd: Number(r.cost_usd),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listInteractions(limit: number = 50): StoredInteraction[] {
    const rows = this.db
      .prepare("SELECT id FROM interactions ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<{ id: string }>;
    return rows.map((r) => this.getInteraction(r.id)!).filter(Boolean);
  }
}
