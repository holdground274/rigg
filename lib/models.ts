export const ANALYSIS_MODEL_ID = "gpt-5";

export type FalEditModel = {
  id: string;
  label: string;
  description: string;
  maxSamples: number;
};

export const FAL_EDIT_MODELS: FalEditModel[] = [
  {
    id: "fal-ai/bytedance/seedream/v4/edit",
    label: "SeeDream v4 (Edit)",
    description:
      "ByteDance SeeDream v4 editor for high-quality photorealistic transformations.",
    maxSamples: 4,
  },
  {
    id: "fal-ai/nano-banana/edit",
    label: "Nano Banana",
    description: "Fast, lightweight image edit model suitable for quick drafts.",
    maxSamples: 8,
  },
  {
    id: "fal-ai/qwen-image-edit",
    label: "Qwen Image Edit",
    description: "Qwen editor with strong semantic alignment capabilities.",
    maxSamples: 4,
  },
  {
    id: "fal-ai/flux-pro/kontext/max",
    label: "Flux Pro Kontext Max",
    description: "Kontext MAX variant tuned for stylistic remixes.",
    maxSamples: 4,
  },
  {
    id: "fal-ai/reve/edit",
    label: "Reve (Edit)",
    description: "Reve image edit model suitable for stylized transformations.",
    maxSamples: 4,
  },
  {
    id: "fal-ai/gpt-image-1-mini/edit",
    label: "GPT Image 1 Mini (Edit)",
    description: "OpenAI GPT-Image mini edit model via fal.ai.",
    maxSamples: 4,
  },
];
