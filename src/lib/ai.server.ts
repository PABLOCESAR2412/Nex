import { createServerOnlyFn } from "@tanstack/react-start";
import { recordActivity } from "./activity";
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODELS,
  type AiGeneratedCopy,
  type AiSettingsSummary,
  type GeminiModelId,
  type GenerateContentAiInput,
} from "./ai-models";
import { getDb, getRuntimeEnv } from "./db";

const VALID_MODEL_IDS = new Set<string>(GEMINI_MODELS.map((m) => m.id));
const encoder = new TextEncoder();
const aiSalt = encoder.encode("nex-gemini-key-v1");

type UserAiRow = {
  model: string;
  api_key_ciphertext: string | null;
  api_key_iv: string | null;
  key_hint: string | null;
};

function encryptionSecretOrNull(): string | null {
  const env = getRuntimeEnv();
  const candidate =
    env.AI_ENCRYPTION_KEY?.trim() ||
    env.INSTAGRAM_TOKEN_ENCRYPTION_KEY?.trim() ||
    env.TIKTOK_TOKEN_ENCRYPTION_KEY?.trim() ||
    "";
  return encoder.encode(candidate).length >= 32 ? candidate : null;
}

async function deriveAiAesKey() {
  const secret = encryptionSecretOrNull();
  if (!secret) {
    throw new Error(
      "El servidor aún no tiene clave de cifrado para guardar API keys en D1 (AI_ENCRYPTION_KEY). Configúrala o usa GEMINI_API_KEY como secreto.",
    );
  }
  const keyMaterial = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: aiSalt, info: aiSalt },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function toBase64(bytes: Uint8Array) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return btoa(out);
}

function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
}

export async function encryptAiApiKey(apiKey: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await deriveAiAesKey(), encoder.encode(apiKey));
  return { ciphertext: toBase64(new Uint8Array(encrypted)), iv: toBase64(iv) };
}

