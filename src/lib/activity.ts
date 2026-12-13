import type { Session } from "./auth";
import { getRuntimeEnv, newId } from "./db";

export type ActivityLogItem = {
  id: string;
  code: string;
  user_id: string;
  user_name: string | null;
  user_email: string | null;
  user_role: string;
  method: string;
  path: string;
  summary: string;
  response_json: string | null;
  created_at: string;
};

export type RecordActivityInput = {
  code: string;
  userId: string;
  userName?: string | null;
  userEmail?: string | null;
  userRole?: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  summary: string;
  response?: unknown;
};

const MAX_RESPONSE_JSON_LENGTH = 4000;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function configuredAdminEmails(): Set<string> {
  const raw = getRuntimeEnv().NEX_ADMIN_EMAILS;
  return new Set((raw ?? "").split(/[\n,]/).map((email) => email.trim().toLowerCase()).filter(Boolean));
}

function roleForEmail(email: string | null | undefined, adminEmails: Set<string>): "admin" | "user" {
  if (!email) return "user";
  return adminEmails.has(email.trim().toLowerCase()) ? "admin" : "user";
}

function serializeResponse(response: unknown): string | null {
  if (response === undefined) return null;
  try {
    const raw = typeof response === "string" ? response : JSON.stringify(response);
    if (!raw) return null;
    return raw.length > MAX_RESPONSE_JSON_LENGTH
      ? `${raw.slice(0, MAX_RESPONSE_JSON_LENGTH - 3)}...`
      : raw;
  } catch {
    return null;
  }
}

export async function recordActivity(db: D1Database, entry: RecordActivityInput): Promise<void> {
  try {
    let userName = entry.userName ?? null;
    let userEmail = entry.userEmail ?? null;
    if (!userEmail) {
      const user = await db
        .prepare("SELECT name, email FROM users WHERE id = ?")
        .bind(entry.userId)
        .first<{ name: string | null; email: string }>();
      if (user) {
        userName = userName ?? user.name ?? null;
        userEmail = user.email;
      }
    }
    const adminEmails = configuredAdminEmails();
    const userRole = entry.userRole ?? roleForEmail(userEmail, adminEmails);
    const responseJson = serializeResponse(entry.response);

    await db
      .prepare(`INSERT INTO activity_logs
        (id, code, user_id, user_name, user_email, user_role, method, path, summary, response_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        newId(),
        entry.code,
        entry.userId,
        userName,
        userEmail,
        userRole,
        entry.method,
        entry.path,
        entry.summary,
        responseJson,
      )
      .run();
  } catch {
    // Activity logging must never break primary application requests.
  }
}

export async function listActivity(
  db: D1Database,
  session: Pick<Session, "userId">,
  limit = DEFAULT_LIMIT,
): Promise<ActivityLogItem[]> {
  const safeLimit = Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit) || DEFAULT_LIMIT));
  try {
    const adminEmails = configuredAdminEmails();
    let isAdmin = false;
    if (adminEmails.size > 0) {
      const requester = await db
        .prepare("SELECT email FROM users WHERE id = ?")
        .bind(session.userId)
        .first<{ email: string }>();
      isAdmin = roleForEmail(requester?.email, adminEmails) === "admin";
    }

    const statement = isAdmin
      ? db.prepare(`SELECT id, code, user_id, user_name, user_email, user_role, method, path, summary, response_json, created_at
          FROM activity_logs
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?`).bind(safeLimit)
      : db.prepare(`SELECT id, code, user_id, user_name, user_email, user_role, method, path, summary, response_json, created_at
          FROM activity_logs
          WHERE user_id = ?
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?`).bind(session.userId, safeLimit);

    const { results } = await statement.all<ActivityLogItem>();
    return results ?? [];
  } catch {
    return [];
  }
}
