package com.cravesapp

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Demo builds only (JS starts it; a live build never does): keeps the app running while the demo rider is online, so the
 * demo's orders ring, speak and show their card with another app in front, as a live rider's do. It uploads nothing.
 */
class RiderDemoService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      RiderOffers.createChannels(this)
      val notice = NotificationCompat.Builder(this, RiderOffers.ONLINE_CHANNEL)
        .setSmallIcon(applicationInfo.icon)
        .setContentTitle(RiderText.get(this, R.string.rider_online_title))
        .setContentText(RiderText.get(this, R.string.rider_online_body))
        .setContentIntent(RiderOffers.openAppIntent(this, null))
        .setOngoing(true)
        .build()
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      running = true
      RiderBubble.refresh(this)
    } catch (error: Exception) {
      // Location isn't allowed yet, or the app isn't in front: the demo then works only while it is open.
      Log.w(TAG, "the demo can't stay running", error)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    RiderAlert.stop(this, null)
    RiderBubble.refresh(this)
    super.onDestroy()
  }

  companion object {
    private const val TAG = "CravesRiderDemo"
    private const val NOTIFICATION_ID = 7
    @Volatile var running = false

    fun start(context: Context) {
      ContextCompat.startForegroundService(context, Intent(context, RiderDemoService::class.java))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, RiderDemoService::class.java))
    }
  }
}
