'use client';

import {
  ChangeEvent,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { FAL_EDIT_MODELS } from "@/lib/models";

type ImageSelection = {
  dataUrl: string;
  filename: string;
};

type AnalysisData = {
  analysis: {
    en: string;
    tr: string;
  };
  prompt: {
    en: string;
    tr: string;
  };
};

type GenerationResult = {
  modelId: string;
  modelLabel: string;
  requested: number;
  images: string[];
  error?: string;
};

type PreviewState = {
  url: string;
  modelLabel: string;
};

type OutputBatch = {
  id: string;
  label: string;
  timestamp: number;
  results: GenerationResult[];
};

type IterationEntry = {
  id: string;
  label: string;
  timestamp: number;
  analysis: AnalysisData["analysis"];
  prompt: AnalysisData["prompt"];
  promptDraft: string;
  modelSelections: number[];
  prePrompt: string;
  outputs: OutputBatch[];
  iterationReady: boolean;
};

const MAX_FILE_BYTES = 6 * 1024 * 1024;
const IMAGE_KEY_SEPARATOR = "::";

function createId(prefix: string) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  const nonce = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${nonce}`;
}

function makeImageKey(
  iterationId: string,
  batchId: string,
  modelId: string,
  index: number,
) {
  return [
    iterationId,
    batchId,
    modelId,
    index.toString(),
  ].join(IMAGE_KEY_SEPARATOR);
}

export default function Notebook() {
  const [baseImage, setBaseImage] = useState<ImageSelection | null>(null);
  const [referenceImage, setReferenceImage] = useState<ImageSelection | null>(null);
  const [userPrompt, setUserPrompt] = useState("");
  const [iterations, setIterations] = useState<IterationEntry[]>([]);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [flaggedReference, setFlaggedReference] = useState<string | null>(null);
  const [flaggedBase, setFlaggedBase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isIterating, setIsIterating] = useState(false);
  const [isEditingPrompt, setIsEditingPrompt] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const currentIteration = iterations.at(-1) ?? null;

  const defaultModelSelections = useMemo(
    () =>
      FAL_EDIT_MODELS.map(() => 0),
    [],
  );

  const promptDraft = currentIteration?.promptDraft ?? "";
  const modelSelections = currentIteration?.modelSelections ?? defaultModelSelections;
  const prePromptNotes = currentIteration?.prePrompt ?? "";
  const iterationReady = currentIteration?.iterationReady ?? false;

  useEffect(() => {
    if (!preview) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPreview(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [preview]);

  const selectedModelsPayload = useMemo(
    () =>
      FAL_EDIT_MODELS.map((model, index) => ({
        id: model.id,
        count: modelSelections[index] ?? 0,
      })).filter((entry) => entry.count > 0),
    [modelSelections],
  );

  const updateCurrentIteration = useCallback(
    (updater: (entry: IterationEntry) => IterationEntry) => {
      setIterations((prev) => {
        if (prev.length === 0) {
          return prev;
        }
        const next = [...prev];
        next[next.length - 1] = updater(next[next.length - 1]);
        return next;
      });
    },
    [],
  );

  const resetWorkspace = useCallback(() => {
    setIterations([]);
    setRatings({});
    setFlaggedReference(null);
    setFlaggedBase(null);
    setIsEditingPrompt(false);
    setError(null);
  }, []);

  const handleLogout = useCallback(async () => {
    setIsLoggingOut(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
      });
      if (!response.ok) {
        setError("Unable to log out. Please try again.");
        setIsLoggingOut(false);
        return;
      }
      window.location.href = "/login";
    } catch {
      setError("Unable to log out. Please try again.");
      setIsLoggingOut(false);
    }
  }, []);

  const handleFileChange = useCallback(
    (
      event: ChangeEvent<HTMLInputElement>,
      setter: (image: ImageSelection) => void,
    ) => {
      const file = event.target.files?.[0];
      if (!file) {
        return;
      }

      if (!file.type.startsWith("image/")) {
        setError("Please upload an image file (PNG, JPG, or WebP).");
        return;
      }

      if (file.size > MAX_FILE_BYTES) {
        setError("Image is too large. Please choose a file under 6 MB.");
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const payload = reader.result;
        if (typeof payload === "string") {
          setter({ dataUrl: payload, filename: file.name });
          resetWorkspace();
        } else {
          setError("Failed to read the selected image. Please try again.");
        }
      };
      reader.readAsDataURL(file);
    },
    [resetWorkspace],
  );

  const handleAnalyze = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!baseImage) {
      setError("Please upload the source image you want to edit.");
      return;
    }

    if (!referenceImage) {
      setError("Please upload a reference image for the analysis.");
      return;
    }

    if (!userPrompt.trim()) {
      setError("Please describe the edit (for example: color transfer).");
      return;
    }

    setError(null);
    setIsAnalyzing(true);
    resetWorkspace();

    try {
      const response = await fetch("/api/image-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "analyze",
          baseImage: baseImage.dataUrl,
          referenceImage: referenceImage.dataUrl,
          userPrompt,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        const message =
          typeof data?.error === "string"
            ? data.error
            : "Reference analysis request failed.";
        throw new Error(message);
      }

      const analysis = data as {
        analysis: AnalysisData["analysis"];
        prompt: AnalysisData["prompt"];
      };

      const iteration: IterationEntry = {
        id: createId("iteration"),
        label: "Iteration 1",
        timestamp: Date.now(),
        analysis: analysis.analysis,
        prompt: analysis.prompt,
        promptDraft: analysis.prompt.en,
        modelSelections: [...defaultModelSelections],
        prePrompt: "",
        outputs: [],
        iterationReady: false,
      };

      setIterations([iteration]);
      setIsEditingPrompt(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while processing your request.",
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handlePromptChange = (value: string) => {
    updateCurrentIteration((entry) => ({
      ...entry,
      promptDraft: value,
      prompt: { ...entry.prompt, en: value },
      iterationReady: false,
    }));
  };

  const handlePrePromptChange = (value: string) => {
    updateCurrentIteration((entry) => ({
      ...entry,
      prePrompt: value,
    }));
  };

  const updateImageRating = useCallback((key: string, value: number) => {
    const clamped = Math.max(0, Math.min(10, Math.round(value)));
    setRatings((prev) => {
      if (prev[key] === clamped) {
        return prev;
      }
      return {
        ...prev,
        [key]: clamped,
      };
    });
  }, []);

  const adjustModelCount = useCallback(
    (modelIndex: number, delta: number) => {
      updateCurrentIteration((entry) => {
        const model = FAL_EDIT_MODELS[modelIndex];
        if (!model) {
          return entry;
        }

        const normalizedSelections = FAL_EDIT_MODELS.map(
          (_, index) => entry.modelSelections[index] ?? 0,
        );
        const current = normalizedSelections[modelIndex] ?? 0;
        const nextValue = Math.max(
          0,
          Math.min(model.maxSamples, current + delta),
        );

        if (nextValue === current) {
          return entry;
        }

        const nextSelections = [...normalizedSelections];
        nextSelections[modelIndex] = nextValue;

        return {
          ...entry,
          modelSelections: nextSelections,
        };
      });
    },
    [updateCurrentIteration],
  );

  const handleGenerate = async () => {
    const iteration = iterations.at(-1);
    if (!iteration) {
      setError("Run the analysis before generating images.");
      return;
    }

    if (!baseImage || !referenceImage) {
      setError("Images are required before generating results.");
      return;
    }

    if (selectedModelsPayload.length === 0) {
      setError("Please enable at least one fal.ai model before proceeding.");
      return;
    }

    if (!promptDraft.trim()) {
      setError("Please provide an English prompt before proceeding.");
      return;
    }

    setIsGenerating(true);
    setError(null);
    setFlaggedReference(null);
    setFlaggedBase(null);

    updateCurrentIteration((entry) => ({
      ...entry,
      promptDraft,
      prompt: { ...entry.prompt, en: promptDraft },
      iterationReady: false,
    }));

    try {
      const response = await fetch("/api/image-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "generate",
          baseImage: baseImage.dataUrl,
          referenceImage: referenceImage.dataUrl,
          userPrompt,
          promptOverride: promptDraft.trim(),
          models: selectedModelsPayload,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        const message =
          typeof data?.error === "string"
            ? data.error
            : "fal.ai generation request failed.";
        throw new Error(message);
      }

      const generationData = (data as { generations?: GenerationResult[] })
        .generations ?? [];

      if (generationData.length > 0) {
        const batchId = createId("batch");
        updateCurrentIteration((entry) => {
          const runNumber = entry.outputs.length + 1;
          return {
            ...entry,
            outputs: [
              ...entry.outputs,
              {
                id: batchId,
                label: `Run ${runNumber}`,
                timestamp: Date.now(),
                results: generationData,
              },
            ],
          };
        });

        setRatings((prev) => {
          const next = { ...prev };
          generationData.forEach((generation) => {
            generation.images.forEach((_, index) => {
              const key = makeImageKey(iteration.id, batchId, generation.modelId, index);
              if (!(key in next)) {
                next[key] = 0;
              }
            });
          });
          return next;
        });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while generating images.",
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const getImageDetails = useCallback(
    (key: string | null) => {
      if (!key) {
        return null;
      }
      const parts = key.split(IMAGE_KEY_SEPARATOR);
      if (parts.length !== 4) {
        return null;
      }
      const [iterationId, batchId, modelId, indexStr] = parts;
      const iteration = iterations.find((entry) => entry.id === iterationId);
      if (!iteration) {
        return null;
      }
      const batch = iteration.outputs.find((item) => item.id === batchId);
      if (!batch) {
        return null;
      }
      const generation = batch.results.find((item) => item.modelId === modelId);
      if (!generation) {
        return null;
      }
      const index = Number(indexStr);
      const url = generation.images[index];
      if (!url) {
        return null;
      }
      return {
        iterationId,
        iterationLabel: iteration.label,
        batchId,
        modelId,
        modelLabel: generation.modelLabel,
        index,
        url,
      };
    },
    [iterations],
  );

  const handleIterate = async () => {
    const iteration = iterations.at(-1);
    if (!iteration) {
      return;
    }

    const ratedOutputs = Object.entries(ratings)
      .filter(
        ([key, value]) =>
          value > 0 &&
          key.startsWith(`${iteration.id}${IMAGE_KEY_SEPARATOR}`),
      )
      .map(([key, value]) => {
        const details = getImageDetails(key);
        if (!details) {
          return null;
        }
        return {
          url: details.url,
          rating: value,
          modelId: details.modelId,
          modelLabel: details.modelLabel,
        };
      })
      .filter((item): item is {
        url: string;
        rating: number;
        modelId: string;
        modelLabel: string;
      } => item !== null)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, 6);

    if (ratedOutputs.length === 0) {
      setError("Rate at least one output before starting the next iteration.");
      return;
    }

    const baseSource = flaggedBase
      ? getImageDetails(flaggedBase)?.url ?? baseImage?.dataUrl
      : baseImage?.dataUrl;
    const referenceSource = flaggedReference
      ? getImageDetails(flaggedReference)?.url ?? referenceImage?.dataUrl
      : referenceImage?.dataUrl;

    if (!baseSource) {
      setError("Select or flag a base image before starting the next iteration.");
      return;
    }

    if (!referenceSource) {
      setError("Select or flag a reference image before starting the next iteration.");
      return;
    }

    setIsIterating(true);
    setError(null);
    setFlaggedBase(null);
    setFlaggedReference(null);

    updateCurrentIteration((entry) => ({
      ...entry,
      prePrompt: prePromptNotes,
      iterationReady: false,
    }));

    try {
      const response = await fetch("/api/image-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "iterate",
          baseImage: baseSource,
          referenceImage: referenceSource,
          userPrompt,
          promptOverride: promptDraft.trim(),
          prePrompt: prePromptNotes.trim() || undefined,
          ratedOutputs,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        const message =
          typeof data?.error === "string"
            ? data.error
            : "Iteration request failed.";
        throw new Error(message);
      }

      const iterationData = data as {
        analysis?: AnalysisData["analysis"];
        prompt?: AnalysisData["prompt"];
      };

      if (iterationData.analysis && iterationData.prompt) {
        const analysis = iterationData.analysis;
        const prompt = iterationData.prompt;

        setIterations((prev) => {
          const nextIndex = prev.length + 1;
          const nextEntry: IterationEntry = {
            id: createId("iteration"),
            label: `Iteration ${nextIndex}`,
            timestamp: Date.now(),
            analysis,
            prompt,
            promptDraft: prompt.en,
            modelSelections: FAL_EDIT_MODELS.map(
              (_, index) => modelSelections[index] ?? 0,
            ),
            prePrompt: "",
            outputs: [],
            iterationReady: true,
          };

          if (prev.length === 0) {
            return [nextEntry];
          }

          const next = [...prev];
          next[next.length - 1] = {
            ...next[next.length - 1],
            prePrompt: prePromptNotes,
            iterationReady: false,
          };
          next.push(nextEntry);
          return next;
        });

        setIsEditingPrompt(false);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while running the iteration.",
      );
    } finally {
      setIsIterating(false);
    }
  };

  const renderOutputs = (entry: IterationEntry, isCurrent: boolean) => {
    if (entry.outputs.length === 0) {
      return (
        <p className="rounded-lg border border-dashed border-black/10 bg-black/5 px-4 py-4 text-sm text-black/60 dark:border-white/10 dark:bg-white/10 dark:text-white/70">
          Run fal.ai models to populate this iteration's outputs.
        </p>
      );
    }

    const controlsDisabled =
      !isCurrent || isAnalyzing || isGenerating || isIterating;

    return entry.outputs.map((batch) => (
      <div key={batch.id} className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-black/60 dark:text-white/60">
            {batch.label}
          </h4>
          <span className="text-xs text-black/40 dark:text-white/40">
            {new Date(batch.timestamp).toLocaleString()}
          </span>
        </div>
        <div
          className="grid gap-4 md:gap-5"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}
        >
          {batch.results.flatMap((generation) =>
            generation.images.map((imageUrl, imageIndex) => {
              const key = makeImageKey(
                entry.id,
                batch.id,
                generation.modelId,
                imageIndex,
              );
              const sliderId = `${key}-slider`;
              const ratingValue = ratings[key] ?? 0;
              const isReference = flaggedReference === key;
              const isBase = flaggedBase === key;

              return (
                <div
                  key={key}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setPreview({
                      url: imageUrl,
                      modelLabel: generation.modelLabel,
                    })}
                  onKeyDown={(evt) => {
                    if (evt.key === "Enter" || evt.key === " ") {
                      evt.preventDefault();
                      setPreview({
                        url: imageUrl,
                        modelLabel: generation.modelLabel,
                      });
                    }
                  }}
                  className="group relative flex flex-col overflow-hidden rounded-2xl border border-black/10 bg-black/5 shadow-sm transition hover:border-black/40 focus:outline-none focus:ring-2 focus:ring-black dark:border-white/10 dark:bg-white/10 dark:hover:border-white/40 dark:focus:ring-white"
                  title="Open fullscreen"
                >
                  <img
                    src={imageUrl}
                    alt={`${generation.modelLabel} result ${imageIndex + 1}`}
                    className="block h-auto w-full object-contain"
                  />

                  {(isReference || isBase) && (
                    <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide">
                      {isReference && (
                        <span className="rounded-full bg-emerald-500/90 px-3 py-1 text-white shadow">
                          Marked as reference
                        </span>
                      )}
                      {isBase && (
                        <span className="rounded-full bg-blue-500/90 px-3 py-1 text-white shadow">
                          Marked as next base
                        </span>
                      )}
                    </div>
                  )}

                  <div
                    className="pointer-events-auto absolute right-3 top-3 flex flex-col gap-2"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      aria-pressed={isReference}
                      onClick={() =>
                        setFlaggedReference((prev) =>
                          prev === key ? null : key,
                        )}
                      className="rounded-full border border-emerald-400/70 bg-black/50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white transition hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isReference ? "Clear" : "Mark as reference"}
                    </button>
                    <button
                      type="button"
                      disabled={controlsDisabled}
                      aria-pressed={isBase}
                      onClick={() =>
                        setFlaggedBase((prev) =>
                          prev === key ? null : key,
                        )}
                      className="rounded-full border border-sky-400/70 bg-black/50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white transition hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isBase ? "Clear" : "Mark as next base"}
                    </button>
                  </div>

                  <div
                    className="pointer-events-auto absolute inset-x-3 bottom-3 rounded-xl bg-black/75 p-3 text-xs text-white shadow-lg backdrop-blur"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-wide text-white/70">
                      <span>Sample {imageIndex + 1}</span>
                      <span>{generation.modelLabel}</span>
                    </div>
                    <label
                      htmlFor={sliderId}
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-white/80"
                    >
                      Rating
                    </label>
                    <input
                      id={sliderId}
                      type="range"
                      min={0}
                      max={10}
                      step={1}
                      disabled={controlsDisabled}
                      value={ratingValue}
                      onChange={(event) => {
                        const nextValue = Number(
                          (event.target as HTMLInputElement).value,
                        );
                        updateImageRating(key, nextValue);
                      }}
                      className="w-full accent-white disabled:cursor-not-allowed"
                    />
                    <div className="mt-1 flex items-center justify-between text-[11px] text-white/70">
                      <span>0 (worst) to 10 (best)</span>
                      <span className="text-sm font-semibold text-white">
                        {ratingValue}/10
                      </span>
                    </div>
                  </div>
                </div>
              );
            }),
          )}
        </div>
      </div>
    ));
  };


  const renderIteration = (entry: IterationEntry, index: number) => {
    const isCurrent = index === iterations.length - 1;
    const entryModelSelections = isCurrent
      ? modelSelections
      : FAL_EDIT_MODELS.map((_, modelIndex) => entry.modelSelections[modelIndex] ?? 0);

    return (
      <section
        key={entry.id}
        className="space-y-6 rounded-3xl border border-black/10 bg-white/95 px-6 py-7 shadow-xl dark:border-white/10 dark:bg-black/60"
      >
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-black/50 dark:text-white/50">
              {entry.label}
            </p>
            <h2 className="text-xl font-semibold text-[var(--foreground)]">
              Prompt notebook
            </h2>
          </div>
          <span className="text-xs uppercase tracking-wide text-black/40 dark:text-white/50">
            {new Date(entry.timestamp).toLocaleString()}
          </span>
        </header>

        <article className="rounded-xl border border-black/10 bg-white/95 p-5 shadow-sm dark:border-white/10 dark:bg-black/70">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Reference analysis</h3>
            <span className="text-xs uppercase tracking-wide text-black/40 dark:text-white/50">
              Summary
            </span>
          </header>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-black/80 dark:text-white/80">
            {entry.analysis.en}
          </p>
        </article>

        <article className="rounded-xl border border-black/10 bg-white/95 p-5 shadow-sm dark:border-white/10 dark:bg-black/70">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">English prompt sent to fal.ai</h3>
            <span className="text-xs uppercase tracking-wide text-black/40 dark:text-white/50">
              Copy &amp; use
            </span>
          </header>
          <p className="text-xs text-black/50 dark:text-white/60">
            fal.ai always uses the English prompt below.
          </p>
          {isCurrent && isEditingPrompt ? (
            <textarea
              id={`${entry.id}-english-prompt`}
              value={promptDraft}
              onChange={(event) => handlePromptChange(event.target.value)}
              rows={6}
              className="mt-3 w-full rounded-lg border border-black/20 bg-white px-3 py-2 text-sm text-black shadow-sm focus:border-black focus:outline-none focus:ring-2 focus:ring-black/30 dark:border-white/20 dark:bg-black dark:text-white dark:focus:ring-white/40"
            />
          ) : (
            <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-black/5 p-3 text-xs leading-6 text-black dark:bg-white/10 dark:text-white">
              {isCurrent ? promptDraft : entry.promptDraft}
            </pre>
          )}
          {isCurrent && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setIsEditingPrompt((prev) => !prev)}
                className="inline-flex items-center justify-center rounded-lg border border-black/20 px-4 py-2 text-xs font-semibold text-black transition hover:bg-black/10 dark:border-white/40 dark:text-white dark:hover:bg-white/10"
              >
                {isEditingPrompt ? "Done editing" : "Edit English prompt"}
              </button>
            </div>
          )}
        </article>

        <article className="rounded-xl border border-black/10 bg-white/95 p-5 shadow-sm dark:border-white/10 dark:bg-black/70">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Turkish translation (read only)</h3>
          </header>
          <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-black/5 p-3 text-xs leading-6 text-black dark:bg-white/10 dark:text-white">
            {entry.prompt.tr}
          </pre>
        </article>

        <section className="space-y-3 rounded-3xl border border-black/10 bg-white/95 px-5 py-5 shadow-sm dark:border-white/10 dark:bg-black/60">
          <header className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-black/50 dark:text-white/50">
              Model configuration
            </p>
            <h3 className="text-lg font-semibold text-[var(--foreground)]">
              Select fal.ai models and request counts
            </h3>
          </header>
          <div className="space-y-3">
            {FAL_EDIT_MODELS.map((model, modelIndex) => {
              const count = entryModelSelections[modelIndex] ?? 0;

              if (!isCurrent) {
                return (
                  <div
                    key={`${entry.id}-${model.id}`}
                    className="flex flex-col gap-1 rounded-xl border border-black/10 bg-white/85 px-3 py-3 text-xs text-black/70 shadow-sm dark:border-white/20 dark:bg-black/65 dark:text-white/70 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="font-semibold text-black dark:text-white">
                      {model.label}
                    </span>
                    <span>
                      {count} {count === 1 ? "image" : "images"} requested
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={`${entry.id}-${model.id}`}
                  className="flex flex-col gap-3 rounded-xl border border-black/10 bg-white/95 px-3 py-3 text-sm text-black/70 shadow-sm dark:border-white/20 dark:bg-black/65 dark:text-white/75 sm:flex-row sm:items-center"
                >
                  <div className="flex-1">
                    <p className="font-semibold text-black dark:text-white">
                      {model.label}
                    </p>
                    <p className="text-xs text-black/60 dark:text-white/70">
                      {model.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => adjustModelCount(modelIndex, -1)}
                      disabled={isGenerating || isIterating}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-black/20 text-black transition hover:bg-black/10 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/40 dark:text-white dark:hover:bg-white/10"
                      aria-label={`Decrease samples for ${model.label}`}
                    >
                      -
                    </button>
                    <span className="w-10 text-center text-base font-semibold text-black dark:text-white">
                      {count}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustModelCount(modelIndex, 1)}
                      disabled={
                        isGenerating ||
                        isIterating ||
                        count >= model.maxSamples
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-black/20 text-black transition hover:bg-black/10 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/40 dark:text-white dark:hover:bg-white/10"
                      aria-label={`Increase samples for ${model.label}`}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {isCurrent && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-black/50 dark:text-white/60">
                fal.ai always consumes the English prompt above.
              </span>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating || isIterating}
                className="inline-flex items-center justify-center rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white shadow transition hover:bg-black/90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-white/80"
              >
                {isGenerating ? "Generating images..." : "Run fal.ai models"}
              </button>
            </div>
          )}
        </section>

        <section className="space-y-6 rounded-3xl border border-black/10 bg-white/95 px-6 py-7 shadow-xl dark:border-white/10 dark:bg-black/60">
          <header className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-black/50 dark:text-white/50">
              Review outputs
            </p>
            <h3 className="text-xl font-semibold text-[var(--foreground)]">
              Each run is tiled as a gallery
            </h3>
          </header>

          {isCurrent && iterationReady && (
            <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-3 text-xs text-emerald-900 shadow-sm dark:border-emerald-300/40 dark:bg-emerald-500/20 dark:text-emerald-100">
              Updated prompt ready. Adjust model counts and run fal.ai models to generate the next batch.
            </div>
          )}

          {renderOutputs(entry, isCurrent)}
        </section>

        <div className="space-y-3 rounded-2xl border border-black/10 bg-black/5 px-4 py-4 shadow-sm dark:border-white/10 dark:bg-white/10">
          <label
            htmlFor={`${entry.id}-next-notes`}
            className="text-xs font-semibold uppercase tracking-wide text-black/60 dark:text-white/60"
          >
            Next prompt notes
          </label>
          {isCurrent ? (
            <textarea
              id={`${entry.id}-next-notes`}
              value={prePromptNotes}
              onChange={(event) => handlePrePromptChange(event.target.value)}
              placeholder="Draft adjustments or pre-prompts for the next run..."
              className="h-28 w-full resize-y rounded-xl border border-black/20 bg-white/90 p-3 text-sm text-black shadow-inner transition focus:border-black focus:outline-none focus:ring-2 focus:ring-black/20 dark:border-white/20 dark:bg-black/40 dark:text-white dark:focus:border-white dark:focus:ring-white/30"
            />
          ) : entry.prePrompt ? (
            <pre className="whitespace-pre-wrap rounded-xl border border-black/10 bg-white/80 px-3 py-3 text-sm text-black/70 shadow-inner dark:border-white/10 dark:bg-black/50 dark:text-white/70">
              {entry.prePrompt}
            </pre>
          ) : (
            <p className="text-xs text-black/50 dark:text-white/60">
              No notes recorded for this iteration.
            </p>
          )}
          {isCurrent && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] uppercase tracking-wide text-black/40 dark:text-white/40">
                Notes stay local so you can plan the upcoming edit.
              </span>
              <button
                type="button"
                onClick={handleIterate}
                disabled={isIterating || isGenerating || isAnalyzing}
                className="rounded-full bg-black px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white shadow transition hover:bg-black/80 focus:outline-none focus:ring-2 focus:ring-black/40 disabled:cursor-not-allowed disabled:bg-black/40 dark:bg-white dark:text-black dark:hover:bg-white/80 dark:focus:ring-white/40 dark:disabled:bg-white/30"
              >
                {isIterating ? "Preparing next prompt..." : "Prepare next prompt"}
              </button>
            </div>
          )}
        </div>
      </section>
    );
  };


  return (
    <>
      {preview && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 p-6"
          role="dialog"
          aria-modal="true"
          aria-label={preview.modelLabel}
          onClick={() => setPreview(null)}
        >
          <figure
            className="relative flex w-full max-w-5xl flex-col gap-3"
            onClick={(event) => event.stopPropagation()}
          >
            <img
              src={preview.url}
              alt={preview.modelLabel}
              className="h-full w-full max-h-[80vh] rounded-xl object-contain shadow-2xl"
            />
            <figcaption className="flex items-center justify-between text-sm text-white/80">
              <span>{preview.modelLabel}</span>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-full border border-white/40 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-white transition hover:border-white hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-white"
              >
                Close preview
              </button>
            </figcaption>
          </figure>
        </div>
      )}

      <main className="min-h-screen bg-[var(--background)] px-4 py-10 text-[var(--foreground)]">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-10">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-black/10 bg-white/90 px-6 py-5 shadow-sm dark:border-white/10 dark:bg-black/60">
            <div>
              <p className="text-sm font-semibold text-black dark:text-white">
                Administrator access
              </p>
              <p className="text-xs text-black/60 dark:text-white/60">
                Signed in as Holdground_Admin
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="rounded-full bg-black px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white transition hover:bg-black/80 disabled:cursor-not-allowed disabled:bg-black/50 dark:bg-white dark:text-black dark:hover:bg-white/80 dark:disabled:bg-white/40"
            >
              {isLoggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>

          <section className="space-y-6 rounded-3xl border border-black/10 bg-white/95 px-6 py-7 shadow-xl dark:border-white/10 dark:bg-black/60">
            <header className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-black/50 dark:text-white/50">
                Step 1 - Provide inputs
              </p>
              <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">
                Reference Analysis Notebook
              </h1>
              <p className="text-sm text-black/65 dark:text-white/70">
                Work top-to-bottom: add your images, describe the goal, let ChatGPT refine the prompt, then run the fal.ai editors. Each iteration appends below so you can scroll the entire process.
              </p>
            </header>

            <form className="space-y-6" onSubmit={handleAnalyze}>
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-3">
                  <label
                    htmlFor="base-image"
                    className="text-sm font-medium text-black dark:text-white"
                  >
                    Base image (to edit)
                  </label>
                  <input
                    id="base-image"
                    name="base-image"
                    type="file"
                    accept="image/*"
                    onChange={(event) =>
                      handleFileChange(event, (image) => setBaseImage(image))}
                    className="w-full rounded-lg border border-black/20 bg-white px-3 py-2 text-sm text-black file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-black file:px-3 file:py-1.5 file:font-semibold file:text-white hover:file:bg-black/80 focus:border-black focus:outline-none focus:ring-2 focus:ring-black/30 dark:border-white/30 dark:bg-black dark:text-white dark:file:bg-white dark:file:text-black dark:hover:file:bg-white/80 dark:focus:ring-white/40"
                  />
                  {baseImage && (
                    <figure className="relative overflow-hidden rounded-2xl border border-black/10 bg-black/80 p-3 text-xs text-white/80 shadow-inner dark:border-white/20 dark:bg-black/80">
                      <img
                        src={baseImage.dataUrl}
                        alt="Base image preview"
                        className="mx-auto max-h-[420px] w-full rounded-lg object-contain"
                      />
                      <figcaption className="mt-3 truncate text-center font-medium">
                        {baseImage.filename}
                      </figcaption>
                    </figure>
                  )}
                </div>

                <div className="space-y-3">
                  <label
                    htmlFor="reference-image"
                    className="text-sm font-medium text-black dark:text-white"
                  >
                    Reference image (desired style)
                  </label>
                  <input
                    id="reference-image"
                    name="reference-image"
                    type="file"
                    accept="image/*"
                    onChange={(event) =>
                      handleFileChange(event, (image) => setReferenceImage(image))}
                    className="w-full rounded-lg border border-black/20 bg-white px-3 py-2 text-sm text-black file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-black file:px-3 file:py-1.5 file:font-semibold file:text-white hover:file:bg-black/80 focus:border-black focus:outline-none focus:ring-2 focus:ring-black/30 dark:border-white/30 dark:bg-black dark:text-white dark:file:bg-white dark:file:text-black dark:hover:file:bg-white/80 dark:focus:ring-white/40"
                  />
                  {referenceImage && (
                    <figure className="relative overflow-hidden rounded-2xl border border-black/10 bg-black/80 p-3 text-xs text-white/80 shadow-inner dark:border-white/20 dark:bg-black/80">
                      <img
                        src={referenceImage.dataUrl}
                        alt="Reference image preview"
                        className="mx-auto max-h-[420px] w-full rounded-lg object-contain"
                      />
                      <figcaption className="mt-3 truncate text-center font-medium">
                        {referenceImage.filename}
                      </figcaption>
                    </figure>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                <label
                  htmlFor="userPrompt"
                  className="text-sm font-medium text-black dark:text-white"
                >
                  What should be transferred?
                </label>
                <textarea
                  id="userPrompt"
                  name="userPrompt"
                  rows={4}
                  value={userPrompt}
                  onChange={(event) => setUserPrompt(event.target.value)}
                  placeholder="Example: Perform a color transfer so the base image matches the reference palette."
                  className="w-full rounded-lg border border-black/20 bg-white px-3 py-2 text-sm text-black shadow-sm focus:border-black focus:outline-none focus:ring-2 focus:ring-black/30 dark:border-white/30 dark:bg-black dark:text-white dark:focus:ring-white/40"
                />
              </div>

              {error && (
                <p className="rounded-lg border border-red-500/50 bg-red-500/15 px-3 py-2 text-sm text-red-700 dark:border-red-400/40 dark:bg-red-500/20 dark:text-red-100">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={isAnalyzing}
                className="inline-flex items-center justify-center rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white shadow transition hover:bg-black/90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-white/80"
              >
                {isAnalyzing ? "Analyzing images..." : "Analyze images"}
              </button>
            </form>
          </section>

          {isAnalyzing && (
            <p className="rounded-3xl border border-black/10 bg-black/5 px-6 py-4 text-sm text-black/70 shadow-inner dark:border-white/10 dark:bg-white/10 dark:text-white/80">
              ChatGPT is analyzing the base and reference images and preparing guidance. This can take a few seconds...
            </p>
          )}

          {!isAnalyzing && iterations.length === 0 && (
            <p className="rounded-3xl border border-dashed border-black/15 bg-white/80 px-6 py-12 text-center text-sm text-black/60 shadow-inner dark:border-white/15 dark:bg-black/60 dark:text-white/70">
              Start above by adding images and pressing "Analyze images". Results and galleries will appear here.
            </p>
          )}

          {iterations.map((entry, index) => renderIteration(entry, index))}
        </div>
      </main>
    </>
  );
}
