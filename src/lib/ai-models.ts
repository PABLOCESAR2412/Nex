export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const GEMINI_MODELS = [
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    note: "Más económico y veloz · Recomendado por defecto",
    isDefault: true,
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash-Lite",
    note: "Ligero de alta frecuencia",
    isDefault: false,
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    note: "Mayor razonamiento multimodal",
    isDefault: false,
  },
] as const;

export type GeminiModelId = (typeof GEMINI_MODELS)[number]["id"];

export type AiSettingsSummary = {
  configured: boolean;
  source: "user" | "env" | "none";
  model: GeminiModelId;
  keyHint: string | null;
  canStoreKey: boolean;
};

export type AiGeneratedCopy = {
  title: string;
  description: string;
  script: string;
  channels: string;
  model: GeminiModelId;
};

export type GenerateContentAiInput = {
  mode?: "full" | "script" | "polish";
  prompt?: string;
  title?: string;
  description?: string;
  script?: string;
  channels?: string;
  brandName?: string;
  brandDescription?: string;
  mediaMeta?: {
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    durationSec?: number;
    width?: number;
    height?: number;
  };
  inlineMedia?: {
    mimeType: "video/mp4" | "video/webm" | "video/quicktime" | "image/jpeg" | "image/png" | "image/webp";
    base64: string;
  };
};
