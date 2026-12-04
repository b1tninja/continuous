import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GlobalContext } from "../../util/GlobalContext";
import { getGlobalContextFilePath } from "../../util/paths";
import {
  getOauthToken,
  MCPConnectionOauthProvider,
  performAuth,
  removeMCPAuth,
} from "./MCPOauth";
import { getOauthCallbackUrl } from "./mcpOauthLoopback";
import { isReservedAuthorizeParam } from "./mcpOauthSettings";

// Mock the MCP SDK auth module
vi.mock("@modelcontextprotocol/sdk/client/auth.js", () => ({
  auth: vi.fn(),
}));

// Don't hit the network to probe the (fake) test servers
vi.mock("./mcpAuthProbe", () => ({
  probeResourceMetadataUrl: vi.fn(async () => undefined),
  probeAuthRequirement: vi.fn(async () => ({ unauthorized: false })),
  parseResourceMetadataUrl: vi.fn(),
}));

// Mock the MCPManagerSingleton to avoid circular imports
vi.mock("./MCPManagerSingleton", () => ({
  MCPManagerSingleton: {
    getInstance: vi.fn(() => ({
      refreshConnection: vi.fn(),
    })),
  },
}));

describe("MCPOauth", () => {
  let globalContextFilePath: string;
  let mockIde: any;
  let mockMcpServerId: string;
  let mockMcpServerUrl: string;

  beforeEach(() => {
    // file is present in the core/test directory
    globalContextFilePath = getGlobalContextFilePath();
    if (fs.existsSync(globalContextFilePath)) {
      fs.unlinkSync(globalContextFilePath);
    }

    mockIde = {
      openUrl: vi.fn(),
      showToast: vi.fn(),
      getExternalUri: vi.fn((uri) => Promise.resolve(uri)),
    };

    mockMcpServerId = "test-server";
    mockMcpServerUrl = "https://test-server.com";

    vi.clearAllMocks();
  });

  afterEach(() => {
    if (fs.existsSync(globalContextFilePath)) {
      fs.unlinkSync(globalContextFilePath);
    }
  });

  describe("redirect path and authorization parameters", () => {
    test("the redirect URL has no path unless one is configured", () => {
      expect(getOauthCallbackUrl(8765)).toBe("http://localhost:8765");
      expect(getOauthCallbackUrl(8765, "127.0.0.1")).toBe(
        "http://127.0.0.1:8765",
      );
      expect(getOauthCallbackUrl(8765, "localhost", "/oauth/callback")).toBe(
        "http://localhost:8765/oauth/callback",
      );
    });

    test("the provider's redirect URL carries the configured path", () => {
      const withPath = new MCPConnectionOauthProvider(
        mockMcpServerUrl,
        mockIde,
        {
          callbackPort: 8765,
          callbackPath: "/oauth/callback",
        },
      );
      expect(withPath.redirectUrl).toBe("http://localhost:8765/oauth/callback");
      const without = new MCPConnectionOauthProvider(
        mockMcpServerUrl,
        mockIde,
        {
          callbackPort: 8765,
        },
      );
      expect(without.redirectUrl).toBe("http://localhost:8765");
    });

    // An external redirect makes the provider skip the local listener, so no port is bound.
    const openedWith = async (
      authorizeParams: Record<string, string> | undefined,
      start: string,
    ) => {
      mockIde.getExternalUri = vi.fn(async () => "https://redirect.example/cb");
      const provider = new MCPConnectionOauthProvider(
        mockMcpServerUrl,
        mockIde,
        {
          authorizeParams,
        },
      );
      await provider.redirectToAuthorization(new URL(start));
      return new URL(mockIde.openUrl.mock.calls[0][0]);
    };

    test("adds the configured parameters to the authorization URL once each", async () => {
      const opened = await openedWith(
        { audience: "https://api.example.com", prompt: "consent" },
        "https://accounts.example/auth?client_id=abc&state=s1&prompt=consent",
      );
      expect(opened.searchParams.getAll("audience")).toEqual([
        "https://api.example.com",
      ]);
      expect(opened.searchParams.getAll("prompt")).toEqual(["consent"]);
    });

    test("never overrides the parameters that make up the flow", async () => {
      const opened = await openedWith(
        {
          state: "evil",
          client_id: "evil",
          redirect_uri: "https://evil.example",
          code_challenge: "evil",
          audience: "https://api.example.com",
        },
        "https://accounts.example/auth?client_id=abc&state=s1&redirect_uri=http%3A%2F%2Flocalhost%3A3000&code_challenge=c1",
      );
      expect(opened.searchParams.get("state")).toBe("s1");
      expect(opened.searchParams.get("client_id")).toBe("abc");
      expect(opened.searchParams.get("redirect_uri")).toBe(
        "http://localhost:3000",
      );
      expect(opened.searchParams.get("code_challenge")).toBe("c1");
      expect(opened.searchParams.get("audience")).toBe(
        "https://api.example.com",
      );
    });

    test("leaves the authorization URL as it was when none are configured", async () => {
      const start = "https://accounts.example/auth?client_id=abc&state=s1";
      const opened = await openedWith(undefined, start);
      expect(opened.toString()).toBe(start);
    });

    test("a parameter name is reserved whatever its case or padding", () => {
      for (const key of [
        "state",
        "STATE",
        " Redirect_URI ",
        "scope",
        "resource",
      ]) {
        expect(isReservedAuthorizeParam(key), key).toBe(true);
      }
      for (const key of ["audience", "prompt", "login_hint", "organization"]) {
        expect(isReservedAuthorizeParam(key), key).toBe(false);
      }
    });
  });

  describe("getOauthToken", () => {
    test("should return undefined when no tokens are stored", async () => {
      const result = await getOauthToken("https://test-server.com", mockIde);
      expect(result).toBeUndefined();
    });

    test("should return access token when tokens are stored", async () => {
      const globalContext = new GlobalContext();
      globalContext.update("mcpOauthStorage", {
        "https://test-server.com": {
          tokens: {
            access_token: "test-access-token",
            token_type: "Bearer",
          },
        },
      });

      const result = await getOauthToken("https://test-server.com", mockIde);
      expect(result).toBe("test-access-token");
    });

    test("should handle different server URLs independently", async () => {
      const globalContext = new GlobalContext();
      globalContext.update("mcpOauthStorage", {
        "https://server1.com": {
          tokens: {
            access_token: "token1",
            token_type: "Bearer",
          },
        },
        "https://server2.com": {
          tokens: {
            access_token: "token2",
            token_type: "Bearer",
          },
        },
      });

      const result1 = await getOauthToken("https://server1.com", mockIde);
      const result2 = await getOauthToken("https://server2.com", mockIde);
      const result3 = await getOauthToken("https://server3.com", mockIde);

      expect(result1).toBe("token1");
      expect(result2).toBe("token2");
      expect(result3).toBeUndefined();
    });
  });

  describe("performAuth", () => {
    test("should call auth with correct parameters and return auth result", async () => {
      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);
      mockAuth.mockResolvedValue("AUTHORIZED");

      const result = await performAuth(
        mockMcpServerId,
        mockMcpServerUrl,
        mockIde,
      );

      expect(mockAuth).toHaveBeenCalledWith(
        expect.any(Object), // MCPConnectionOauthProvider instance
        {
          serverUrl: "https://test-server.com",
        },
      );
      expect(result).toBe("AUTHORIZED");
    });
  });

  describe("removeMCPAuth", () => {
    test("should clear oauth storage for the server", async () => {
      const globalContext = new GlobalContext();
      globalContext.update("mcpOauthStorage", {
        "https://test-server.com": {
          tokens: {
            access_token: "test-access-token",
            token_type: "Bearer",
          },
          clientInformation: {
            client_id: "test-client-id",
            redirect_uris: ["http://localhost:3000"],
          },
          codeVerifier: "test-code-verifier",
        },
        "https://other-server.com": {
          tokens: {
            access_token: "other-access-token",
            token_type: "Bearer",
          },
        },
      });

      await removeMCPAuth(mockMcpServerUrl, mockIde);

      const updatedStorage = globalContext.get("mcpOauthStorage");
      expect(updatedStorage).toEqual({
        "https://other-server.com": {
          tokens: {
            access_token: "other-access-token",
            token_type: "Bearer",
          },
        },
      });
    });

    test("should handle non-existent server gracefully", async () => {
      const globalContext = new GlobalContext();
      globalContext.update("mcpOauthStorage", {
        "https://other-server.com": {
          tokens: {
            access_token: "other-access-token",
            token_type: "Bearer",
          },
        },
      });

      await removeMCPAuth(mockMcpServerUrl, mockIde);

      const updatedStorage = globalContext.get("mcpOauthStorage");
      expect(updatedStorage).toEqual({
        "https://other-server.com": {
          tokens: {
            access_token: "other-access-token",
            token_type: "Bearer",
          },
        },
      });
    });
  });

  describe("redirect URL handling", () => {
    test("should use getExternalUri when available for VS Code", async () => {
      const vscodeIde = {
        ...mockIde,
        getExternalUri: vi.fn((uri) =>
          Promise.resolve("https://vscode.dev/redirect"),
        ),
      };

      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);
      mockAuth.mockResolvedValue("AUTHORIZED");

      await performAuth(mockMcpServerId, mockMcpServerUrl, vscodeIde);

      expect(vscodeIde.getExternalUri).toHaveBeenCalledWith(
        "http://localhost:3000",
      );
    });

    test("should fallback to localhost when getExternalUri is not available", async () => {
      const ideWithoutExternalUri = {
        openUrl: vi.fn(() => Promise.resolve()),
        showToast: vi.fn(() => Promise.resolve()),
      };

      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);
      mockAuth.mockResolvedValue("AUTHORIZED");

      await performAuth(
        mockMcpServerId,
        mockMcpServerUrl,
        ideWithoutExternalUri as any,
      );

      // Should still work without getExternalUri
      expect(mockAuth).toHaveBeenCalled();
    });

    test("should handle getExternalUri errors gracefully", async () => {
      const errorIde = {
        ...mockIde,
        getExternalUri: vi.fn(() => Promise.reject(new Error("Network error"))),
      };

      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);
      mockAuth.mockResolvedValue("AUTHORIZED");

      // Should not throw, should fallback to localhost
      await performAuth(mockMcpServerId, mockMcpServerUrl, errorIde);

      expect(mockAuth).toHaveBeenCalled();
    });
  });

  describe("concurrent authentication", () => {
    test("should handle multiple concurrent auth flows", async () => {
      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);
      mockAuth.mockResolvedValue("AUTHORIZED");

      // Start two auth flows concurrently
      const [result1, result2] = await Promise.all([
        performAuth("server-1-id", "https://server1.com", mockIde),
        performAuth("server-2-id", "https://server2.com", mockIde),
      ]);

      expect(result1).toBe("AUTHORIZED");
      expect(result2).toBe("AUTHORIZED");
      expect(mockAuth).toHaveBeenCalledTimes(2);
    });
  });

  describe("error handling", () => {
    test("should clean up context on auth failure", async () => {
      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);

      // First successful call to set up the context
      mockAuth.mockResolvedValueOnce("AUTHORIZED");
      await performAuth(mockMcpServerId, mockMcpServerUrl, mockIde);

      // Reset mock for the failure test
      mockAuth.mockRejectedValueOnce(new Error("Auth failed"));

      // Second call that should fail and clean up
      await expect(
        performAuth(mockMcpServerId, mockMcpServerUrl, mockIde),
      ).rejects.toThrow("Auth failed");

      // Verify auth was called twice
      expect(mockAuth).toHaveBeenCalledTimes(2);

      // The context cleanup happens internally in performAuth's catch block
      // We can verify it indirectly by checking that a subsequent auth call works
      mockAuth.mockResolvedValueOnce("AUTHORIZED");
      const result = await performAuth(
        mockMcpServerId,
        mockMcpServerUrl,
        mockIde,
      );
      expect(result).toBe("AUTHORIZED");
    });

    test("should handle missing server URL", async () => {
      const { auth } = await import("@modelcontextprotocol/sdk/client/auth.js");
      const mockAuth = vi.mocked(auth);
      mockAuth.mockResolvedValue("AUTHORIZED");

      await performAuth("invalid-id", "", mockIde);

      // Should still attempt auth with empty URL
      expect(mockAuth).toHaveBeenCalled();
    });
  });
});
