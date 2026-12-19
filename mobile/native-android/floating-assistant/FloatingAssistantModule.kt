package com.syncai.coordinator.floating

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference

class FloatingAssistantModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private var moduleRef: WeakReference<ReactApplicationContext>? = null

        const val PREFS_NAME = "sync_ai_floating_prefs"
        const val KEY_BACKEND_URL = "backend_url"
        const val KEY_USER_ID = "user_id"
        const val KEY_TIMEZONE = "timezone"

        fun emitScreenText(text: String) {
            val ctx = moduleRef?.get() ?: return
            if (!ctx.hasActiveReactInstance()) return
            val params = Arguments.createMap().apply {
                putString("text", text)
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("onScreenTextCaptured", params)
        }
    }

    init {
        moduleRef = WeakReference(reactContext)
    }

    override fun getName(): String = "FloatingAssistantModule"

    private fun isAccessibilityEnabled(): Boolean {
        if (ScreenTextAccessibilityService.isConnected()) return true
        val ctx = reactApplicationContext
        val expectedComponent =
            "${ctx.packageName}/${ScreenTextAccessibilityService::class.java.name}"
        val enabledServices = Settings.Secure.getString(
            ctx.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ) ?: return false
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(enabledServices)
        while (splitter.hasNext()) {
            val component = splitter.next()
            if (component.equals(expectedComponent, ignoreCase = true) ||
                component.endsWith("ScreenTextAccessibilityService", ignoreCase = true)
            ) {
                return true
            }
        }
        return false
    }

    @ReactMethod
    fun checkPermissions(promise: Promise) {
        val canDrawOverlays = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(reactApplicationContext)
        } else {
            true
        }
        val map = Arguments.createMap().apply {
            putBoolean("overlay", canDrawOverlays)
            putBoolean("accessibility", isAccessibilityEnabled())
            putBoolean("running", FloatingBubbleService.isRunning)
        }
        promise.resolve(map)
    }

    @ReactMethod
    fun requestOverlayPermission() {
        val ctx = reactApplicationContext
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${ctx.packageName}")
            )
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
    }

    @ReactMethod
    fun requestAccessibilityPermission() {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactApplicationContext.startActivity(intent)
    }

    @ReactMethod
    fun startBubble(backendUrl: String, userId: String, timezone: String, promise: Promise) {
        val ctx = reactApplicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
            promise.reject("OVERLAY_PERMISSION", "Display over other apps permission is required.")
            return
        }
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putString(KEY_BACKEND_URL, backendUrl.trimEnd('/'))
            .putString(KEY_USER_ID, userId)
            .putString(KEY_TIMEZONE, timezone)
            .apply()

        val serviceIntent = Intent(ctx, FloatingBubbleService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(serviceIntent)
        } else {
            ctx.startService(serviceIntent)
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun stopBubble(promise: Promise) {
        val ctx = reactApplicationContext
        ctx.stopService(Intent(ctx, FloatingBubbleService::class.java))
        promise.resolve(true)
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter
    }
}
