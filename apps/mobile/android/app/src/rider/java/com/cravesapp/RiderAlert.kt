package com.cravesapp

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import java.util.Locale
import org.json.JSONObject

/**
 * How a new order calls the rider while the app keeps running (online service, or the demo's): the ring for a second, the
 * order said once (pay, pickup, drop) in the rider's language or else Indian English, then the ring and vibration until
 * the rider answers or the offer ends. All on the alarm stream, so a silenced ringer doesn't hide an order. With another
 * app in front and "Display over other apps" on, a card shows the order with Accept and Reject. Main thread only.
 */
object RiderAlert {
  private const val TAG = "CravesRiderAlert"
  /** JS hears the card's answer here ({offerId, answer: accept | decline}) when it is running. */
  const val ANSWER_EVENT = "riderOfferAnswer"
  /** The card's answer on the intent that opens the app, for a JS that wasn't running. */
  const val EXTRA_ANSWER = "craves.rider.offerAnswer"
  private const val CHIME_MS = 1_000L
  /** The ring goes on this long past its second while the phone's voice gets ready; then the order isn't said. */
  private const val VOICE_WAIT_MS = 3_000L
  /** A voice that never says it finished doesn't hold the ring back for ever. */
  private const val VOICE_MAX_MS = 15_000L
  private val BUZZ = longArrayOf(0, 800, 400)
  private val INK = Color.rgb(0x26, 0x1A, 0x15)
  private val SUB = Color.rgb(0x5E, 0x52, 0x4C)

  private val main by lazy { Handler(Looper.getMainLooper()) }
  private val alarm: AudioAttributes by lazy {
    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
  }
  private val speech: AudioAttributes by lazy {
    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
  }
  private var offer: RiderOffers.Received? = null
  /** Goes up with every start and stop, so a timer of an earlier offer does nothing. */
  private var run = 0
  private var player: MediaPlayer? = null
  private var voice: TextToSpeech? = null
  private var voiceReady = false
  private var chimeOver = false
  private var spoke = false
  private var ringing = false
  private var card: View? = null
  private var seconds: TextView? = null

  /** Only while a foreground service keeps the app running: otherwise the offers channel rings, as before. */
  fun canPlay(): Boolean = RiderOnlineService.running || RiderDemoService.running

  /** Any thread. */
  fun start(context: Context, received: RiderOffers.Received) {
    val app = context.applicationContext
    main.post { begin(app, received) }
  }

  /** Any thread. A null id stops whatever rings. */
  fun stop(context: Context, offerId: String?) {
    val app = context.applicationContext
    main.post { if (offer != null && (offerId == null || offer?.offerId == offerId)) end(app) }
  }

  /** From RiderBubble, on the main thread: the card shows only while another app is in front. */
  fun appFront(context: Context, front: Boolean) {
    if (front) hideCard(context) else if (offer != null) showCard(context)
  }

  private fun begin(context: Context, received: RiderOffers.Received) {
    end(context)
    val token = ++run
    offer = received
    play(context)
    prepareVoice(context)
    main.postDelayed({
      if (run == token) {
        chimeOver = true
        if (voiceReady) say(context, token)
      }
    }, CHIME_MS)
    main.postDelayed({ if (run == token && !spoke) ring(context, token) }, CHIME_MS + VOICE_WAIT_MS)
    main.postDelayed({ if (run == token) end(context) }, (received.deadlineMs - System.currentTimeMillis()).coerceAtLeast(0L))
    if (!RiderBubble.appInFront()) showCard(context)
  }

  private fun end(context: Context) {
    run++
    offer = null
    chimeOver = false
    spoke = false
    ringing = false
    stopSound()
    try {
      voice?.stop()
      (context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator)?.cancel()
    } catch (error: Exception) {
      Log.w(TAG, "nothing to stop", error)
    }
    hideCard(context)
  }

  private fun play(context: Context) {
    if (player != null) return
    val made = MediaPlayer()
    try {
      made.setAudioAttributes(alarm)
      made.setDataSource(context, RiderOffers.ringUri(context))
      made.isLooping = true
      made.prepare()
      made.start()
      player = made
    } catch (error: Exception) {
      Log.w(TAG, "can't play the ring", error)
      made.release()
    }
  }

  private fun stopSound() {
    val playing = player ?: return
    player = null
    try {
      playing.stop()
    } catch (error: Exception) {
      Log.w(TAG, "the ring had already stopped", error)
    }
    playing.release()
  }

