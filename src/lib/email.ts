import { getRuntimeEnv } from "./db";

const DEFAULT_FROM_EMAIL = "Nex <onboarding@resend.dev>";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char] ?? char);
}

export function isEmailConfigured(): boolean {
  const apiKey = getRuntimeEnv().RESEND_API_KEY;
  return typeof apiKey === "string" && apiKey.trim().length > 0;
}

export async function sendPasswordResetEmail(input: {
  to: string;
  code: string;
  resetUrl?: string;
}): Promise<{ sent: boolean }> {
  const env = getRuntimeEnv();
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return { sent: false };

  const from = env.RESEND_FROM_EMAIL?.trim() || DEFAULT_FROM_EMAIL;
  const resetUrl = input.resetUrl?.trim() || "";
  const safeCode = escapeHtml(input.code);
  const safeUrl = resetUrl ? escapeHtml(resetUrl) : "";

  const textParts = [
    "Recibimos una solicitud para recuperar tu contraseña de Nex.",
    "",
    `Tu código de verificación de 6 dígitos es: ${input.code}`,
    "Este código vence en 15 minutos.",
  ];
  if (resetUrl) {
    textParts.push("", `También puedes continuar desde este enlace: ${resetUrl}`);
  }
  textParts.push("", "Si no solicitaste este cambio, puedes ignorar este correo.");

  const htmlLink = safeUrl
    ? `<p style="margin:20px 0"><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#b8d7a5;color:#162016;text-decoration:none;font-weight:600">Restablecer contraseña</a></p><p style="font-size:13px;color:#555;word-break:break-all">Si el botón no funciona, copia este enlace: ${safeUrl}</p>`
    : "";

  const html = `<!doctype html>
<html lang="es">
  <body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#162016;max-width:520px;margin:24px auto;padding:0 16px">
    <h1 style="font-size:20px;margin-bottom:12px">Recupera tu contraseña de Nex</h1>
    <p>Usa el siguiente código de 6 dígitos para restablecer tu contraseña. Vence en 15 minutos:</p>
    <p style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#f2f5f0;border-radius:10px;text-align:center;margin:18px 0">${safeCode}</p>
    ${htmlLink}
    <p style="font-size:13px;color:#555;margin-top:24px">Si no solicitaste recuperar tu contraseña, ignora este mensaje.</p>
  </body>
</html>`;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: "Recupera tu contraseña de Nex",
        html,
        text: textParts.join("\n"),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      console.error(`Resend password reset email failed with status ${response.status}`);
      return { sent: false };
    }
    return { sent: true };
  } catch (error) {
    console.error("Resend password reset email request failed:", error instanceof Error ? error.message : String(error));
    return { sent: false };
  }
}
