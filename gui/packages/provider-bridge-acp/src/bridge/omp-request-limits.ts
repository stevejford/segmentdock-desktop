import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

export const OMP_OPENROUTER_REQUEST_LIMIT_EXTENSION = `
export default function segmentDockRequestLimits(omp) {
  omp.on("before_provider_request", (event, context) => {
    const model = context.model;
    if (model?.provider !== "openrouter") return;
    const payload = event.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
    const fields = ["max_tokens", "max_completion_tokens", "max_output_tokens"];
    if (fields.some(field => payload[field] !== undefined && payload[field] !== null)) return;

    const reasoningBudget = payload.reasoning?.max_tokens ?? payload.thinking?.budget_tokens;
    const minimum = Number.isFinite(reasoningBudget) && reasoningBudget > 0
      ? Math.max(32768, Math.ceil(reasoningBudget) + 4096)
      : 32768;
    const modelLimit = Number.isFinite(model.maxTokens) && model.maxTokens >= 1
      ? Math.floor(model.maxTokens)
      : minimum;
    const isResponses = (typeof model.api === "string" && model.api.includes("responses"))
      || (model.api === "openrouter" && "input" in payload);
    const field = isResponses
      ? "max_output_tokens"
      : model.api === "anthropic-messages" ? "max_tokens" : "max_completion_tokens";
    return { ...payload, [field]: Math.min(minimum, modelLimit) };
  });
}
`;

export function prepareOmpRequestLimitExtension(options: {
  command: string;
  args: readonly string[];
  dialectId?: string;
}): { args: string[]; cleanup(): void } {
  if (
    options.dialectId !== "omp" &&
    !/^omp(?:\.exe)?$/i.test(basename(options.command))
  ) {
    return { args: [...options.args], cleanup() {} };
  }
  const directory = mkdtempSync(join(tmpdir(), "segmentdock-omp-"));
  const extension = join(directory, "request-limits.mjs");
  try {
    writeFileSync(extension, OMP_OPENROUTER_REQUEST_LIMIT_EXTENSION, {
      mode: 0o600,
    });
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
  return {
    args: [...options.args, "--extension", extension],
    cleanup() {
      try {
        rmSync(directory, { recursive: true, force: true });
      } catch {}
    },
  };
}
