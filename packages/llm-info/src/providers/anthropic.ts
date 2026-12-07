import { ModelProvider } from "../types.js";

export const Anthropic: ModelProvider = {
  id: "anthropic",
  displayName: "Anthropic",
  models: [
    // Claude 5 family: limits match the GUI model catalog
    // (gui/src/pages/AddNewModel/configs/models.ts).
    {
      model: "claude-fable-5-1",
      displayName: "Claude Fable 5.1",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Anthropic's most capable model.",
      regex: /claude-(?:5[.-]1-fable|fable-5[.-]1).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-opus-5-5",
      displayName: "Claude Opus 5.5",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description:
        "Anthropic's Opus model for complex reasoning and agentic tasks.",
      regex: /claude-(?:5[.-]5-opus|opus-5[.-]5).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-sonnet-5-5",
      displayName: "Claude Sonnet 5.5",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Anthropic's best combination of speed and intelligence.",
      regex: /claude-(?:5[.-]5-sonnet|sonnet-5[.-]5).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-haiku-5-5",
      displayName: "Claude Haiku 5.5",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Anthropic's fastest model.",
      regex: /claude-(?:5[.-]5-haiku|haiku-5[.-]5).*/i,
      recommendedFor: ["chat"],
    },
    // Window and output limits for the rest of the 1M line are from
    // https://platform.claude.com/docs/en/models/overview (read 2026-12-06):
    // 1M tokens in, 128K out, for each of these. The Bedrock cards agree.
    {
      model: "claude-fable-5-2",
      displayName: "Claude Fable 5.2",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description:
        "Anthropic's model for demanding reasoning and long-horizon agentic work.",
      regex: /claude-(?:5[.-]2-fable|fable-5[.-]2).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-fable-5",
      displayName: "Claude Fable 5",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Previous generation Fable.",
      // Not -5.1 or -5.2, which have their own entries
      regex: /claude-fable-5(?![.-]\d).*/i,
    },
    {
      model: "claude-mythos-5-2",
      displayName: "Claude Mythos 5.x",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description:
        "Limited availability: organizations verified through Anthropic's Cyber Verification Program.",
      regex: /claude-(?:5[.-]\d-mythos|mythos-5).*/i,
    },
    {
      model: "claude-opus-5",
      displayName: "Claude Opus 5",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Previous generation Opus.",
      regex: /claude-opus-5(?![.-]\d).*/i,
    },
    {
      model: "claude-sonnet-5",
      displayName: "Claude Sonnet 5",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Previous generation Sonnet.",
      regex: /claude-sonnet-5(?![.-]\d).*/i,
    },
    {
      model: "claude-opus-4-8",
      displayName: "Claude Opus 4.8",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Previous generation Opus.",
      regex: /claude-(?:4[.-]8-opus|opus-4[.-]8).*/i,
    },
    {
      model: "claude-opus-4-7",
      displayName: "Claude Opus 4.7",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description: "Previous generation Opus.",
      regex: /claude-(?:4[.-]7-opus|opus-4[.-]7).*/i,
    },
    {
      model: "claude-sonnet-4-6",
      displayName: "Claude Sonnet 4.6",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description:
        "Anthropic's latest and most capable Sonnet model with exceptional coding, reasoning, and multilingual performance.",
      regex: /claude-(?:4[.-]6-sonnet|sonnet-4[.-]6).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-opus-4-6",
      displayName: "Claude Opus 4.6",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      description:
        "Anthropic's most intelligent model with the highest level of capability for complex reasoning and agentic tasks.",
      regex: /claude-(?:4[.-]6-opus|opus-4[.-]6).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-sonnet-4-5-20250929",
      // Stays "deprecated" past 2026-11-30: the notice reads "retired" from the
      // date in core/util/modelRetirements.generated.json (rowStateOn).
      lifecycle: "deprecated",
      displayName: "Claude Sonnet 4.5",
      contextLength: 200000,
      maxCompletionTokens: 64000,
      description:
        "Previous generation Sonnet model with strong performance in reasoning and multilingual tasks.",
      regex: /claude-(?:4[.-]5-sonnet|sonnet-4[.-]5).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-haiku-4-5-20251001",
      displayName: "Claude Haiku 4.5",
      contextLength: 200000,
      maxCompletionTokens: 64000,
      description:
        "Anthropic's fastest model with near-frontier intelligence, ideal for quick and accurate responses.",
      regex: /claude-(?:4[.-]5-haiku|haiku-4[.-]5).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-opus-4-1-20250805",
      lifecycle: "retired",
      displayName: "Claude 4.1 Opus",
      contextLength: 200000,
      maxCompletionTokens: 32000,
      description:
        "Previous generation Opus model with advanced agentic capabilities and coding performance.",
      regex: /claude-opus-4[.-]1.*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-sonnet-4-20250514",
      lifecycle: "retired",
      displayName: "Claude 4 Sonnet",
      contextLength: 200000,
      maxCompletionTokens: 8192,
      description:
        "Previous generation model with strong coding and reasoning capabilities.",
      // Sometimes written as claude-4-sonnet, other times as claude-sonnet-4
      regex: /claude-(?:4-sonnet|sonnet-4).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-opus-4-5",
      displayName: "Claude Opus 4.5",
      contextLength: 200000,
      maxCompletionTokens: 64000,
      description:
        "Previous generation Opus with high intelligence and capability.",
      regex: /claude-(?:4-5-opus|opus-4-5).*/i,
      recommendedFor: ["chat"],
    },
    // order matters for regex conflicts
    {
      model: "claude-opus-4.1",
      lifecycle: "retired",
      displayName: "Claude Opus 4.1",
      contextLength: 200000,
      maxCompletionTokens: 32000,
      description: "Previous iteration on Opus",
      regex: /claude-(?:4[.-]1-opus|opus-4[.-]1).*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-opus-4",
      lifecycle: "retired",
      displayName: "Claude 4 Opus",
      contextLength: 200000,
      maxCompletionTokens: 8192,
      description:
        "Previous generation model with high intelligence, now superseded by Claude 4.1 Opus.",
      regex: /claude-(?:4-opus|opus-4).*/i,
      recommendedFor: ["chat"],
    },

    {
      model: "claude-3-7-sonnet-latest",
      lifecycle: "retired",
      displayName: "Claude 3.7 Sonnet",
      contextLength: 200000,
      maxCompletionTokens: 128000,
      description:
        "First hybrid reasoning model with extended thinking capabilities, excellent for coding and front-end development.",
      regex: /claude-3[.-]7-sonnet.*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-3-5-sonnet-latest",
      lifecycle: "retired",
      displayName: "Claude 3.5 Sonnet",
      contextLength: 200000,
      maxCompletionTokens: 8192,
      description:
        "Previous flagship model with strong performance across diverse tasks, now superseded by Claude 4.5.",
      regex: /claude-3[.-]5-sonnet.*/i,
      recommendedFor: ["chat"],
    },
    {
      model: "claude-3-opus-20240229",
      lifecycle: "retired",
      displayName: "Claude 3 Opus",
      contextLength: 200000,
      maxCompletionTokens: 4096,
      description:
        "Powerful model for highly complex tasks with top-level performance, intelligence, fluency, and understanding.",
      regex: /claude-3-opus/i,
    },
    {
      model: "claude-3-sonnet-20240229",
      displayName: "Claude 3 Sonnet",
      contextLength: 200000,
      maxCompletionTokens: 4096,
      description:
        "Balance of intelligence and speed with strong utility, balanced for scaled deployments.",
      regex: /claude-3-sonnet/i,
    },
    {
      model: "claude-3-haiku-20240307",
      lifecycle: "retired",
      displayName: "Claude 3 Haiku",
      contextLength: 200000,
      maxCompletionTokens: 4096,
      description:
        "Fastest and most compact model for near-instant responsiveness with quick and accurate targeted performance.",
      regex: /claude-3-haiku/i,
    },
    {
      model: "claude-2.1",
      displayName: "Claude 2.1",
      contextLength: 200000,
      maxCompletionTokens: 4096,
      description:
        "Updated version of Claude 2 with improved accuracy and consistency.",
      regex: /claude-2\.1/i,
    },
    {
      model: "claude-2.0",
      displayName: "Claude 2",
      contextLength: 100000,
      maxCompletionTokens: 4096,
      description:
        "Predecessor to Claude 3, offering strong all-round performance.",
      regex: /claude-2\.0/i,
    },
    {
      model: "claude-instant-1.2",
      displayName: "Claude Instant 1.2",
      contextLength: 100000,
      maxCompletionTokens: 4096,
      description:
        "Anthropic's cheapest small and fast model, a predecessor of Claude Haiku.",
      regex: /claude-instant-1\.2/i,
    },
  ],
};
