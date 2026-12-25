package com.github.continuedev.continueintellijextension.attention

/** One `attention/notify` message (core/util/attention.ts). */
data class AttentionEvent(
    val kind: String?,
    val state: String?,
    val sessionId: String?,
    val id: String? = null,
    val action: String? = null,
)

/**
 * The rules of `ui.notifyWhenWaiting`, the same as the VS Code extension's
 * (extensions/vscode/src/util/hostNotifications.ts). No clock and no IDE: the
 * caller says what time it is and whether the person is away, which means the
 * tool window is hidden or the project window is not focused.
 *
 * A waiting item notifies once, after 30 s of being away; coming back starts
 * the 30 s again. An ended turn or loop notifies at once, or never.
 */
class AttentionRules {
    private class Item(val event: AttentionEvent, var awaySince: Long?, var notified: Boolean = false)

    private val items = LinkedHashMap<String, Item>()
    private val lastDone = HashMap<String, Long>()

    val hasPending: Boolean
        @Synchronized get() = items.values.any { !it.notified }

    /** The event to show now, if this one is shown at once. */
    @Synchronized
    fun notify(event: AttentionEvent, now: Long, away: Boolean): AttentionEvent? {
        val key = "${event.sessionId}:${event.kind}:${event.id ?: ""}"
        when (event.state) {
            "over" -> items.remove(key)
            "waiting" -> items.getOrPut(key) { Item(event, if (away) now else null) }
            "done" -> {
                val last = lastDone[key]
                if (away && (last == null || now - last >= REPEAT_WINDOW_MS)) {
                    lastDone[key] = now
                    return event
                }
            }
        }
        return null
    }

    /** The waiting items that have now waited long enough. */
    @Synchronized
    fun tick(now: Long, away: Boolean): List<AttentionEvent> {
        val due = mutableListOf<AttentionEvent>()
        for (item in items.values) {
            if (item.notified) continue
            if (!away) {
                item.awaySince = null
                continue
            }
            val since = item.awaySince ?: now.also { item.awaySince = it }
            if (now - since >= WAIT_MS) {
                item.notified = true
                due.add(item.event)
            }
        }
        return due
    }

    companion object {
        const val WAIT_MS = 30_000L
        const val REPEAT_WINDOW_MS = 10_000L

        /** Fixed strings only: nothing from the event reaches the text. */
        fun text(event: AttentionEvent): String? = when (event.kind) {
            "approval" -> "Continuous is waiting for your approval of " + when (event.action) {
                "command" -> "a terminal command."
                "edit" -> "a file edit."
                else -> "an action."
            }
            "question" -> "Continuous is waiting for your answer to a question."
            "loop-waiting" -> "The Continuous loop is waiting for you."
            "turn-ended" -> "Continuous has finished its turn."
            "loop-stopped" -> "The Continuous loop has stopped."
            else -> null
        }
    }
}
