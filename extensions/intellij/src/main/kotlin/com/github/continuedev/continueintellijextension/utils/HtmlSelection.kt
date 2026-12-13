package com.github.continuedev.continueintellijextension.utils

import java.awt.datatransfer.ClipboardOwner
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.awt.datatransfer.Transferable
import java.awt.datatransfer.UnsupportedFlavorException

/**
 * A clipboard entry with formatted text and its plain text, for the chat's
 * formatted copy (`copyText` with `html`). Word, Outlook, Docs and Slack read
 * the HTML flavors; an editor or a terminal reads the string flavor. The
 * webview builds the HTML from an allow-list with inline styles only.
 */
class HtmlSelection(private val text: String, private val html: String) : Transferable, ClipboardOwner {
    override fun getTransferDataFlavors(): Array<DataFlavor> = FLAVORS.copyOf()

    override fun isDataFlavorSupported(flavor: DataFlavor): Boolean = FLAVORS.any { it.equals(flavor) }

    override fun getTransferData(flavor: DataFlavor): Any {
        if (flavor.equals(DataFlavor.stringFlavor)) return text
        if (FLAVORS.any { it.equals(flavor) }) return html
        throw UnsupportedFlavorException(flavor)
    }

    override fun lostOwnership(clipboard: java.awt.datatransfer.Clipboard?, contents: Transferable?) = Unit

    companion object {
        private val FLAVORS = arrayOf(
            DataFlavor.allHtmlFlavor,
            DataFlavor.fragmentHtmlFlavor,
            DataFlavor.selectionHtmlFlavor,
            DataFlavor.stringFlavor,
        )

        /** Formatted when `html` is set and not blank, else plain text. */
        fun of(text: String, html: String?): Transferable =
            if (html.isNullOrBlank()) StringSelection(text) else HtmlSelection(text, html)
    }
}
