import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { recordActivity } from "../lib/activity";
import { getDb } from "../lib/db";

export const Route = createFileRoute("/api/social/instagram/disconnect")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const session = await getCurrentSession();
        if (!session || session.passwordChangeRequired) return Response.json({ error: "Inicia sesión para gestionar las cuentas." }, { status: 401 });
        let input: { accountId?: unknown };
        try { input = await request.json(); } catch { return Response.json({ error: "Solicitud no válida." }, { status: 400 }); }
        if (typeof input.accountId !== "string") return Response.json({ error: "Falta la cuenta." }, { status: 400 });

        const db = getDb();
        const [result] = await db.batch([
          db.prepare("UPDATE social_accounts SET status = 'desconectada', token_ciphertext = NULL, token_iv = NULL, token_expires_at = NULL, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND platform = 'Instagram' AND provider = 'nex'")
            .bind(input.accountId, session.userId),
          db.prepare("DELETE FROM instagram_media_grants WHERE user_id = ? AND job_id IN (SELECT id FROM instagram_publish_jobs WHERE account_id = ? AND user_id = ? AND status IN ('creating', 'processing', 'publishing'))")
            .bind(session.userId, input.accountId, session.userId),
          db.prepare(`UPDATE instagram_publish_jobs
            SET status = CASE status WHEN 'publishing' THEN 'needs_review' ELSE 'failed' END,
            error = 'Cuenta desconectada durante la publicación.', updated_at = datetime('now')
            WHERE account_id = ? AND user_id = ? AND status IN ('creating', 'processing', 'publishing')`)
            .bind(input.accountId, session.userId),
        ]);
        if (!result.meta.changes) return Response.json({ error: "No se encontró la cuenta." }, { status: 404 });
        await recordActivity(db, {
          code: "INSTAGRAM_DISCONNECT",
          userId: session.userId,
          method: "POST",
          path: "/api/social/instagram/disconnect",
          summary: "Desconectó una cuenta de Instagram",
          response: { ok: true, accountId: input.accountId },
        });
        return Response.json({ ok: true });
      },
    },
  },
});
