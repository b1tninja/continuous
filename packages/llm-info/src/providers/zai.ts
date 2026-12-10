import { ModelProvider } from "../types.js";

export const zAI: ModelProvider = {
  models: [
    {
      model: "glm-5",
      displayName: "GLM-5",
      contextLength: 128000,
      recommendedFor: ["chat"],
      // Anchored: GLM-5 and its variants under Z.ai's or OpenRouter's id,
      // not GLM 5.3 or any name that only contains "glm-5"
      regex: /^(?:z-?ai\/)?glm-5(?![.\d])/i,
    },
    {
      model: "glm-4.7",
      displayName: "GLM-4.7",
      contextLength: 128000,
      recommendedFor: ["chat"],
      regex: /glm-4\.7/,
    },
    {
      model: "glm-4-plus",
      displayName: "GLM-4 Plus",
      contextLength: 128000,
      recommendedFor: ["chat"],
      regex: /glm-4-plus/,
    },
    {
      model: "glm-4.5",
      displayName: "GLM-4.5",
      contextLength: 128000,
      recommendedFor: ["chat"],
      regex: /glm-4\.5/,
    },
  ],
  id: "zAI",
  displayName: "Z.ai",
};
