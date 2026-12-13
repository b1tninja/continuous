package com.github.continuedev.continueintellijextension.protocol

data class CopyTextParams(
    val text: String,
    // Formatted text written beside `text` (an older webview sends none)
    val html: String? = null
)

data class ApplyToFileParams(
    val text: String,
    val streamId: String,
    val filepath: String?,
    val toolCallId: String?,
    val isSearchAndReplace: Boolean? = null
)

data class InsertAtCursorParams(
    val text: String
)
