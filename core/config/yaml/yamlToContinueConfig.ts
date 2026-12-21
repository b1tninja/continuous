import {
  MCPServer,
  mergeConfigYamlRequestOptions,
  RequestOptions,
  Rule,
} from "@continuedev/config-yaml";
import {
  InternalMcpOptions,
  InternalSseMcpOptions,
  InternalStdioMcpOptions,
  InternalStreamableHttpMcpOptions,
  RuleWithSource,
} from "../..";

export function convertYamlRuleToContinueRule(rule: Rule): RuleWithSource {
  if (typeof rule === "string") {
    return {
      rule: rule,
      source: "rules-block",
    };
  } else {
    return {
      source: "rules-block",
      rule: rule.rule,
      globs: rule.globs,
      regex: rule.regex,
      name: rule.name,
      description: rule.description,
      sourceFile: rule.sourceFile,
      alwaysApply: rule.alwaysApply,
      invokable: rule.invokable ?? false,
    };
  }
}

export function convertYamlMcpConfigToInternalMcpOptions(
  config: MCPServer,
  globalRequestOptions?: RequestOptions,
): InternalMcpOptions {
  const { connectionTimeout, toolTimeout, faviconUrl, name, sourceFile } =
    config;
  const shared = {
    id: name,
    name,
    faviconUrl: faviconUrl,
    timeout: connectionTimeout,
    toolTimeout,
    sourceFile,
  };
  // Stdio
  if ("command" in config) {
    const { args, command, cwd, env, type, envFile, envPassthrough } = config;
    const { envDefaults } = config;
    const useSystemCa =
      config.requestOptions?.useSystemCa ?? globalRequestOptions?.useSystemCa;
    const caBundlePath = config.requestOptions?.caBundlePath;
    const stdioOptions: InternalStdioMcpOptions = {
      ...shared,
      type,
      command,
      args,
      cwd,
      env,
      ...(envFile ? { envFile } : {}),
      ...(envPassthrough?.length ? { envPassthrough } : {}),
      ...(envDefaults === false ? { envDefaults } : {}),
      // Only these two apply to a local server. A CA bundle is the server's
      // own: the global one is for the editor's connections.
      requestOptions:
        useSystemCa === undefined && caBundlePath === undefined
          ? undefined
          : {
              ...(useSystemCa === undefined ? {} : { useSystemCa }),
              ...(caBundlePath === undefined ? {} : { caBundlePath }),
            },
    };
    return stdioOptions;
  }
  // HTTP/SSE
  const { type, url, apiKey, requestOptions, oauth } = config;
  const httpSseConfig:
    InternalStreamableHttpMcpOptions | InternalSseMcpOptions = {
    ...shared,
    type,
    url,
    apiKey,
    oauth,
    requestOptions: mergeConfigYamlRequestOptions(
      requestOptions,
      globalRequestOptions,
    ),
  };
  return httpSseConfig;
}
