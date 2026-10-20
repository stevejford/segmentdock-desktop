import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OMP_OPENROUTER_REQUEST_LIMIT_EXTENSION,
  prepareOmpRequestLimitExtension,
} from "./omp-request-limits.js";

type Model = { provider: string; api?: string; maxTokens?: number };
type Payload = Record<string, unknown>;

function request(payload: Payload, model: Model): Payload | undefined {
  let handler:
    | ((event: { payload: Payload }, context: { model: Model }) => Payload)
    | undefined;
  const register = new Function(
    OMP_OPENROUTER_REQUEST_LIMIT_EXTENSION.replace("export default", "return"),
  )() as (api: {
    on: (name: string, callback: NonNullable<typeof handler>) => void;
  }) => void;
  register({
    on(name, callback) {
      expect(name).toBe("before_provider_request");
      handler = callback;
    },
  });
  return handler?.({ payload }, { model });
}

describe("omp OpenRouter request limits", () => {
  const model = {
    provider: "openrouter",
    api: "openai-completions",
    maxTokens: 131072,
  };

  it("sends an explicit completion limit when OpenRouter would choose a default", () => {
    const payload = {
      model: "qwen/qwen3.8-max-prime",
      messages: [],
      stream: true,
    };
    expect(request(payload, model)).toEqual({
      ...payload,
      max_completion_tokens: 32768,
    });
    expect(payload).not.toHaveProperty("max_completion_tokens");
  });

  it.each([{ input: [] }, { input: "Build it" }])(
    "uses a Responses output limit for the native OpenRouter API with $input",
    (input) => {
      const payload = {
        model: "qwen/qwen3.8-max-prime",
        ...input,
        stream: true,
        reasoning: { effort: "medium" },
      };
      expect(request(payload, { ...model, api: "openrouter" })).toEqual({
        ...payload,
        max_output_tokens: 32768,
      });
      expect(payload).not.toHaveProperty("max_output_tokens");
    },
  );

  it("keeps completion limits for native OpenRouter requests using legacy chat transport", () => {
    const payload = { messages: [], reasoning: { effort: "medium" } };
    expect(request(payload, { ...model, api: "openrouter" })).toEqual({
      ...payload,
      max_completion_tokens: 32768,
    });
  });

  it.each(["max_tokens", "max_completion_tokens", "max_output_tokens"])(
    "preserves an explicit %s limit, including larger requests",
    (field) => {
      expect(request({ [field]: 65536 }, model)).toBeUndefined();
      expect(request({ [field]: 1024 }, model)).toBeUndefined();
    },
  );

  it.each(["max_tokens", "max_completion_tokens", "max_output_tokens"])(
    "preserves an explicit %s on both native OpenRouter transports",
    (field) => {
      for (const payload of [{ input: [] }, { messages: [] }]) {
        expect(
          request(
            { ...payload, [field]: 65536 },
            {
              ...model,
              api: "openrouter",
            },
          ),
        ).toBeUndefined();
      }
    },
  );

  it("uses the correct field for Responses and Anthropic requests", () => {
    expect(
      request({ input: "Build it" }, { ...model, api: "openai-responses" }),
    ).toEqual({ input: "Build it", max_output_tokens: 32768 });
    expect(
      request({ messages: [] }, { ...model, api: "anthropic-messages" }),
    ).toEqual({ messages: [], max_tokens: 32768 });
  });

  it("respects a smaller model output maximum", () => {
    expect(request({}, { ...model, maxTokens: 8192 })).toEqual({
      max_completion_tokens: 8192,
    });
  });

  it("respects the native OpenRouter Responses model output maximum", () => {
    expect(
      request({ input: [] }, { ...model, api: "openrouter", maxTokens: 8192 }),
    ).toEqual({ input: [], max_output_tokens: 8192 });
  });

  it("leaves room for output after an explicit reasoning budget", () => {
    const payload = { reasoning: { max_tokens: 40000 } };
    expect(request(payload, model)).toEqual({
      ...payload,
      max_completion_tokens: 44096,
    });
  });

  it("leaves room for native OpenRouter Responses reasoning within the model maximum", () => {
    const payload = { input: [], reasoning: { max_tokens: 40000 } };
    expect(request(payload, { ...model, api: "openrouter" })).toEqual({
      ...payload,
      max_output_tokens: 44096,
    });
    expect(
      request(payload, { ...model, api: "openrouter", maxTokens: 42000 }),
    ).toEqual({ ...payload, max_output_tokens: 42000 });
  });

  it("does not alter other providers or invalid explicit limits", () => {
    expect(request({}, { ...model, provider: "anthropic" })).toBeUndefined();
    expect(request({ max_tokens: 0 }, model)).toBeUndefined();
    expect(request({ max_tokens: null }, model)).toEqual({
      max_tokens: null,
      max_completion_tokens: 32768,
    });
  });
});

describe("omp extension launch lifecycle", () => {
  it("loads the shipped hook explicitly and removes its temporary file", () => {
    const original = ["acp", "--no-extensions"];
    const launch = prepareOmpRequestLimitExtension({
      command: "/tools/omp",
      args: original,
    });
    const extension = launch.args.at(-1)!;
    try {
      expect(launch.args.slice(0, -1)).toEqual([...original, "--extension"]);
      expect(readFileSync(extension, "utf8")).toBe(
        OMP_OPENROUTER_REQUEST_LIMIT_EXTENSION,
      );
      expect(original).toEqual(["acp", "--no-extensions"]);
    } finally {
      launch.cleanup();
    }
    expect(existsSync(extension)).toBe(false);
    launch.cleanup();
  });

  it("uses the omp dialect for wrappers and keeps other ACP launches unchanged", () => {
    const wrapper = prepareOmpRequestLimitExtension({
      command: "/tools/provider-wrapper",
      args: ["run"],
      dialectId: "omp",
    });
    try {
      expect(wrapper.args).toHaveLength(3);
      expect(wrapper.args[1]).toBe("--extension");
    } finally {
      wrapper.cleanup();
    }
    const other = prepareOmpRequestLimitExtension({
      command: "opencode",
      args: ["acp"],
    });
    expect(other.args).toEqual(["acp"]);
    other.cleanup();
  });
});
