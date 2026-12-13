package com.github.continuedev.continueintellijextension.unit

import com.github.continuedev.continueintellijextension.utils.HtmlSelection
import junit.framework.TestCase
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.awt.datatransfer.UnsupportedFlavorException

class HtmlSelectionTest : TestCase() {
    fun `test html and text flavors`() {
        val selection = HtmlSelection.of("# Title", "<h1 style=\"x\">Title</h1>")
        assertTrue(selection.isDataFlavorSupported(DataFlavor.allHtmlFlavor))
        assertTrue(selection.isDataFlavorSupported(DataFlavor.fragmentHtmlFlavor))
        assertTrue(selection.isDataFlavorSupported(DataFlavor.stringFlavor))
        assertEquals("<h1 style=\"x\">Title</h1>", selection.getTransferData(DataFlavor.allHtmlFlavor))
        assertEquals("# Title", selection.getTransferData(DataFlavor.stringFlavor))
    }

    fun `test plain text when html is missing or blank`() {
        assertTrue(HtmlSelection.of("a", null) is StringSelection)
        assertTrue(HtmlSelection.of("a", "  ") is StringSelection)
    }

    fun `test unsupported flavor`() {
        val selection = HtmlSelection.of("a", "<p>a</p>")
        assertFalse(selection.isDataFlavorSupported(DataFlavor.imageFlavor))
        try {
            selection.getTransferData(DataFlavor.imageFlavor)
            fail("expected UnsupportedFlavorException")
        } catch (expected: UnsupportedFlavorException) {
            assertNotNull(expected)
        }
    }
}
