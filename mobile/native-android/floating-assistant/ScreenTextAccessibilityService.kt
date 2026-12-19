package com.syncai.coordinator.floating

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class ScreenTextAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: ScreenTextAccessibilityService? = null

        fun isConnected(): Boolean = instance != null

        fun captureActiveScreenText(ignorePackage: String? = null): String {
            val service = instance ?: return ""
            return service.extractVisibleText(ignorePackage)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Privacy-First: Do NOT scrape or read screen text continuously in the background.
        // Visible text is captured ONLY on explicit user bubble tap.
    }

    override fun onInterrupt() {
        // Required override; no-op.
    }

    override fun onDestroy() {
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    private fun extractVisibleText(ignorePackage: String?): String {
        val collected = LinkedHashSet<String>()

        // Prefer active non-SyncAI window from interactive windows if available
        try {
            val windowList = windows
            if (!windowList.isNullOrEmpty()) {
                for (win in windowList) {
                    val root = win.root ?: continue
                    val pkg = root.packageName?.toString()
                    if (ignorePackage != null && pkg == ignorePackage) {
                        continue
                    }
                    collectNodeText(root, collected)
                }
            }
        } catch (_: Exception) {
            // Fall back to rootInActiveWindow below
        }

        if (collected.isEmpty()) {
            val root = rootInActiveWindow
            if (root != null && (ignorePackage == null || root.packageName?.toString() != ignorePackage)) {
                collectNodeText(root, collected)
            }
        }

        return collected.joinToString("\n").take(4000)
    }

    private fun collectNodeText(node: AccessibilityNodeInfo?, out: LinkedHashSet<String>) {
        if (node == null) return
        if (node.isVisibleToUser) {
            val txt = node.text?.toString()?.trim()
            if (!txt.isNullOrEmpty() && txt.length >= 2) {
                out.add(txt)
            }
            val desc = node.contentDescription?.toString()?.trim()
            if (!desc.isNullOrEmpty() && desc.length >= 3 && !desc.equals(txt, ignoreCase = true)) {
                out.add(desc)
            }
        }
        for (i in 0 until node.childCount) {
            collectNodeText(node.getChild(i), out)
        }
    }
}
