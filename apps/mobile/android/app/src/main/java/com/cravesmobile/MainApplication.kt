package com.cravesapp

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.res.Configuration
import android.os.Build
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.common.assets.ReactFontManager
import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(CravesCurrentLocationPackage())
          add(CravesSmsConsentPackage())
          add(CravesAppUpdatePackage())
          add(ChefOrderWatchPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // One family with real 400/600/700 files, so fontWeight picks a weight instead of faking bold.
    ReactFontManager.getInstance().addCustomFont(this, "Outfit", R.font.outfit)
    if (Build.VERSION.SDK_INT >= 26) {
      // Named as the default channel in firebase.json; HIGH makes a notice pop up with sound.
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel("craves_updates", "Orders and updates", NotificationManager.IMPORTANCE_HIGH))
    }
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
