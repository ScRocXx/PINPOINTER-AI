package com.pinpointer.app

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "Pinpointer"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    // null, not savedInstanceState: react-native-screens can't rebuild its fragments after
    // Android killed the app in the background, and reopening it from Recents crashed
    // ("Unable to instantiate fragment com.swmansion.rnscreens…"). React Navigation restores
    // its own state; the fragments must start fresh.
    super.onCreate(null)
    // A PDF shared to Pinpointer from another app (Share > Pinpointer)
    if (savedInstanceState == null) DocumentAccessModule.handleShareIntent(this, intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    DocumentAccessModule.handleShareIntent(this, intent)
  }

  override fun onResume() {
    super.onResume()
    // The person is here: a Pause from the indexing notification no longer holds (IndexingWork),
    // the "Tap to keep reading" note has done its job, and opened from it, the work starts
    // again at once.
    IndexingWork.appOpened(this)
    KeepReadingNote.cancel(this)
    IndexingForegroundService.resumeIfAsked(this)
  }
}
