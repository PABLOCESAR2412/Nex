import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "./auth";
import type { AiGeneratedCopy, AiSettingsSummary } from "./ai-models";

export {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODELS,
  type AiGeneratedCopy,
  type AiSettingsSummary,
  type GeminiModelId,
  type GenerateContentAiInput,
} from "./ai-models";

const MAX_INLINE_BASE64_LEN = 11_000_000;

const generateInputSchema = z.object({
  mode: z.enum(["full", "script", "polish"]).default("full"),
  prompt: z.string().max(1500).optional(),
  title: z.string().max(200).optional(),
  description: z.string().max(4000).optional(),
  script: z.string().max(20000).optional(),
  channels: z.string().max(200).optional(),
  brandName: z.string().max(100).optional(),
  brandDescription: z.string().max(400).optional(),
  mediaMeta: z.object({
    fileName: z.string().max(260).optional(),
    mimeType: z.string().max(120).optional(),
    sizeBytes: z.number().nonnegative().optional(),
    durationSec: z.number().nonnegative().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  }).optional(),
  inlineMedia: z.object({
    mimeType: z.enum(["video/mp4", "video/webm", "video/quicktime", "image/jpeg", "image/png", "image/webp"]),
    base64: z.string().min(1).max(MAX_INLINE_BASE64_LEN),
  }).optional(),
});

export const getAiSettingsFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AiSettingsSummary> => {
    const { getAiSettings } = await import("./ai.server");
    return getAiSettings(context.session.userId);
  });

export const saveAiSettingsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    apiKey: z.string().trim().max(300).optional(),
    model: z.enum(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"]).optional(),
  }))
  .handler(async ({ data, context }): Promise<AiSettingsSummary> => {
    const { saveAiSettings } = await import("./ai.server");
    return saveAiSettings(context.session.userId, data);
  });

export const deleteAiSettingsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AiSettingsSummary> => {
    const { deleteAiSettings } = await import("./ai.server");
    return deleteAiSettings(context.session.userId);
  });

export const testAiConnectionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { testAiConnection } = await import("./ai.server");
    return testAiConnection(context.session.userId);
  });

export const generateContentWithAiFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(generateInputSchema)
  .handler(async ({ data, context }): Promise<AiGeneratedCopy> => {
    const { generateEditorialCopy } = await import("./ai.server");
    return generateEditorialCopy(context.session.userId, data);
  });
