package com.cravesapp

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

/**
 * A chef who puts Craves behind another app, or locks the phone, still hears a new order. The service only keeps the
 * app running (with the phone awake enough to keep asking the server for orders); the app's own order check finds the
 * order and calls alert, which rings until the chef opens the app, for a minute at most.
 * shortcut: the app keeps asking while it runs, so a phone that kills the app stops ringing; move to server push (FCM)
 * when orders must reach a closed app.
 */
private const val LISTENING = "chef_listening"
private const val NEW_ORDER = "chef_new_order_v1"
private const val LISTENING_ID = 4101
private const val ALERT_ID = 4102
private const val AWAKE_MS = 12L * 60 * 60 * 1000

private fun channels(context: Context) {
  if (Build.VERSION.SDK_INT < 26) return
  val manager = context.getSystemService(NotificationManager::class.java)
  manager.createNotificationChannel(
    NotificationChannel(LISTENING, "Kitchen is listening for orders", NotificationManager.IMPORTANCE_LOW))
  val ring = NotificationChannel(NEW_ORDER, "New orders", NotificationManager.IMPORTANCE_HIGH)
  ring.setSound(
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
  ring.enableVibration(true)
  ring.vibrationPattern = longArrayOf(0, 600, 400, 600, 400, 600)
  ring.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
  manager.createNotificationChannel(ring)
}

private fun openApp(context: Context): PendingIntent? {
  val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
  launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
  return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
}

private fun builder(context: Context, channel: String): Notification.Builder =
  (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, channel) else @Suppress("DEPRECATION") Notification.Builder(context))
    .setSmallIcon(R.mipmap.craves_launcher)
    .setContentIntent(openApp(context))

class ChefOrderWatchService : Service() {
  private var awake: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    channels(this)
    val notice = builder(this, LISTENING)
      .setContentTitle(intent?.getStringExtra("title") ?: "Craves kitchen")
      .setContentText(intent?.getStringExtra("body") ?: "Listening for new orders")
      .setOngoing(true)
      .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(LISTENING_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(LISTENING_ID, notice)
    }
    if (awake == null) {
      // Without it the phone sleeps with the screen off and the app's order check stops.
      awake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "craves:chef-orders").apply { acquire(AWAKE_MS) }
    }
    // Not restarted alone after the app is killed: with no app running there is nothing to check orders.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    awake?.let { if (it.isHeld) it.release() }
    awake = null
    super.onDestroy()
  }
}

class ChefOrderWatchModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "CravesChefOrderWatch"

  @ReactMethod
  fun start(title: String, body: String) {
    try {
      val intent = Intent(context, ChefOrderWatchService::class.java).putExtra("title", title).putExtra("body", body)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
    } catch (refused: Exception) {
      // Android refuses a start from the background; the next time the chef opens the app it starts.
    }
  }

  @ReactMethod
  fun stop() {
    context.stopService(Intent(context, ChefOrderWatchService::class.java))
    clearAlert()
  }

  /** Rings and shows the order over other apps and on the lock screen. */
  @ReactMethod
  fun alert(title: String, body: String) {
    try {
      channels(context)
      val notice = builder(context, NEW_ORDER)
        .setContentTitle(title)
        .setContentText(body)
        .setAutoCancel(true)
        .setCategory(Notification.CATEGORY_CALL)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .apply { if (Build.VERSION.SDK_INT >= 26) setTimeoutAfter(60_000) }
        .build()
      // Keeps ringing until the chef opens it or the minute is up.
      notice.flags = notice.flags or Notification.FLAG_INSISTENT
      context.getSystemService(NotificationManager::class.java).notify(ALERT_ID, notice)
    } catch (refused: Exception) {
      // Notifications switched off for the app: nothing to show.
    }
  }

  @ReactMethod
  fun clearAlert() {
    context.getSystemService(NotificationManager::class.java).cancel(ALERT_ID)
  }

  /** Whether Android lets the app run freely in the background (not battery restricted). */
  @ReactMethod
  fun runsFreely(promise: Promise) {
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    promise.resolve(power.isIgnoringBatteryOptimizations(context.packageName))
  }

  /** Android's battery optimisation list, where the chef can let Craves run in the background. Opens the list, not the one-tap question: Play restricts the REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission that question needs. */
  @ReactMethod
  fun askToRunFreely() {
    try {
      context.startActivity(
        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (missing: Exception) {
      // Some phones have no such screen.
    }
  }
}

class ChefOrderWatchPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(ChefOrderWatchModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
