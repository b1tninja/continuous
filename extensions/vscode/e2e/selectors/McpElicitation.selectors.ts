import { By, WebView } from "vscode-extension-tester";

import { SelectorUtils } from "./SelectorUtils";

/** The MCP server's form in the chat and the banner other pages show. */
export class McpElicitationSelectors {
  public static getForm(view: WebView) {
    return SelectorUtils.getElementByDataTestId(view, "mcp-elicitation-form");
  }

  /** Every form on the page: none when nothing is asked */
  public static getForms(view: WebView) {
    return view.findWebElements(By.css("[data-testid='mcp-elicitation-form']"));
  }

  public static getPanel(view: WebView) {
    return SelectorUtils.getElementByDataTestId(view, "mcp-elicitation");
  }

  public static getMessage(view: WebView) {
    return SelectorUtils.getElementByDataTestId(
      view,
      "mcp-elicitation-message",
    );
  }

  public static getField(view: WebView, name: string) {
    return SelectorUtils.getElementByDataTestId(
      view,
      `mcp-elicitation-field-${name}`,
    );
  }

  /** The control of a field: an input or a select */
  public static getControl(view: WebView, name: string) {
    return view.findWebElement(
      By.css(`[data-testid='mcp-elicitation-form'] [data-field='${name}']`),
    );
  }

  /** One `<option>` of a select field, by the text the person reads */
  public static getOption(view: WebView, name: string, label: string) {
    return view.findWebElement(
      By.xpath(
        `//*[@data-testid='mcp-elicitation-form']//select[@data-field='${name}']/option[normalize-space(.)="${label}"]`,
      ),
    );
  }

  public static getSubmit(view: WebView) {
    return SelectorUtils.getElementByDataTestId(view, "mcp-elicitation-submit");
  }

  public static getDecline(view: WebView) {
    return SelectorUtils.getElementByDataTestId(
      view,
      "mcp-elicitation-decline",
    );
  }

  public static getWaitingBanner(view: WebView) {
    return SelectorUtils.getElementByDataTestId(
      view,
      "mcp-elicitation-waiting-banner",
    );
  }

  public static getWaitingBanners(view: WebView) {
    return view.findWebElements(
      By.css("[data-testid='mcp-elicitation-waiting-banner']"),
    );
  }

  public static getOpenChatButton(view: WebView) {
    return SelectorUtils.getElementByDataTestId(
      view,
      "mcp-elicitation-open-chat",
    );
  }

  public static getAcceptToolCallButtons(view: WebView) {
    return view.findWebElements(
      By.css("[data-testid^='accept-tool-call-button-']"),
    );
  }

  public static getModeOption(view: WebView, mode: string) {
    return SelectorUtils.getElementByDataTestId(view, `mode-option-${mode}`);
  }
}
