import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import {
  ANALYSIS_MODEL_ID,
  FAL_EDIT_MODELS,
  type FalEditModel,
} from "@/lib/models";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

type RequestBody = {
  baseImage?: string;
  referenceImage?: string;
  userPrompt?: string;
  models?: Array<{
    id?: unknown;
    count?: unknown;
  }>;
  mode?: unknown;
  promptOverride?: unknown;
  ratedOutputs?: unknown;
  prePrompt?: unknown;
};

const ANALYSIS_SCHEMA = {
  name: "image_edit_reference_analysis",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      analysis_en: {
        type: "string",
        description:
          "Detailed English comparison of the base/input image and the reference image (subjects, color palette, lighting, texture, style) plus clear guidance on how to translate the reference qualities onto the base image in relation to the user prompt.",
      },
      analysis_tr: {
        type: "string",
        description:
          "Turkish translation of the base-reference comparison and the recommended adjustments for the base image.",
      },
      prompt_en: {
        type: "string",
        description:
          "Concise English prompt that can be used with an image editing model to apply the described transformation.",
      },
      prompt_tr: {
        type: "string",
        description:
          "Turkish translation of the generated image editing prompt.",
      },
    },
    required: ["analysis_en", "analysis_tr", "prompt_en", "prompt_tr"],
  },
} as const;

function ensureApiKey() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OpenAI API key is not configured.");
  }
}

function ensureFalKey(modelsToRun: FalEditModel[]) {
  if (modelsToRun.length === 0) {
    return;
  }

  if (!process.env.FAL_KEY) {
    throw new Error(
      "fal.ai API key (FAL_KEY) is not configured but image generation models were requested.",
    );
  }
}

function isImageDataUrl(value: string) {
  return /^data:image\/[a-z0-9+.-]+;base64,/i.test(value);
}

function isSupportedImageInput(value: string) {
  return isImageDataUrl(value) || /^https?:\/\//i.test(value);
}

async function runFalEdit({
  model,
  prompt,
  baseImageDataUrl,
  count,
}: {
  model: FalEditModel;
  prompt: string;
  baseImageDataUrl: string;
  count: number;
}) {
  const falKey = process.env.FAL_KEY!;
  const clampedCount = Math.max(1, Math.min(count, model.maxSamples));

  try {
    const payload: Record<string, unknown> = {
      prompt,
      num_images: clampedCount,
    };

    switch (model.id) {
      case "fal-ai/qwen-image-edit":
      case "fal-ai/flux-pro/kontext/max":
      case "fal-ai/gpt-image-1-mini/edit": {
        payload.image_url = baseImageDataUrl;
        break;
      }
      default: {
        payload.image_urls = [baseImageDataUrl];
        break;
      }
    }

    if (
      model.id === "fal-ai/nano-banana/edit" ||
      model.id === "fal-ai/gpt-image-1-mini/edit"
    ) {
      payload.output_format = "jpeg";
    }

    if (model.id === "fal-ai/bytedance/seedream/v4/edit") {
      payload.enable_safety_checker = true;
      payload.enhance_prompt_mode = "standard";
    }

    const response = await fetch(`https://fal.run/${model.id}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Key ${falKey}`,
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const message =
        (data as { error?: { message?: string } } | null)?.error?.message ??
        `fal.ai request failed with status ${response.status}`;
      throw new Error(message);
    }

    const imagesArray =
      (Array.isArray((data as { images?: unknown }).images)
        ? (data as { images?: unknown }).images
        : undefined) ??
      (data as {
        output?: {
          images?: Array<{
            url?: string;
            image_url?: string;
            b64_json?: string;
          }>;
        };
      } | null)?.output?.images ??
      [];

    const imageUrls = (
      Array.isArray(imagesArray) ? imagesArray : []
    )
      .map((image) => {
        if (image?.url) {
          return image.url;
        }
        if (image?.image_url) {
          return image.image_url;
        }
        if (image?.b64_json) {
          return `data:image/png;base64,${image.b64_json}`;
        }
        return undefined;
      })
      .filter((value): value is string => Boolean(value));

    const result: { images: string[]; error?: string } = {
      images: imageUrls,
    };

    if (imageUrls.length === 0) {
      result.error = "fal.ai response did not include any image outputs.";
    }

    return result;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown fal.ai error.";
    return {
      error: message,
      images: [],
    };
  }
}

