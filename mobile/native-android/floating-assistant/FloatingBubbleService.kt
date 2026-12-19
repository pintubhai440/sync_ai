package com.syncai.coordinator.floating

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

class FloatingBubbleService : Service() {

    companion object {
        @Volatile
        var isRunning: Boolean = false
        private const val CHANNEL_ID = "sync_ai_floating_bubble"
        private const val NOTIFICATION_ID = 4108
        private const val DEFAULT_BACKEND = "https://syncai-production-1b132e52.up.railway.app"
    }

    private lateinit var windowManager: WindowManager
    private var bubbleView: View? = null
    private var cardView: View? = null
    private lateinit var bubbleParams: WindowManager.LayoutParams
    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        startAsForeground()
        showFloatingBubble()
    }

    override fun onDestroy() {
        isRunning = false
        removeCard()
        bubbleView?.let {
            try {
                windowManager.removeView(it)
            } catch (_: Exception) {
            }
        }
        bubbleView = null
        super.onDestroy()
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun startAsForeground() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Sync AI Floating Assistant",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Tap the floating Sync AI bubble on screen to extract schedules."
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val notification = builder
            .setContentTitle("Sync AI Assistant Active")
            .setContentText("Tap the floating bubble over any message to coordinate.")
            .setSmallIcon(android.R.drawable.ic_menu_today)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

    private fun showFloatingBubble() {
        if (bubbleView != null) return

        val size = dp(50)
        val badge = TextView(this).apply {
            text = "S"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            elevation = dp(6).toFloat()
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#4F46E5"))
                setStroke(dp(2), Color.WHITE)
            }
        }

        bubbleParams = WindowManager.LayoutParams(
            size,
            size,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = resources.displayMetrics.widthPixels - size - dp(12)
            y = resources.displayMetrics.heightPixels / 3
        }

        var initialX = 0
        var initialY = 0
        var touchStartX = 0f
        var touchStartY = 0f

        badge.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = bubbleParams.x
                    initialY = bubbleParams.y
                    touchStartX = event.rawX
                    touchStartY = event.rawY
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    bubbleParams.x = initialX + (event.rawX - touchStartX).toInt()
                    bubbleParams.y = initialY + (event.rawY - touchStartY).toInt()
                    try {
                        windowManager.updateViewLayout(badge, bubbleParams)
                    } catch (_: Exception) {
                    }
                    true
                }

                MotionEvent.ACTION_UP -> {
                    val movedX = abs(event.rawX - touchStartX)
                    val movedY = abs(event.rawY - touchStartY)
                    if (movedX < dp(10) && movedY < dp(10)) {
                        onBubbleTapped()
                    } else {
                        val screenW = resources.displayMetrics.widthPixels
                        bubbleParams.x =
                            if (bubbleParams.x + size / 2 < screenW / 2) dp(10)
                            else screenW - size - dp(10)
                        try {
                            windowManager.updateViewLayout(badge, bubbleParams)
                        } catch (_: Exception) {
                        }
                    }
                    true
                }

                else -> false
            }
        }

        bubbleView = badge
        windowManager.addView(badge, bubbleParams)
    }

    private fun removeCard() {
        cardView?.let {
            try {
                windowManager.removeView(it)
            } catch (_: Exception) {
            }
        }
        cardView = null
    }

    private fun onBubbleTapped() {
        if (cardView != null) {
            removeCard()
            return
        }

        // Capture visible text ONLY on explicit user bubble tap
        val captured = ScreenTextAccessibilityService.captureActiveScreenText(packageName).trim()
        if (captured.isNotEmpty()) {
            FloatingAssistantModule.emitScreenText(captured)
        }

        if (captured.isEmpty()) {
            showInfoCard(
                title = "No screen text detected",
                body = if (ScreenTextAccessibilityService.isConnected()) {
                    "Open a message containing a date or time (e.g. WhatsApp) and tap the Sync AI bubble again."
                } else {
                    "Enable 'Sync AI Screen Reader' in Android Accessibility Settings to analyze messages on tap."
                }
            )
            return
        }

        showLoadingCard(captured)
        analyzeCapturedText(captured)
    }

    private fun makeCardContainer(): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(16), dp(18), dp(16))
            elevation = dp(10).toFloat()
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(8).toFloat()
                setColor(Color.WHITE)
                setStroke(dp(1), Color.parseColor("#E5E7EB"))
            }
        }

    private fun attachCard(container: LinearLayout) {
        removeCard()
        val width = (resources.displayMetrics.widthPixels * 0.90).toInt()
        val params = WindowManager.LayoutParams(
            width,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM
            y = dp(72)
        }
        cardView = container
        windowManager.addView(container, params)
    }

    private fun showLoadingCard(preview: String) {
        val card = makeCardContainer()

        val header = TextView(this).apply {
            text = "Sync AI · Analyzing Screen"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
        }
        card.addView(header)

        val snippet = TextView(this).apply {
            text = preview.take(120)
            setTextColor(Color.parseColor("#575E70"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(0, dp(6), 0, dp(12))
        }
        card.addView(snippet)

        val spinnerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
        }
        val statusTxt = TextView(this).apply {
            text = "Checking calendar conflicts..."
            setTextColor(Color.parseColor("#4F46E5"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(10), 0, 0, 0)
        }
        spinnerRow.addView(spinner, LinearLayout.LayoutParams(dp(22), dp(22)))
        spinnerRow.addView(statusTxt)
        card.addView(spinnerRow)

        attachCard(card)
    }

    private fun showInfoCard(title: String, body: String) {
        val card = makeCardContainer()
        card.addView(TextView(this).apply {
            text = title
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
        })
        card.addView(TextView(this).apply {
            text = body
            setTextColor(Color.parseColor("#575E70"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(0, dp(6), 0, dp(14))
        })
        card.addView(makeActionButton("Dismiss", primary = false) { removeCard() })
        attachCard(card)
    }

    private fun makeActionButton(
        label: String,
        primary: Boolean,
        onClick: () -> Unit
    ): TextView =
        TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(if (primary) Color.WHITE else Color.parseColor("#111827"))
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                cornerRadius = dp(4).toFloat()
                if (primary) {
                    setColor(Color.parseColor("#4F46E5"))
                } else {
                    setColor(Color.parseColor("#F7F7F8"))
                    setStroke(dp(1), Color.parseColor("#E5E7EB"))
                }
            }
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(8)
            }
            layoutParams = lp
            setOnClickListener { onClick() }
        }

    private fun analyzeCapturedText(rawText: String) {
        val prefs = getSharedPreferences(FloatingAssistantModule.PREFS_NAME, Context.MODE_PRIVATE)
        val backendUrl = prefs.getString(FloatingAssistantModule.KEY_BACKEND_URL, DEFAULT_BACKEND)
            ?: DEFAULT_BACKEND
        val userId = prefs.getString(FloatingAssistantModule.KEY_USER_ID, "mobile-user-01")
            ?: "mobile-user-01"
        val tz = prefs.getString(FloatingAssistantModule.KEY_TIMEZONE, TimeZone.getDefault().id)
            ?: "Asia/Kolkata"

        Thread {
            try {
                val isoNow = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US).format(Date())
                val reqJson = JSONObject().apply {
                    put("user_id", userId)
                    put("raw_text", rawText)
                    put("current_timestamp", isoNow)
                    put("timezone", tz)
                }

                val conn = (URL("$backendUrl/api/assistant/analyze").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 12000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }

                OutputStreamWriter(conn.outputStream).use { it.write(reqJson.toString()) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val respText = BufferedReader(InputStreamReader(stream)).use { it.readText() }

                if (code !in 200..299) {
                    mainHandler.post {
                        showInfoCard("Sync AI Error", "Server returned HTTP $code")
                    }
                    return@Thread
                }

                val json = JSONObject(respText)
                mainHandler.post {
                    renderProposalCard(backendUrl, userId, json)
                }
            } catch (exc: Exception) {
                mainHandler.post {
                    showInfoCard(
                        "Connection Error",
                        exc.message ?: "Could not reach Sync AI backend."
                    )
                }
            }
        }.start()
    }

    private fun renderProposalCard(backendUrl: String, userId: String, json: JSONObject) {
        val approvalId = json.getInt("approval_id")
        val hasConflict = json.optBoolean("has_conflict", false)
        val extracted = json.getJSONObject("extracted_event")
        val title = extracted.optString("title", "Meeting")
        val dateStr = extracted.optString("date", "")
        val startIso = extracted.optString("start_time", "")
        val venue = extracted.optString("venue", "")
        val promptMessage = json.optString("prompt_message", "")
        val suggested = json.optJSONObject("suggested_slot")

        val card = makeCardContainer()

        card.addView(TextView(this).apply {
            text = if (hasConflict) "Sync AI · Conflict Detected" else "Sync AI · Schedule Proposal"
            setTextColor(
                Color.parseColor(if (hasConflict) "#92400E" else "#4F46E5")
            )
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
        })

        card.addView(TextView(this).apply {
            text = title
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(4), 0, dp(4))
        })

        val timeShort = if (startIso.length >= 16) startIso.substring(11, 16) else startIso
        val details = buildString {
            append("$dateStr · $timeShort")
            if (venue.isNotBlank()) append(" · $venue")
        }
        card.addView(TextView(this).apply {
            text = details
            setTextColor(Color.parseColor("#575E70"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        })

        card.addView(TextView(this).apply {
            text = if (suggested != null && hasConflict) {
                "$promptMessage\nFree slot: ${suggested.optString("label", "")}"
            } else {
                promptMessage
            }
            setTextColor(Color.parseColor(if (hasConflict) "#92400E" else "#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(4).toFloat()
                setColor(Color.parseColor(if (hasConflict) "#FFFBEB" else "#F7F7F8"))
                setStroke(
                    dp(1),
                    Color.parseColor(if (hasConflict) "#F59E0B" else "#E5E7EB")
                )
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
                bottomMargin = dp(4)
            }
        })

        if (!hasConflict) {
            card.addView(makeActionButton("Add to Schedule", primary = true) {
                commitAction(backendUrl, userId, approvalId, "add")
            })
            card.addView(makeActionButton("Dismiss", primary = false) {
                commitAction(backendUrl, userId, approvalId, "dismiss")
            })
        } else {
            card.addView(makeActionButton("Postpone Existing", primary = true) {
                commitAction(backendUrl, userId, approvalId, "postpone_existing")
            })
            card.addView(makeActionButton("Reschedule New", primary = false) {
                commitAction(backendUrl, userId, approvalId, "reschedule_new")
            })
            card.addView(makeActionButton("Keep Both", primary = false) {
                commitAction(backendUrl, userId, approvalId, "keep_both")
            })
            card.addView(makeActionButton("Dismiss", primary = false) {
                commitAction(backendUrl, userId, approvalId, "dismiss")
            })
        }

        attachCard(card)
    }

    private fun commitAction(
        backendUrl: String,
        userId: String,
        approvalId: Int,
        action: String
    ) {
        removeCard()
        Thread {
            try {
                val body = JSONObject().apply {
                    put("approval_id", approvalId)
                    put("user_id", userId)
                    put("action", action)
                }
                val conn = (URL("$backendUrl/api/assistant/commit").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 10000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                OutputStreamWriter(conn.outputStream).use { it.write(body.toString()) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val respText = BufferedReader(InputStreamReader(stream)).use { it.readText() }
                if (code in 200..299 && action != "dismiss") {
                    val msg = JSONObject(respText).optString("message", "Schedule updated.")
                    mainHandler.post {
                        showInfoCard("Schedule Updated", msg)
                    }
                }
            } catch (_: Exception) {
            }
        }.start()
    }
}
