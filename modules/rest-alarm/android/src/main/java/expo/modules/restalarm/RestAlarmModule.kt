package expo.modules.restalarm

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RestAlarmModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("RestAlarm")

    // Returns "alarm_clock" (exact) or "inexact" (exact alarms not allowed on this phone).
    Function("schedule") { endAtMs: Double, title: String, body: String ->
      RestAlarm.schedule(context, endAtMs.toLong(), title, body)
    }

    Function("cancel") {
      RestAlarm.cancel(context)
    }

    Function("canScheduleExact") {
      RestAlarm.canScheduleExact(context)
    }

    Function("isIgnoringBatteryOptimizations") {
      RestAlarm.isIgnoringBatteryOptimizations(context)
    }

    // Shows Android's "Let app always run in background?" dialog (falls back to the app's settings page).
    Function("requestIgnoreBatteryOptimizations") {
      val ctx = context
      try {
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.packageName))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
      } catch (e: Exception) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
      }
    }
  }
}
