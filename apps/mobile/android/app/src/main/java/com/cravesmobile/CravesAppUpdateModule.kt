package com.cravesapp

import android.app.Activity
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.UpdateAvailability

/** Asks Google Play whether a newer Craves is out for this phone, and opens Play's own update screen. */
class CravesAppUpdateModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val manager by lazy { AppUpdateManagerFactory.create(reactContext) }
  private val immediate = AppUpdateOptions.defaultOptions(AppUpdateType.IMMEDIATE)

  override fun getName() = "CravesAppUpdate"

  /** False when up to date, offline, or not installed from Google Play. */
  @ReactMethod
  fun isAvailable(promise: Promise) {
    manager.appUpdateInfo
      .addOnSuccessListener { info ->
        val state = info.updateAvailability()
        promise.resolve(
          state == UpdateAvailability.UPDATE_AVAILABLE ||
            state == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS,
        )
      }
      .addOnFailureListener { promise.resolve(false) }
  }

  /**
   * Play downloads and installs over the app, then starts the new version.
   * Resolves false when Play could not do it here, so the caller opens the store page instead.
   */
  @ReactMethod
  fun start(promise: Promise) {
    manager.appUpdateInfo
      .addOnSuccessListener { info ->
        val activity = reactContext.currentActivity
        if (activity == null || !info.isUpdateTypeAllowed(immediate)) {
          promise.resolve(false)
          return@addOnSuccessListener
        }
        manager.startUpdateFlow(info, activity, immediate)
          // Closing Play's screen is the person's choice, not a failure.
          .addOnSuccessListener { result ->
            promise.resolve(result == Activity.RESULT_OK || result == Activity.RESULT_CANCELED)
          }
          .addOnFailureListener { promise.resolve(false) }
      }
      .addOnFailureListener { promise.resolve(false) }
  }
}

class CravesAppUpdatePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(CravesAppUpdateModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