  /** Made once and kept: the phone's voice takes a second or two to start the first time. */
  private fun prepareVoice(context: Context) {
    if (voice != null) return
    voiceReady = false
    try {
      voice = TextToSpeech(context) { status ->
        main.post {
          if (status == TextToSpeech.SUCCESS) {
            voiceReady = true
            voice?.setAudioAttributes(speech)
            if (chimeOver && offer != null) say(context, run)
          } else {
            // No voice on this phone: the ring carries on by itself.
            voice = null
          }
        }
      }
    } catch (error: Exception) {
      Log.w(TAG, "this phone has no voice", error)
      voice = null
    }
  }

  private fun say(context: Context, token: Int) {
    if (spoke || ringing) return
    val engine = voice
    val current = offer
    if (engine == null || current == null) {
      ring(context, token)
      return
    }
    try {
      val language = RiderText.language(context)
      val own = Locale(language, "IN")
      val english = Locale("en", "IN")
      val locale = when {
        language != "en" && engine.isLanguageAvailable(own) >= TextToSpeech.LANG_AVAILABLE -> own
        engine.isLanguageAvailable(english) >= TextToSpeech.LANG_AVAILABLE -> english
        engine.isLanguageAvailable(Locale.US) >= TextToSpeech.LANG_AVAILABLE -> Locale.US
        else -> null
      }
      if (locale == null) {
        ring(context, token)
        return
      }
      engine.setLanguage(locale)
      engine.setOnUtteranceProgressListener(
        object : UtteranceProgressListener() {
          override fun onStart(utteranceId: String?) = Unit

          override fun onDone(utteranceId: String?) = after()

          @Deprecated("Deprecated in Java")
          override fun onError(utteranceId: String?) = after()

          override fun onError(utteranceId: String?, errorCode: Int) = after()

          private fun after() {
            main.post { if (run == token) ring(context, token) }
          }
        },
      )
      val words = words(context, current.json, if (locale === own) language else "en")
      if (engine.speak(words, TextToSpeech.QUEUE_FLUSH, null, "offer-$token") != TextToSpeech.SUCCESS) {
        ring(context, token)
        return
      }
      spoke = true
      // The voice alone, so the order is heard; the ring comes back when it is said.
      stopSound()
      main.postDelayed({ if (run == token) ring(context, token) }, VOICE_MAX_MS)
    } catch (error: Exception) {
      Log.w(TAG, "can't say the order", error)
      ring(context, token)
    }
  }

  /** "New Craves order. Earnings 62 rupees. Pickup from Lakshmi's Kitchen. Drop at Kondapur.", or only its start when a part is missing. */
  private fun words(context: Context, json: String, language: String): String {
    val order = JSONObject(json)
    val pay = order.optLong("payPaise", -1L)
    val pickup = order.optString("kitchenName").ifEmpty { order.optString("kitchenArea") }
    val drop = order.optString("customerLocality")
    return if (pay < 0 || pickup.isEmpty() || drop.isEmpty()) RiderText.getIn(context, language, R.string.rider_offer_speech_short)
    else RiderText.getIn(context, language, R.string.rider_offer_speech, RiderText.rupees(pay).removePrefix("₹"), pickup, drop)
  }

