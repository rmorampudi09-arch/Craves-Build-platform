package com.cravesapp

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.location.LocationManager
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Phone checks for the rider setup screen. Android can't report autostart, so the app asks the rider. */
class RiderDeviceModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext), LifecycleEventListener {

  override fun getName(): String = "CravesRiderDevice"

  /**
   * Location, battery saver or this app's notifications switched, often from the quick settings panel: the app stays on
   * screen then (under a pop-up it doesn't even get the screen's focus back), so JS reads the phone again on this event
   * (riderDeviceChanged, usePhoneReadiness). Registered while the module lives; it only fires on such a switch.
   */
  private val changes = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (reactContext.hasActiveReactInstance()) reactContext.emitDeviceEvent(CHANGED_EVENT, null)
    }
  }

  init {
    val switches = IntentFilter().apply {
      addAction(LocationManager.MODE_CHANGED_ACTION)
      addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
      if (Build.VERSION.SDK_INT >= 28) {
        addAction(NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED)
        addAction(NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED)
      }
    }
    // Only the system sends these: not exported, so no other app can.
    runCatching { ContextCompat.registerReceiver(reactContext, changes, switches, ContextCompat.RECEIVER_NOT_EXPORTED) }
    // Called at once if the app's screen already shows.
    reactContext.addLifecycleEventListener(this)
  }

  /** Back to Craves (RiderBubble) follows the app's screen, to know when another app such as Google Maps is in front. */
  override fun onHostResume() {
    reactContext.currentActivity?.let { RiderBubble.follow(it) }
  }

  override fun onHostPause() = Unit

  override fun onHostDestroy() = Unit

  override fun invalidate() {
    reactContext.removeLifecycleEventListener(this)
    runCatching { reactContext.unregisterReceiver(changes) }
    super.invalidate()
  }

  @ReactMethod
  fun getDeviceState(promise: Promise) {
    try {
      val power = reactContext.getSystemService(Context.POWER_SERVICE) as PowerManager
      val location = reactContext.getSystemService(Context.LOCATION_SERVICE) as LocationManager
      val state = Arguments.createMap()
      state.putBoolean("ignoringBatteryOptimizations", power.isIgnoringBatteryOptimizations(reactContext.packageName))
      state.putBoolean("powerSaveMode", power.isPowerSaveMode)
      state.putBoolean("locationEnabled", LocationManagerCompat.isLocationEnabled(location))
      // Offers must be able to ring: notifications on and the offers channel still high (blueprint A9).
      state.putBoolean("notificationsEnabled", RiderOffers.canRing(reactContext))
      // An offer opens over the lock screen; Android 14+ asks the rider, so setup advises it (never required).
      state.putBoolean("fullScreenAllowed", RiderOffers.canShowFullScreen(reactContext))
      // Back to Craves over Google Maps on a trip (RiderBubble) needs "Display over other apps"; setup advises it.
      val overlayAllowed = Settings.canDrawOverlays(reactContext)
      state.putBoolean("overlayAllowed", overlayAllowed)
      // Android Go phones from Android 10 never allow it (the system refuses), so setup leaves that step out there.
      val activities = reactContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      state.putBoolean("overlayPossible", overlayAllowed || Build.VERSION.SDK_INT < 29 || !activities.isLowRamDevice)
      state.putString("manufacturer", Build.MANUFACTURER.lowercase())
      promise.resolve(state)
    } catch (error: Exception) {
      promise.reject("RIDER_DEVICE_STATE", error)
    }
  }

  /**
   * The system's one-tap "Allow" dialog, as Swiggy and Zomato ask: Xiaomi, Oppo and Vivo hide the list, and their own
   * "No restrictions" doesn't always clear Android's optimisation, so the setup row stayed red. Then the list, then app
   * details. On Play this dialog needs the offers-while-asleep reason in the app's declarations.
   */
  @ReactMethod
  fun openBatterySettings(promise: Promise) {
    val allow = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", reactContext.packageName, null))
    promise.resolve(start(allow) || start(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) || openAppDetails())
  }

  /** Resolves true when a vendor autostart screen opened, false when it fell back to app details. */
  @ReactMethod
  fun openAutostartSettings(promise: Promise) {
    val opened = AUTOSTART_SCREENS.any { (pkg, cls) ->
      start(Intent().setComponent(ComponentName(pkg, cls)))
    }
    if (!opened) openAppDetails()
    promise.resolve(opened)
  }

  @ReactMethod
  fun openAppSettings(promise: Promise) {
    promise.resolve(openAppDetails())
  }

  /** Android 14+: where the rider lets offers open over the lock screen (full-screen notifications). Earlier: nothing to allow. */
  @ReactMethod
  fun openFullScreenSettings(promise: Promise) {
    if (Build.VERSION.SDK_INT < 34) {
      promise.resolve(false)
      return
    }
    val screen = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", reactContext.packageName, null))
    promise.resolve(start(screen) || openAppDetails())
  }

  /** Where the rider lets Craves Riders show over other apps (Back to Craves over Maps); else the app's details. */
  @ReactMethod
  fun openOverlaySettings(promise: Promise) {
    val screen = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.fromParts("package", reactContext.packageName, null))
    promise.resolve(start(screen) || openAppDetails())
  }

  /**
   * The id the server binds the rider to (X-Craves-Installation-Id). ANDROID_ID is per signing key, user and phone:
   * it survives a reinstall but changes after a factory reset or with a new signing key. Null if the phone has none.
   */
  @SuppressLint("HardwareIds") // Binding one rider to one phone is the purpose here.
  @ReactMethod
  fun getInstallationId(promise: Promise) {
    promise.resolve(Settings.Secure.getString(reactContext.contentResolver, Settings.Secure.ANDROID_ID))
  }

  /**
   * Keeps the delivery photo in the app's own files until the server has it (blueprint A2): upright (the camera's EXIF
   * rotation applied), the long edge at most 1600 px, JPEG quality 80, in filesDir/rider-photos. Resolves its file:// URI.
   * On its own thread: decoding a 12 MP photo takes a moment on a cheap phone.
   */
  @ReactMethod
  fun keepPhoto(uri: String, promise: Promise) {
    Thread {
      try {
        promise.resolve(Uri.fromFile(keep(Uri.parse(uri))).toString())
      } catch (error: Exception) {
        promise.reject("RIDER_PHOTO_KEEP", error)
      } catch (error: OutOfMemoryError) {
        promise.reject("RIDER_PHOTO_KEEP", error)
      }
    }.start()
  }

  /** Deletes a photo keepPhoto made, once its delivery was sent or refused. Any other file is left alone. */
  @ReactMethod
  fun deletePhoto(uri: String, promise: Promise) {
    promise.resolve(deleteKeptPhoto(reactContext, uri))
  }

  /**
   * The faces in a selfie, found by ML Kit's bundled model (the photo never leaves the phone): for each, its width
   * against the photo's short edge, head turn (yaw) and tilt (roll) in degrees, and the chance each eye is open when
   * known. JS decides what passes (domain/selfieFace.ts). On its own thread, like keepPhoto.
   */
  @ReactMethod
  fun checkFace(uri: String, promise: Promise) {
    Thread {
      try {
        val photo = decodeUpright(Uri.parse(uri), FACE_EDGE)
        try {
          val options = FaceDetectorOptions.Builder()
            .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
            .setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
            .build()
          val detector = FaceDetection.getClient(options)
          val found = try {
            Tasks.await(detector.process(InputImage.fromBitmap(photo, 0)), FACE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
          } finally {
            detector.close()
          }
          val shortEdge = minOf(photo.width, photo.height).toDouble()
          val faces = Arguments.createArray()
          found.forEach { face ->
            faces.pushMap(Arguments.createMap().apply {
              putDouble("widthRatio", face.boundingBox.width() / shortEdge)
              putDouble("yaw", face.headEulerAngleY.toDouble())
              putDouble("roll", face.headEulerAngleZ.toDouble())
              face.leftEyeOpenProbability?.let { putDouble("leftEye", it.toDouble()) }
              face.rightEyeOpenProbability?.let { putDouble("rightEye", it.toDouble()) }
            })
          }
          promise.resolve(faces)
        } finally {
          photo.recycle()
        }
      } catch (error: Throwable) {
        // Any failure, a missing native library too, rejects: JS then lets the selfie through instead of crashing the app.
        promise.reject("RIDER_FACE_CHECK", error)
      }
    }.start()
  }

  // shortcut: a photo kept just before the app died, never queued, stays in rider-photos; sweep old files if that shows up.
  private fun keep(source: Uri): File {
    val photo = decodeUpright(source, MAX_PHOTO_EDGE)
    val file = File(File(reactContext.filesDir, PHOTO_DIR).apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
    try {
      // A failed or partial write leaves no file behind: JS then queues the camera's own photo.
      check(FileOutputStream(file).use { photo.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }) { "JPEG not written" }
    } catch (error: Throwable) {
      file.delete() // out of memory too: no partial file stays behind
      throw error
    } finally {
      photo.recycle()
    }
    return file
  }

  /** The photo upright (the camera's EXIF rotation applied), its long edge at most maxEdge px. */
  private fun decodeUpright(source: Uri, maxEdge: Int): Bitmap {
    val resolver = reactContext.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(source).use { BitmapFactory.decodeStream(it, null, bounds) }
    require(bounds.outWidth > 0 && bounds.outHeight > 0) { "not an image: $source" }
    // The largest power-of-two step down that keeps the long edge at maxEdge px or more; the matrix scales the rest.
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxEdge) sample *= 2
    val decoded = resolver.openInputStream(source).use {
      BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: error("unreadable image: $source")
    try {
      val degrees = resolver.openInputStream(source).use { input ->
        when (ExifInterface(input ?: error("unreadable image: $source"))
          .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
          ExifInterface.ORIENTATION_ROTATE_90 -> 90f
          ExifInterface.ORIENTATION_ROTATE_180 -> 180f
          ExifInterface.ORIENTATION_ROTATE_270 -> 270f
          else -> 0f
        }
      }
      val scale = minOf(1f, maxEdge.toFloat() / maxOf(decoded.width, decoded.height))
      val matrix = Matrix().apply {
        postScale(scale, scale)
        postRotate(degrees)
      }
      val upright = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
      // Nothing to scale or turn hands back the same bitmap: that one is the result.
      if (upright !== decoded) decoded.recycle()
      return upright
    } catch (error: Throwable) {
      decoded.recycle()
      throw error
    }
  }

  private fun openAppDetails(): Boolean =
    start(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", reactContext.packageName, null)))

  private fun start(intent: Intent): Boolean =
    try {
      reactContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (error: Exception) {
      // ActivityNotFoundException or SecurityException: this phone doesn't have that screen.
      false
    }

  companion object {
    const val CHANGED_EVENT = "riderDeviceChanged"

    /** Deletes a photo keepPhoto made (in filesDir/rider-photos), for JS and the native outbox; any other file is left alone. */
    fun deleteKeptPhoto(context: Context, uri: String): Boolean =
      try {
        val file = File(Uri.parse(uri).path ?: "").canonicalFile
        file.parentFile == File(context.filesDir, PHOTO_DIR).canonicalFile && file.delete()
      } catch (error: Exception) {
        false
      }

    private const val PHOTO_DIR = "rider-photos"
    private const val MAX_PHOTO_EDGE = 1600
    private const val JPEG_QUALITY = 80
    // A selfie face then spans a few hundred pixels: plenty for ML Kit (it asks for 100), and quick on a cheap phone.
    private const val FACE_EDGE = 1024
    // A check takes well under a second; one stuck this long is given up and the selfie goes as it is.
    private const val FACE_TIMEOUT_SECONDS = 10L

    // Xiaomi, Oppo/Realme (ColorOS and the newer OPlus package) and Vivo/iQOO, per dontkillmyapp.com.
    private val AUTOSTART_SCREENS = listOf(
      "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
      "com.oplus.safecenter" to "com.oplus.safecenter.permission.startup.StartupAppListActivity",
      "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
      "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
    )
  }
}
