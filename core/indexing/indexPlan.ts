import type {
  ContextIndexingType,
  ContinueConfig,
  IContextProvider,
  Tool,
} from "..";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "../tools/builtIn";

/**
 * What each index reads while it is built. Full text search copies the rows
 * the chunk index wrote, and marks a file done even when it found none.
 */
const DEPENDS_ON: Record<ContextIndexingType, ContextIndexingType[]> = {
  chunk: [],
  fullTextSearch: ["chunk"],
  codeSnippets: [],
  embeddings: [],
};

/** Build order among independent indexes: the slow embeddings come last. */
const BUILD_ORDER: ContextIndexingType[] = [
  "chunk",
  "fullTextSearch",
  "codeSnippets",
  "embeddings",
];

const NEEDS_EMBEDDINGS = new Set<ContextIndexingType>(["embeddings"]);

/**
 * Tools that read the index. They are registered only when experimental tools
 * are turned on. They ask for the local indexes alone: embeddings are built
 * only for a context provider that declares them.
 */
const TOOL_INDEXES: Record<string, ContextIndexingType[]> = {
  [BuiltInToolNames.CodebaseTool]: ["chunk", "fullTextSearch"],
  [BuiltInToolNames.ViewRepoMap]: ["codeSnippets"],
};

function isIndexType(value: unknown): value is ContextIndexingType {
  return typeof value === "string" && BUILD_ORDER.includes(value as never);
}

/** `types` and everything they depend on, each after its dependencies. */
export function orderByDependency(
  types: Iterable<ContextIndexingType>,
): ContextIndexingType[] {
  const wanted = new Set(types);
  const ordered: ContextIndexingType[] = [];
  const visit = (type: ContextIndexingType) => {
    if (ordered.includes(type)) return;
    DEPENDS_ON[type].forEach(visit);
    ordered.push(type);
  };
  BUILD_ORDER.filter((type) => wanted.has(type)).forEach(visit);
  return ordered;
}

function indexesForProvider(provider: IContextProvider): ContextIndexingType[] {
  const declared = provider?.description?.dependsOnIndexing;
  if (Array.isArray(declared)) {
    return declared.filter(isIndexType);
  }
  // The repo map works without an index, so it declares none, but it shows
  // signatures from the snippet index unless told not to
  if (
    provider?.description?.title === "repo-map" &&
    (provider as { options?: { includeSignatures?: boolean } }).options
      ?.includeSignatures !== false
  ) {
    return ["codeSnippets"];
  }
  return [];
}

function indexesForTool(tool: Tool): ContextIndexingType[] {
  if (tool?.group !== BUILT_IN_GROUP_NAME) return [];
  const name = tool.function?.name;
  return name && Object.hasOwn(TOOL_INDEXES, name) ? TOOL_INDEXES[name] : [];
}

/** The indexes the configured consumers read, whether or not allowed now. */
export function requestedIndexTypes(
  config: Partial<ContinueConfig> | undefined,
): ContextIndexingType[] {
  if (!config) return [];
  return orderByDependency([
    ...(config.contextProviders ?? []).flatMap(indexesForProvider),
    ...(config.tools ?? []).flatMap(indexesForTool),
  ]);
}

/**
 * The indexes to build for `config`, in build order. Nothing is built when
 * indexing is disabled or when nothing configured would read an index.
 * Embeddings are built only with an embed model selected.
 */
export function plannedIndexTypes(
  config: Partial<ContinueConfig> | undefined,
): ContextIndexingType[] {
  if (!config || config.disableIndexing) return [];
  const hasEmbedModel = !!config.selectedModelByRole?.embed;
  return requestedIndexTypes(config).filter(
    (type) => hasEmbedModel || !NEEDS_EMBEDDINGS.has(type),
  );
}