  /** The ring and the vibration together, until end(). */
  @Suppress("DEPRECATION") // vibrate with AudioAttributes: the one form that works from Android 7 to 15.
  private fun ring(context: Context, token: Int) {
    if (ringing || run != token) return
    ringing = true
    play(context)
    try {
      val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
      // As an alarm: Android drops a plain vibration from an app that isn't in front.
      if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(BUZZ, 0), alarm)
      else vibrator.vibrate(BUZZ, 0, alarm)
    } catch (error: Exception) {
      Log.w(TAG, "can't vibrate", error)
    }
  }

  private fun showCard(context: Context) {
    val current = offer ?: return
    if (card != null || !Settings.canDrawOverlays(context)) return
    val windows = context.getSystemService(WindowManager::class.java) ?: return
    val density = context.resources.displayMetrics.density
    val dp = { value: Int -> (value * density).toInt() }
    val token = run
    try {
      val order = JSONObject(current.json)
      val pickup = order.optString("kitchenName").ifEmpty { order.optString("kitchenArea") }
      val drop = order.optString("customerLocality")
      val title = RiderOffers.words(context, current.json).first

      val line = { words: String, sp: Float, bold: Boolean, color: Int ->
        TextView(context).apply {
          text = words
          setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
          setTextColor(color)
          if (bold) setTypeface(typeface, Typeface.BOLD)
        }
      }
      val button = { words: String, fill: Int, ink: Int, edge: Int, reply: String ->
        TextView(context).apply {
          text = words
          gravity = Gravity.CENTER
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
          setTextColor(ink)
          setTypeface(typeface, Typeface.BOLD)
          minHeight = dp(52)
          background = GradientDrawable().apply {
            cornerRadius = 14 * density
            setColor(fill)
            setStroke(dp(2), edge)
          }
          setOnClickListener { answer(context, current, reply) }
        }
      }

      val secondsLeft = line("", 20f, true, INK)
      val heading = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(line(title, 22f, true, INK), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        addView(secondsLeft)
      }
      val red = ContextCompat.getColor(context, R.color.rider_logo_red)
      val buttons = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        addView(
          button(RiderText.get(context, R.string.rider_offer_reject), Color.WHITE, INK, INK, "decline"),
          LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(10) },
        )
        addView(
          button(RiderText.get(context, R.string.rider_offer_accept), red, Color.WHITE, red, "accept"),
          LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
      }
      val box = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(14))
        background = GradientDrawable().apply {
          cornerRadius = 20 * density
          setColor(Color.WHITE)
          setStroke(dp(2), INK)
        }
        addView(heading)
        if (pickup.isNotEmpty()) addView(line(RiderText.get(context, R.string.rider_offer_pickup, pickup), 17f, false, SUB))
        if (drop.isNotEmpty()) addView(line(RiderText.get(context, R.string.rider_offer_drop, drop), 17f, false, SUB))
        addView(buttons, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) })
        // The words open the order in the app; only the two buttons answer it.
        setOnClickListener { open(context, current, null) }
      }
      // A clear frame keeps the card off the screen's edges.
      val frame = LinearLayout(context).apply {
        setPadding(dp(12), 0, dp(12), 0)
        addView(box, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
      }
      val type =
        if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE
      val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, type,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT,
      )
      params.gravity = Gravity.TOP
      params.y = dp(56)
      windows.addView(frame, params)
      card = frame
      seconds = secondsLeft
      tick(token, current.deadlineMs)
    } catch (error: Exception) {
      // The permission went meanwhile, or this phone refuses overlays: the notification stays the way to the order.
      Log.w(TAG, "can't show the order card", error)
    }
  }

  private fun tick(token: Int, deadlineMs: Long) {
    val shown = seconds ?: return
    if (run != token || card == null) return
    val left = ((deadlineMs - System.currentTimeMillis() + 999) / 1000).coerceAtLeast(0L).toInt()
    shown.text = RiderText.get(shown.context, R.string.rider_offer_seconds, left)
    main.postDelayed({ tick(token, deadlineMs) }, 1_000L)
  }

  private fun hideCard(context: Context) {
    val view = card ?: return
    card = null
    seconds = null
    try {
      context.getSystemService(WindowManager::class.java)?.removeView(view)
    } catch (error: Exception) {
      Log.w(TAG, "the order card was already gone", error)
    }
  }

  /** Accept or Reject on the card: everything stops, a running JS answers the server, and Accept brings the app to the front. */
  private fun answer(context: Context, received: RiderOffers.Received, answer: String) {
    end(context)
    RiderOffers.stopRinging(context, received.offerId)
    val told = RiderEvents.emit(ANSWER_EVENT) {
      Arguments.createMap().apply {
        putString("offerId", received.offerId)
        putString("answer", answer)
      }
    }
    // Without JS the answer rides on the intent, and the app answers once it has started.
    if (answer == "accept" || !told) open(context, received, answer)
  }

  private fun open(context: Context, received: RiderOffers.Received, answer: String?) {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      .putExtra(RiderOffers.EXTRA_OFFER, received.json)
      .putExtra(RiderOffers.EXTRA_RECEIVED_AT, received.receivedAtMs)
      .putExtra(RiderOffers.EXTRA_CHANNEL, received.channel)
      // Without it the app treats the offer as another app's and drops it (RiderOffers.ours).
      .putExtra(RiderOffers.EXTRA_PROOF, RiderOffers.proof(context))
    answer?.let { launch.putExtra(EXTRA_ANSWER, it) }
    try {
      context.startActivity(launch)
    } catch (error: Exception) {
      Log.w(TAG, "can't bring the app back", error)
    }
  }
}
