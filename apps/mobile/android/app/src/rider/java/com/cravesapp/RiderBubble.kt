package com.cravesapp

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.ImageView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import java.lang.ref.WeakReference
import kotlin.math.hypot

/**
 * Back to Craves (app 1.4.4, round 9; the whole time online from 1.4.5): while another app such as Google Maps is in front, a round Craves
 * button floats over it, and a tap brings the rider app back. It needs "Display over other apps" (phone setup); without
 * it nothing shows and the trip notification's Back to Craves stays the way back. The online service says when a trip is
 * on (after each answer from the server); the app's screen (MainActivity, followed from RiderDeviceModule) says when the
 * app is in front. Everything here runs on the main thread.
 */
object RiderBubble {
  private const val TAG = "CravesRiderBubble"
  private const val SIZE_DP = 56
  private const val EDGE_DP = 8
  private const val RING_DP = 2

  private val main by lazy { Handler(Looper.getMainLooper()) }
  private var app: Context? = null
  private var inFront = true
  private var onTrip = false
  private var bubble: View? = null
  private var followed: WeakReference<LifecycleOwner>? = null
  /** Where the rider last left it, kept for the next trip while the app runs. */
  private var spot: Pair<Int, Int>? = null

  // Started: the app's screen shows. Stopped with the screen on: another app covers it. Stopped as the screen goes off,
  // the app is still the one the rider comes back to, so nothing shows (or flashes on unlock).
  private val watcher = LifecycleEventObserver { _, event ->
    when (event) {
      Lifecycle.Event.ON_START -> front(true)
      Lifecycle.Event.ON_STOP -> if (screenOn()) front(false)
      else -> Unit
    }
  }

  /** The app's screen, each time it resumes. Its lifecycle tells at once whether it is started. */
  fun follow(activity: Activity) {
    val owner = activity as? LifecycleOwner ?: return
    app = activity.applicationContext
    if (followed?.get() === owner) return
    followed?.get()?.lifecycle?.removeObserver(watcher)
    followed = WeakReference(owner)
    owner.lifecycle.addObserver(watcher)
  }

  /** From the online service after each answer from the server, and false when it stops. Any thread. */
  fun trip(context: Context, now: Boolean) {
    val appContext = context.applicationContext
    main.post {
      if (app == null) app = appContext
      // An answer handled while the service was stopping arrives after its last word: offline, no trip to come back to.
      onTrip = now && RiderOnlineService.running
      update()
    }
  }

  /** The online service, or the demo's, started or stopped. Any thread. */
  fun refresh(context: Context) {
    val appContext = context.applicationContext
    main.post {
      if (app == null) app = appContext
      update()
    }
  }

  /** Whether the app's own screen shows now; false when it was never opened since the phone started the app. Main thread. */
  fun appInFront(): Boolean = followed?.get()?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) == true

  private fun front(now: Boolean) {
    inFront = now
    update()
    // A ringing order's card comes and goes with the app's screen too.
    app?.let { RiderAlert.appFront(it, now) }
  }

  private fun screenOn(): Boolean = app?.getSystemService(PowerManager::class.java)?.isInteractive != false

  private fun update() {
    val context = app ?: return
    // The whole time online (app 1.4.5), not only on a trip: one tap back from Maps, a call or any other app.
    val wanted = (onTrip || RiderAlert.canPlay()) && !inFront && Settings.canDrawOverlays(context)
    if (wanted && bubble == null) show(context) else if (!wanted && bubble != null) hide(context)
  }

  @SuppressLint("ClickableViewAccessibility") // A touch that doesn't move calls performClick.
  private fun show(context: Context) {
    val windows = context.getSystemService(WindowManager::class.java) ?: return
    val screen = context.resources.displayMetrics
    val size = (SIZE_DP * screen.density).toInt()
    val edge = (EDGE_DP * screen.density).toInt()
    val type =
      if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
    val params = WindowManager.LayoutParams(size, size, type, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT)
    params.gravity = Gravity.TOP or Gravity.START
    // On the right edge, a little above the middle, clear of the map's own buttons; or where the rider left it.
    val (x, y) = spot ?: (screen.widthPixels - size - edge to (screen.heightPixels * 0.42f).toInt())
    params.x = x
    params.y = y
    val view = ImageView(context)
    view.setImageResource(R.drawable.rider_logo_foreground)
    view.scaleType = ImageView.ScaleType.FIT_CENTER
    view.background = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(ContextCompat.getColor(context, R.color.rider_logo_red))
      // A white ring keeps it apart from a red road on the map.
      setStroke((RING_DP * screen.density).toInt(), Color.WHITE)
    }
    view.contentDescription = RiderText.get(context, R.string.rider_notice_back)
    view.setOnClickListener { open(context) }
    // Drag it out of the way; let go and it settles at the nearer side. A touch that doesn't move is a tap.
    val slop = ViewConfiguration.get(context).scaledTouchSlop
    var downX = 0f
    var downY = 0f
    var startX = 0
    var startY = 0
    var moved = false
    view.setOnTouchListener { touched, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
          startX = params.x
          startY = params.y
          moved = false
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (!moved && hypot(dx, dy) > slop) moved = true
          if (moved) {
            params.x = startX + dx.toInt()
            params.y = startY + dy.toInt()
            place(windows, touched, params)
          }
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          if (moved) {
            val now = touched.resources.displayMetrics
            val settled = bubbleSpot(params.x, params.y, size, edge, now.widthPixels, now.heightPixels)
            params.x = settled.first
            params.y = settled.second
            spot = settled
            place(windows, touched, params)
          } else if (event.actionMasked == MotionEvent.ACTION_UP) {
            touched.performClick()
          }
        }
      }
      true
    }
    try {
      windows.addView(view, params)
      bubble = view
    } catch (error: Exception) {
      // The permission went meanwhile, or this phone refuses overlays: the trip notification stays the way back.
      Log.w(TAG, "can't show Back to Craves", error)
    }
  }

  private fun place(windows: WindowManager, view: View, params: WindowManager.LayoutParams) {
    try {
      windows.updateViewLayout(view, params)
    } catch (error: Exception) {
      // Taken away while the rider dragged it (the app came back): nothing to move.
    }
  }

  private fun hide(context: Context) {
    val view = bubble ?: return
    bubble = null
    try {
      context.getSystemService(WindowManager::class.java)?.removeView(view)
    } catch (error: Exception) {
      Log.w(TAG, "Back to Craves was already gone", error)
    }
  }

  /** As the launcher icon does: the app's task comes to the front where the rider left it. */
  private fun open(context: Context) {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    try {
      context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (error: Exception) {
      Log.w(TAG, "can't bring the app back", error)
    }
  }
}

/** Where a dragged bubble settles: the nearer side, `edge` in from it, and inside the screen from top to bottom. */
internal fun bubbleSpot(x: Int, y: Int, size: Int, edge: Int, width: Int, height: Int): Pair<Int, Int> {
  val side = if (x + size / 2 < width / 2) edge else width - size - edge
  return side to y.coerceIn(edge, (height - size - edge).coerceAtLeast(edge))
}
