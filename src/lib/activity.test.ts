// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: { NEX_ADMIN_EMAILS: "admin@nex.example" } as Record<string, string | undefined>,
  users: new Map<string, { name: string | null; email: string }>([
    ["admin-1", { name: "Admin", email: "admin@nex.example" }],
    ["user-1", { name: "Creador", email: "user@nex.example" }],
  ]),
  logs: [] as Array<Record<string, unknown>>,
  failDb: false,
}));

vi.mock("./db", () => ({
  newId: () => `log-${state.logs.length + 1}`,
  getRuntimeEnv: () => state.env,
  getDb: () => ({}),
}));

import { listActivity, recordActivity } from "./activity";

function makeMockDb(): D1Database {
  return {
    prepare: (sql: string) => ({
      bind: (...values: unknown[]) => ({
        first: async () => {
          if (state.failDb) throw new Error("D1 unavailable");
          if (sql.includes("FROM users WHERE id = ?")) {
            return state.users.get(String(values[0])) ?? null;
          }
          return null;
        },
        run: async () => {
          if (state.failDb) throw new Error("no such table: activity_logs");
          if (sql.includes("INSERT INTO activity_logs")) {
            state.logs.push({
              id: values[0],
              code: values[1],
              user_id: values[2],
              user_name: values[3],
              user_email: values[4],
              user_role: values[5],
              method: values[6],
              path: values[7],
              summary: values[8],
              response_json: values[9],
              created_at: "2026-12-12 18:55:00",
            });
          }
          return { meta: { changes: 1 } };
        },
        all: async () => {
          if (state.failDb) throw new Error("no such table: activity_logs");
          if (sql.includes("WHERE user_id = ?")) {
            const userId = String(values[0]);
            const limit = Number(values[1]);
            return { results: state.logs.filter((row) => row.user_id === userId).slice(0, limit) };
          }
          const limit = Number(values[0]);
          return { results: state.logs.slice(0, limit) };
        },
      }),
    }),
  } as unknown as D1Database;
}

describe("activity logs", () => {
  beforeEach(() => {
    state.logs.length = 0;
    state.failDb = false;
  });

  it("records activity with resolved user metadata and role", async () => {
    const db = makeMockDb();
    await recordActivity(db, {
      code: "CONTENT_CREATE",
      userId: "user-1",
      method: "POST",
      path: "/api/content",
      summary: "Creó la pieza «Reel de prueba»",
      response: { id: "c-1" },
    });

    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({
      code: "CONTENT_CREATE",
      user_id: "user-1",
      user_name: "Creador",
      user_email: "user@nex.example",
      user_role: "user",
      method: "POST",
      path: "/api/content",
      response_json: '{"id":"c-1"}',
    });
  });

  it("scopes listActivity to own records for regular users and returns all for admin", async () => {
    const db = makeMockDb();
    await recordActivity(db, {
      code: "CONTENT_CREATE",
      userId: "user-1",
      method: "POST",
      path: "/api/content",
      summary: "Pieza de usuario",
    });
    await recordActivity(db, {
      code: "BRAND_CREATE",
      userId: "admin-1",
      method: "POST",
      path: "/api/brands",
      summary: "Perfil de admin",
    });

    const userItems = await listActivity(db, { userId: "user-1" }, 50);
    expect(userItems).toHaveLength(1);
    expect(userItems[0]?.user_id).toBe("user-1");

    const adminItems = await listActivity(db, { userId: "admin-1" }, 50);
    expect(adminItems).toHaveLength(2);
  });

  it("never throws when activity_logs table is missing or DB fails", async () => {
    const db = makeMockDb();
    state.failDb = true;
    await expect(
      recordActivity(db, {
        code: "CONTENT_DELETE",
        userId: "user-1",
        method: "DELETE",
        path: "/api/content/c-1",
        summary: "Eliminó pieza",
      }),
    ).resolves.toBeUndefined();
    await expect(listActivity(db, { userId: "user-1" }, 20)).resolves.toEqual([]);
  });
});