export async function decryptAiApiKey(ciphertext: string, ivValue: string) {
  const cleartext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivValue) },
    await deriveAiAesKey(),
    fromBase64(ciphertext),
  );
  return new TextDecoder().decode(cleartext);
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`;
}

function normalizeModel(model?: string | null): GeminiModelId {
  return model && VALID_MODEL_IDS.has(model) ? (model as GeminiModelId) : DEFAULT_GEMINI_MODEL;
}

async function readUserAiRow(userId: string): Promise<UserAiRow | null> {
  try {
    return await getDb()
      .prepare("SELECT model, api_key_ciphertext, api_key_iv, key_hint FROM user_ai_settings WHERE user_id = ?")
      .bind(userId)
      .first<UserAiRow>();
  } catch {
    return null;
  }
}

export const resolveGeminiConfig = createServerOnlyFn(async (userId: string): Promise<{
  apiKey: string | null;
  model: GeminiModelId;
  source: "user" | "env" | "none";
  keyHint: string | null;
}> => {
  const row = await readUserAiRow(userId);
  const model = normalizeModel(row?.model);
  if (row?.api_key_ciphertext && row.api_key_iv) {
    try {
      const apiKey = await decryptAiApiKey(row.api_key_ciphertext, row.api_key_iv);
      if (apiKey.trim()) {
        return { apiKey: apiKey.trim(), model, source: "user", keyHint: row.key_hint ?? maskApiKey(apiKey) };
      }
    } catch {
      // Fall through to env key if server encryption secret rotated.
    }
  }
  const envKey = getRuntimeEnv().GEMINI_API_KEY?.trim() || "";
  if (envKey) {
    return { apiKey: envKey, model, source: "env", keyHint: maskApiKey(envKey) };
  }
  return { apiKey: null, model, source: "none", keyHint: null };
});

export async function getAiSettings(userId: string): Promise<AiSettingsSummary> {
  const resolved = await resolveGeminiConfig(userId);
  return {
    configured: Boolean(resolved.apiKey),
    source: resolved.source,
    model: resolved.model,
    keyHint: resolved.keyHint,
    canStoreKey: Boolean(encryptionSecretOrNull()),
  };
}

export async function saveAiSettings(
  userId: string,
  data: { apiKey?: string; model?: GeminiModelId },
): Promise<AiSettingsSummary> {
  const db = getDb();
  const existing = await readUserAiRow(userId);
  const model = normalizeModel(data.model ?? existing?.model);
  const trimmedKey = data.apiKey?.trim() || "";

  let ciphertext = existing?.api_key_ciphertext ?? null;
  let iv = existing?.api_key_iv ?? null;
  let keyHint = existing?.key_hint ?? null;

  if (trimmedKey) {
    if (trimmedKey.length < 16) {
      throw new Error("La API key de Gemini parece incompleta.");
    }
    const encrypted = await encryptAiApiKey(trimmedKey);
    ciphertext = encrypted.ciphertext;
    iv = encrypted.iv;
    keyHint = maskApiKey(trimmedKey);
  }

  await db.prepare(
    `INSERT INTO user_ai_settings (user_id, provider, model, api_key_ciphertext, api_key_iv, key_hint, updated_at)
     VALUES (?, 'gemini', ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       model = excluded.model,
       api_key_ciphertext = excluded.api_key_ciphertext,
       api_key_iv = excluded.api_key_iv,
       key_hint = excluded.key_hint,
       updated_at = datetime('now')`,
  ).bind(userId, model, ciphertext, iv, keyHint).run();

  await recordActivity(db, {
    code: "AI_SETTINGS_SAVE",
    userId,
    method: "POST",
    path: "/api/ai/settings",
    summary: `Actualizó configuración de Gemini (${model}${trimmedKey ? " y nueva clave" : ""})`,
    response: { model, keyUpdated: Boolean(trimmedKey) },
  });

  return getAiSettings(userId);
}

export async function deleteAiSettings(userId: string): Promise<AiSettingsSummary> {
  const db = getDb();
  await db.prepare(
    "UPDATE user_ai_settings SET api_key_ciphertext = NULL, api_key_iv = NULL, key_hint = NULL, updated_at = datetime('now') WHERE user_id = ?",
  ).bind(userId).run();

  await recordActivity(db, {
    code: "AI_SETTINGS_DELETE",
    userId,
    method: "POST",
    path: "/api/ai/settings/delete",
    summary: "Eliminó la API key personal de Gemini",
    response: { cleared: true },
  });

  return getAiSettings(userId);
}

export async function testAiConnection(userId: string) {
  const resolved = await resolveGeminiConfig(userId);
  if (!resolved.apiKey) {
    throw new Error("Falta configurar una API key de Gemini en Ajustes.");
  }
  const start = Date.now();
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": resolved.apiKey,
      },
      signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Responde únicamente con: OK" }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      }),
    },
  );
  const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  if (!response.ok || payload?.error) {
    throw new Error(payload?.error?.message || `Gemini respondió con error HTTP ${response.status}.`);
  }
  return {
    ok: true,
    model: resolved.model,
    latencyMs: Date.now() - start,
  };
}

function extractJsonText(rawText: string): Partial<AiGeneratedCopy> | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as Partial<AiGeneratedCopy>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Partial<AiGeneratedCopy>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export const generateEditorialCopy = createServerOnlyFn(
  async (userId: string, input: GenerateContentAiInput): Promise<AiGeneratedCopy> => {
    const resolved = await resolveGeminiConfig(userId);
    if (!resolved.apiKey) {
      throw new Error("Configura tu API key de Gemini en Ajustes → Ajustes de la aplicación para generar contenido con IA.");
    }

    const mediaSummaryLines = [
      input.mediaMeta?.fileName ? `- Archivo: ${input.mediaMeta.fileName}` : null,
      input.mediaMeta?.mimeType ? `- Formato: ${input.mediaMeta.mimeType}` : null,
      typeof input.mediaMeta?.durationSec === "number" && input.mediaMeta.durationSec > 0
        ? `- Duración aproximada: ${Math.round(input.mediaMeta.durationSec)} segundos`
        : null,
      input.mediaMeta?.width && input.mediaMeta?.height
        ? `- Resolución: ${input.mediaMeta.width}x${input.mediaMeta.height}`
        : null,
    ].filter(Boolean);

    const mode = input.mode ?? "full";
    const modeDirective = mode === "script"
      ? "Prioriza un guion con ritmo profesional ([Hook 0-3s], [Desarrollo], [Cierre y CTA]) adaptado a la duración y tono del perfil, y conserva o mejora título y descripción."
      : mode === "polish"
        ? "Pule el título, la descripción (caption con gancho inicial, valor concreto, CTA breve y 3-5 hashtags) y los canales manteniendo la esencia actual."
        : "Completa toda la ficha editorial lista para publicar: título potente, descripción/caption profesional con CTA y 3-5 hashtags relevantes, guion estructurado y canales previstos.";

    const contextLines = [
      `Modo: ${mode}. ${modeDirective}`,
      input.brandName ? `Perfil/marca: ${input.brandName}${input.brandDescription ? ` — ${input.brandDescription}` : ""}` : null,
      input.channels ? `Canales previstos actuales: ${input.channels}` : "Canales objetivo posibles: Instagram · TikTok",
      input.prompt ? `Instrucción o idea del creador: ${input.prompt}` : null,
      input.title ? `Título actual: ${input.title}` : null,
      input.description ? `Descripción actual: ${input.description}` : null,
      input.script ? `Guion/notas actuales: ${input.script}` : null,
      mediaSummaryLines.length > 0 ? `Metadatos del archivo:\n${mediaSummaryLines.join("\n")}` : null,
    ].filter(Boolean);

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (input.inlineMedia) {
      parts.push({
        inlineData: {
          mimeType: input.inlineMedia.mimeType,
          data: input.inlineMedia.base64,
        },
      });
    }
    parts.push({
      text: `${contextLines.join("\n\n")}\n\nDevuelve estrictamente un objeto JSON con las claves "title", "description", "script" y "channels". Idioma: español natural y profesional.`,
    });

    const systemInstruction =
      "Eres un director editorial de contenido vertical profesional (Instagram Reels y TikTok). " +
      "Redacta textos humanos, concisos, memorables y listos para publicar, sin exageraciones artificiales. " +
      "Título: máximo 95 caracteres, directo y con gancho real. " +
      "Descripción: caption listo para Instagram/TikTok con gancho inicial, 1-2 frases útiles o curiosas, cierre con pregunta/CTA y 3-5 hashtags relevantes. " +
      "Guion: secciones claras ([Hook 0-3s], [Desarrollo], [Cierre / CTA]) ajustadas a la duración del video. " +
      "Canales: texto breve como 'Instagram · TikTok'.";

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": resolved.apiKey,
        },
        signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.65,
            maxOutputTokens: 1400,
          },
        }),
      },
    );

    const payload = await response.json().catch(() => null) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    } | null;
    if (!response.ok || payload?.error) {
      throw new Error(payload?.error?.message || `Gemini no pudo generar el contenido (HTTP ${response.status}).`);
    }

    const rawText = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const parsed = extractJsonText(rawText);
    if (!parsed || typeof parsed.title !== "string" || !parsed.title.trim()) {
      throw new Error("Gemini devolvió una respuesta incompleta. Intenta describir brevemente el tema del video.");
    }

    const resultCopy: AiGeneratedCopy = {
      title: parsed.title.trim().slice(0, 160),
      description: typeof parsed.description === "string" ? parsed.description.trim().slice(0, 4000) : (input.description?.trim() ?? ""),
      script: typeof parsed.script === "string" ? parsed.script.trim().slice(0, 20000) : (input.script?.trim() ?? ""),
      channels: typeof parsed.channels === "string" && parsed.channels.trim()
        ? parsed.channels.trim().slice(0, 200)
        : (input.channels?.trim() || "Instagram · TikTok"),
      model: resolved.model,
    };

    await recordActivity(getDb(), {
      code: "AI_CONTENT_GENERATE",
      userId,
      method: "POST",
      path: "/api/ai/generate",
      summary: `Generó ficha editorial con ${resolved.model} («${resultCopy.title}»)`,
      response: { model: resolved.model, mode, hasMedia: Boolean(input.inlineMedia || input.mediaMeta?.fileName) },
    });

    return resultCopy;
  },
);
