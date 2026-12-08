package com.cravesapp

import android.Manifest
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.firebase.messaging.FirebaseMessaging

/**
 * JS side of the online service, offer ringing and the trip-step outbox. Events (RCTDeviceEventEmitter): riderOffer,
 * riderTripChanged, riderStatus, riderFcmToken, riderOutboxChanged, and from pushes riderAccount and riderTripEnded. See
 * docs/riders/NATIVE.md.
 */
class RiderOnlineModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  init {
    RiderEvents.react = reactContext
  }

  override fun getName(): String = "CravesRiderOnline"

  override fun invalidate() {
    if (RiderEvents.react === reactContext) RiderEvents.react = null
    super.invalidate()
  }

  /** A null credential resumes the saved shift (the app reopened while the server says online). */
  @ReactMethod
  fun start(shiftCredential: String?, expiresAtMs: Double, apiBaseUrl: String, promise: Promise) {
    val fine = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.ACCESS_FINE_LOCATION)
    val coarse = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.ACCESS_COARSE_LOCATION)
    if (fine != PackageManager.PERMISSION_GRANTED && coarse != PackageManager.PERMISSION_GRANTED) {
      promise.reject("LOCATION_PERMISSION", RiderText.get(reactContext, R.string.rider_allow_location))
      return
    }
    try {
      if (RiderOnlineService.start(reactContext, shiftCredential, expiresAtMs.toLong(), apiBaseUrl)) {
        promise.resolve(null)
        return
      }
      val ended = RiderText.get(reactContext, R.string.rider_shift_ended)
      RiderEvents.emit("riderStatus") {
        Arguments.createMap().apply {
          putString("state", "OFFLINE")
          putString("message", ended)
        }
      }
      promise.reject("NO_SHIFT", ended)
    } catch (error: Exception) {
      // ForegroundServiceStartNotAllowedException when the app isn't in the foreground.
      promise.reject("START_FAILED", error)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    RiderOnlineService.stop(reactContext)
    promise.resolve(null)
  }

  @ReactMethod
  fun testRing(promise: Promise) {
    RiderOffers.testRing(reactContext)
    promise.resolve(null)
  }

  // Demo builds only (the JS loop against the mock server calls these; a live build's JS never does).

  /** Keeps the app running while the demo rider is online, so its orders ring with another app in front. */
  @ReactMethod
  fun demoStart(promise: Promise) {
    try {
      RiderDemoService.start(reactContext)
      promise.resolve(null)
    } catch (error: Exception) {
      // ForegroundServiceStartNotAllowedException when the app isn't in the foreground.
      promise.reject("DEMO_START", error)
    }
  }

  @ReactMethod
  fun demoStop(promise: Promise) {
    RiderDemoService.stop(reactContext)
    promise.resolve(null)
  }

  /** A demo order (Offer JSON) rings as a live one does: the ring, the order said once, the ring and vibration, the card. */
  @ReactMethod
  fun demoOffer(offerJson: String) {
    RiderOffers.receive(reactContext, offerJson, "demo")
  }

  /** An offer rings until answered: Accept, Decline or its screen closing stops it. */
  @ReactMethod
  fun stopRinging(offerId: String) {
    RiderOffers.stopRinging(reactContext, offerId)
  }

  /** The trip actions JS has waiting to sync, for the phone's health report; oldestAtMs is the oldest one's Date.now(). */
  @ReactMethod
  fun setQueueStats(pending: Double, oldestAtMs: Double) {
    RiderOnlineService.queueStats = pending.toInt() to oldestAtMs.toLong()
  }

  /** The language the app shows the rider (en, te or hi; P2-08): notifications and the service's messages follow it. */
  @ReactMethod
  fun setLanguage(language: String) {
    RiderText.setLanguage(reactContext, language)
  }

  // The native outbox of trip steps (P2-02, RiderOutbox): JSON text in and out. See docs/riders/NATIVE.md.

  /** Saves a step and sends it at once (options: accessToken or null, apiBaseUrl, riderId); {entryId, results, needsAuth}. */
  @ReactMethod
  fun outboxEnqueue(entryJson: String, optionsJson: String, promise: Promise) {
    RiderOutbox.enqueue(reactContext, entryJson, optionsJson, promise)
  }

  /** A pass over the waiting steps (options as outboxEnqueue, plus now and tripId); {results, needsAuth}. */
  @ReactMethod
  fun outboxFlush(optionsJson: String, promise: Promise) {
    RiderOutbox.flush(reactContext, optionsJson, promise)
  }

  /** The JS queue's steps and refusals moved in ({entries, refusals}); the OTPs come in the bodies and are sealed here. */
  @ReactMethod
  fun outboxImport(json: String, promise: Promise) {
    RiderOutbox.import(reactContext, json, promise)
  }

  /** {entries, refusals} as stored, never a sealed code; from memory, so it never waits for a send. */
  @ReactMethod
  fun outboxState(promise: Promise) {
    try {
      promise.resolve(RiderOutbox.state(reactContext))
    } catch (error: Exception) {
      promise.reject("RIDER_OUTBOX", error)
    }
  }

  /** The step is still waiting once the rider's tap is over: it now counts as captured offline. */
  @ReactMethod
  fun outboxDefer(entryId: String, promise: Promise) {
    try {
      RiderOutbox.defer(reactContext, entryId)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("RIDER_OUTBOX", error)
    }
  }

  @ReactMethod
  fun outboxDismissRefusal(tripId: String, promise: Promise) {
    try {
      RiderOutbox.dismissRefusal(reactContext, tripId)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("RIDER_OUTBOX", error)
    }
  }

  @ReactMethod
  fun lastFix(promise: Promise) {
    promise.resolve(RiderOnlineService.lastFix?.toMap())
  }

  /**
   * "Reached <kitchen>?" (R-03) for a JS that starts after it was asked: the heads-up that opened the app (yes: the rider
   * already answered on it), else the question the service still has open. The intent's answer is read once.
   */
  @ReactMethod
  fun getPendingReached(promise: Promise) {
    val intent = reactContext.currentActivity?.intent
    // Another app can start MainActivity with these extras: only this app's own notification taps count (RiderOffers.proof).
    val ours = RiderOffers.ours(reactContext, intent)
    val tapped = intent?.getStringExtra(RiderOffers.EXTRA_REACHED)?.takeIf { ours }
    val yes = ours && (intent?.getBooleanExtra(RiderOffers.EXTRA_REACHED_YES, false) ?: false)
    intent?.removeExtra(RiderOffers.EXTRA_REACHED)
    intent?.removeExtra(RiderOffers.EXTRA_REACHED_YES)
    val open = RiderOnlineService.reachedPrompt
    val prompt = when {
      tapped != null -> RiderReached.Prompt(tapped, open?.kitchenName.orEmpty(), open?.distanceM ?: 0)
      else -> open
    }
    promise.resolve(prompt?.let {
      Arguments.createMap().apply {
        putString("tripId", it.tripId)
        putString("kitchenName", it.kitchenName)
        putInt("distanceM", it.distanceM)
        putBoolean("yes", tapped != null && yes)
      }
    })
  }

  /** What the rider tapped on the trip notification (R-04): `{step?, sos}`, read once; null when the app opened otherwise. */
  @ReactMethod
  fun getPendingTap(promise: Promise) {
    val intent = reactContext.currentActivity?.intent
    val ours = RiderOffers.ours(reactContext, intent)
    val step = intent?.getStringExtra(RiderOffers.EXTRA_TAP_STEP)?.takeIf { ours }
    val sos = ours && (intent?.getBooleanExtra(RiderOffers.EXTRA_TAP_SOS, false) ?: false)
    intent?.removeExtra(RiderOffers.EXTRA_TAP_STEP)
    intent?.removeExtra(RiderOffers.EXTRA_TAP_SOS)
    if (step == null && !sos) {
      promise.resolve(null)
      return
    }
    promise.resolve(Arguments.createMap().apply {
      step?.let { putString("step", it) }
      putBoolean("sos", sos)
    })
  }

  @ReactMethod
  fun reachedNotYet() {
    RiderOnlineService.reachedNotYet(reactContext)
  }

  @ReactMethod
  fun reachedDone() {
    RiderOnlineService.reachedDone(reactContext)
  }

  @ReactMethod
  fun getFcmToken(promise: Promise) {
    try {
      FirebaseMessaging.getInstance().token
        .addOnSuccessListener { token -> promise.resolve(token) }
        .addOnFailureListener { error -> promise.reject("FCM_TOKEN", error) }
    } catch (error: Exception) {
      // No Firebase app (a demo build's placeholder config).
      promise.reject("FCM_TOKEN", error)
    }
  }

  /** The offer whose notification opened the app, or one that arrived while JS wasn't running; null once expired. */
  @ReactMethod
  fun getPendingOffer(promise: Promise) {
    val intent = reactContext.currentActivity?.intent
    val json = intent?.getStringExtra(RiderOffers.EXTRA_OFFER)?.takeIf { RiderOffers.ours(reactContext, intent) }
    val fromTap = json?.let {
      RiderOffers.Received.parse(
        it,
        intent?.getLongExtra(RiderOffers.EXTRA_RECEIVED_AT, 0) ?: 0,
        intent?.getStringExtra(RiderOffers.EXTRA_CHANNEL) ?: "fcm",
      )
    }
    // Accept or Reject on the order card (RiderAlert) while JS wasn't running: the offer screen answers as it opens.
    val answer = intent?.getStringExtra(RiderAlert.EXTRA_ANSWER)
    // Read once, so a JS reload doesn't open the same offer again.
    intent?.removeExtra(RiderOffers.EXTRA_OFFER)
    intent?.removeExtra(RiderAlert.EXTRA_ANSWER)
    val offer = RiderOffers.takePending(fromTap)
    val map = offer?.toMap()
    if (map != null && answer != null && offer?.offerId == fromTap?.offerId) map.putString("answer", answer)
    promise.resolve(map)
  }
}