export async function POST(request: NextRequest) {
  try {
    ensureApiKey();

    let body: RequestBody;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Request body must be valid JSON." },
        { status: 400 },
      );
    }

    const baseImageDataUrl = body.baseImage;
    const referenceImageDataUrl = body.referenceImage;
    const userPrompt = (body.userPrompt ?? "").trim();
    const requestedModels = Array.isArray(body.models)
      ? body.models
          .map((entry) => {
            const id =
              typeof entry?.id === "string" ? entry.id.trim() : undefined;
            const count =
              typeof entry?.count === "number"
                ? Math.floor(entry.count)
                : undefined;
            return { id, count };
          })
          .filter((entry) => entry.id && (entry.count ?? 0) > 0)
      : [];

    const modelsToRun = requestedModels
      .map((entry) => {
        const model = FAL_EDIT_MODELS.find((candidate) => candidate.id === entry.id);
        if (!model) {
          return null;
        }
        return {
          model,
          count: entry.count ?? 1,
        };
      })
      .filter(
        (value): value is { model: FalEditModel; count: number } => value !== null,
      );

    const modeInput =
      typeof body.mode === "string" ? body.mode.toLowerCase() : undefined;
    const mode =
      modeInput === "generate"
        ? "generate"
        : modeInput === "iterate"
          ? "iterate"
          : "analyze";
    const isGenerate = mode === "generate";
    const isIterate = mode === "iterate";

    if (!baseImageDataUrl) {
      return NextResponse.json(
        { error: "Please provide the source image that should be edited." },
        { status: 400 },
      );
    }

    if (!referenceImageDataUrl) {
      return NextResponse.json(
        { error: "Please provide a reference image for analysis." },
        { status: 400 },
      );
    }

    if (
      !isSupportedImageInput(baseImageDataUrl) ||
      !isSupportedImageInput(referenceImageDataUrl)
    ) {
      return NextResponse.json(
        {
          error:
            "Images must be provided as base64 data URLs or reachable HTTP(S) links.",
        },
        { status: 400 },
      );
    }

    if (mode === "analyze" && !userPrompt) {
      return NextResponse.json(
        { error: "Please describe the edit (e.g., color transfer, mood change)." },
        { status: 400 },
      );
    }

    if (isGenerate && modelsToRun.length === 0) {
      return NextResponse.json(
        { error: "Select at least one fal.ai model before proceeding." },
        { status: 400 },
      );
    }

    if (isGenerate) {
      ensureFalKey(modelsToRun.map((item) => item.model));
    }

    if (isGenerate) {
      const promptOverride =
        typeof body.promptOverride === "string"
          ? body.promptOverride.trim()
          : "";

      if (!promptOverride) {
        return NextResponse.json(
          {
            error:
              "An English edit prompt is required before running the fal.ai models.",
          },
          { status: 400 },
        );
      }

      const generationResults = await Promise.all(
        modelsToRun.map(async ({ model, count }) => {
          const falResult = await runFalEdit({
            model,
            prompt: promptOverride,
            baseImageDataUrl,
            count,
          });

          return {
            modelId: model.id,
            modelLabel: model.label,
            requested: count,
            images: falResult.images,
            error: falResult.error,
          };
        }),
      );

      return NextResponse.json({
        generations: generationResults,
      });
    }

    if (isIterate) {
      const previousPrompt =
        typeof body.promptOverride === "string"
          ? body.promptOverride.trim()
          : "";
      const prePrompt =
        typeof body.prePrompt === "string" ? body.prePrompt.trim() : "";

      type RatedOutputSummary = {
        url: string;
        rating: number;
        modelLabel?: string;
      };

      const ratedOutputsRaw = Array.isArray(body.ratedOutputs)
        ? body.ratedOutputs
        : [];

      const ratedOutputs: RatedOutputSummary[] = ratedOutputsRaw
        .map((entry) => {
          if (
            !entry ||
            typeof (entry as { url?: unknown }).url !== "string" ||
            typeof (entry as { rating?: unknown }).rating !== "number"
          ) {
            return null;
          }

          const url = ((entry as { url: string }).url ?? "").trim();
          const ratingInput = Number((entry as { rating: number }).rating);
          const clampedRating = Math.max(0, Math.min(10, Math.round(ratingInput)));

          if (!url) {
            return null;
          }

          const modelLabel =
            typeof (entry as { modelLabel?: unknown }).modelLabel === "string"
              ? ((entry as { modelLabel?: string }).modelLabel ?? "").trim()
              : undefined;
          const modelId =
            typeof (entry as { modelId?: unknown }).modelId === "string"
              ? ((entry as { modelId?: string }).modelId ?? "").trim()
              : undefined;

          const summary: RatedOutputSummary = {
            url,
            rating: clampedRating,
            modelLabel: modelLabel || modelId || undefined,
          };

          return summary;
        })
        .filter(
          (value): value is RatedOutputSummary => value !== null,
        )
        .sort((a, b) => b.rating - a.rating)
        .slice(0, 6);

      const iterationMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
        {
          role: "system",
          content:
            "You are an expert multilingual image-editing assistant guiding an iterative workflow. Assess the base image, reference image, and the rated outputs to decide what should change or stay the same for the next edit. Respect the user's notes and deliver refined guidance plus prompts in English and Turkish.",
        },
      ];

      const userContent: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
        {
          type: "text",
          text: `The user would like to perform this edit: ${userPrompt}`,
        },
      ];

      if (previousPrompt) {
        userContent.push({
          type: "text",
          text: `Previous English prompt that was used: ${previousPrompt}`,
        });
      }

      if (prePrompt) {
        userContent.push({
          type: "text",
          text: `Additional pre-prompt notes for the next iteration: ${prePrompt}`,
        });
      }

      userContent.push(
        {
          type: "text",
          text: "Here is the current base image that should be transformed next:",
        },
        {
          type: "image_url",
          image_url: {
            url: baseImageDataUrl,
          },
        },
        {
          type: "text",
          text: "Here is the current reference image defining the target style:",
        },
        {
          type: "image_url",
          image_url: {
            url: referenceImageDataUrl,
          },
        },
      );

      if (ratedOutputs.length > 0) {
        userContent.push({
          type: "text",
          text:
            "Here are rated outputs from the previous iteration. Study them to understand what works or fails and incorporate the best ideas.",
        });

        ratedOutputs.forEach((output, index) => {
          userContent.push(
            {
              type: "text",
              text: `Rated output ${index + 1}: ${output.modelLabel ?? "Unknown model"} scored ${output.rating}/10.`,
            },
            {
              type: "image_url",
              image_url: {
                url: output.url,
              },
            },
          );
        });
      } else {
        userContent.push({
          type: "text",
          text: "No rated outputs were provided from the previous iteration.",
        });
      }

      userContent.push({
        type: "text",
        text:
          "Considering the inputs above, explain how to iterate on the base image, drawing on successful aspects from the rated outputs and improving shortcomings. Then provide updated English and Turkish prompts ready for the next round of editing.",
      });

      iterationMessages.push({
        role: "user",
        content: userContent,
      });

      const iterationAnalysis = await openai.chat.completions.create({
        model: ANALYSIS_MODEL_ID,
        ...(ANALYSIS_MODEL_ID === "gpt-5" || ANALYSIS_MODEL_ID === "gpt-5-mini"
          ? {}
          : { temperature: 0.5 }),
        response_format: {
          type: "json_schema",
          json_schema: ANALYSIS_SCHEMA,
        },
        messages: iterationMessages,
      });

      const iterationContent =
        iterationAnalysis.choices[0]?.message?.content?.trim();

      if (!iterationContent) {
        return NextResponse.json(
          {
            error:
              "ChatGPT iteration analysis did not return any content. Please adjust your notes or ratings and try again.",
          },
          { status: 500 },
        );
      }

      let parsedIteration: {
        analysis_en: string;
        analysis_tr: string;
        prompt_en: string;
        prompt_tr: string;
      };

      try {
        parsedIteration = JSON.parse(iterationContent);
      } catch {
        return NextResponse.json(
          {
            error:
              "Failed to parse ChatGPT iteration response. Please simplify your request and try again.",
          },
          { status: 500 },
        );
      }

      const promptForGeneration = parsedIteration.prompt_en?.trim();

      if (!promptForGeneration) {
        return NextResponse.json(
          {
            error:
              "Iteration response did not include a usable English prompt. Please refine your notes and try again.",
          },
          { status: 500 },
        );
      }

      return NextResponse.json({
        analysis: {
          en: parsedIteration.analysis_en,
          tr: parsedIteration.analysis_tr,
        },
        prompt: {
          en: parsedIteration.prompt_en,
          tr: parsedIteration.prompt_tr,
        },
        prompt_for_next_run: promptForGeneration,
      });
    }

    const analysisResponse = await openai.chat.completions.create({
      model: ANALYSIS_MODEL_ID,
      ...(ANALYSIS_MODEL_ID === "gpt-5" || ANALYSIS_MODEL_ID === "gpt-5-mini"
        ? {}
        : { temperature: 0.5 }),
      response_format: {
        type: "json_schema",
        json_schema: ANALYSIS_SCHEMA,
      },
      messages: [
        {
          role: "system",
          content:
            "You are an expert multilingual image-editing assistant. Closely examine both the base/input image and the reference image, compare their subjects, composition, lighting, palette, and textures, and determine what should be preserved or changed. Explain how to adjust the base image so it reflects the reference style while honoring the user's request. Respond with an English analysis, a Turkish analysis, an English edit prompt, and a Turkish edit prompt.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `The user would like to perform this edit: ${userPrompt}`,
            },
            {
              type: "text",
              text: "Here is the base image that should be transformed:",
            },
            {
              type: "image_url",
              image_url: {
                url: baseImageDataUrl,
              },
            },
            {
              type: "text",
              text: "Here is the reference image that defines the target style:",
            },
            {
              type: "image_url",
              image_url: {
                url: referenceImageDataUrl,
              },
            },
            {
              type: "text",
              text: "Analyze both images: describe the notable qualities of the base image, describe the desired reference characteristics, highlight the key differences, and give step-by-step guidance on how to transform the base so it aligns with the reference while satisfying the user's request.",
            },
          ],
        },
      ],
    });

    const analysisContent =
      analysisResponse.choices[0]?.message?.content?.trim();

    if (!analysisContent) {
      return NextResponse.json(
        {
          error:
            "ChatGPT analysis did not return any content. Please try again with a different description.",
        },
        { status: 500 },
      );
    }

    let parsedAnalysis: {
      analysis_en: string;
      analysis_tr: string;
      prompt_en: string;
      prompt_tr: string;
    };

    try {
      parsedAnalysis = JSON.parse(analysisContent);
    } catch {
      return NextResponse.json(
        {
          error:
            "Failed to parse ChatGPT response. Please try again with a simpler request.",
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      analysis: {
        en: parsedAnalysis.analysis_en,
        tr: parsedAnalysis.analysis_tr,
      },
      prompt: {
        en: parsedAnalysis.prompt_en,
        tr: parsedAnalysis.prompt_tr,
      },
      generations: [],
    });
  } catch (error) {
    console.error(error);
    const message =
      error instanceof Error ? error.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
