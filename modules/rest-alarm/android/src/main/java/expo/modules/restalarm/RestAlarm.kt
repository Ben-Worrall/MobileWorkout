package expo.modules.restalarm

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.PowerManager
import android.os.Process
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

// The rest timer alarm. It uses AlarmManager.setAlarmClock, the same call clock apps use for timers:
// Android delivers it on time even in Doze and battery saver, which the generic scheduled-notification path does not.
object RestAlarm {
  const val CHANNEL_ID = "rest-timer"
  private const val NOTIFICATION_ID = 7301
  private const val REQUEST_CODE = 7301
  const val EXTRA_TITLE = "title"
  const val EXTRA_BODY = "body"

  private fun alarmIntent(context: Context, title: String, body: String): PendingIntent {
    val intent = Intent(context, RestAlarmReceiver::class.java)
      .putExtra(EXTRA_TITLE, title)
      .putExtra(EXTRA_BODY, body)
    return PendingIntent.getBroadcast(
      context, REQUEST_CODE, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  fun openAppIntent(context: Context): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    return PendingIntent.getActivity(
      context, REQUEST_CODE + 1, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  fun canScheduleExact(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    return am.canScheduleExactAlarms()
  }

  fun schedule(context: Context, endAtMs: Long, title: String, body: String): String {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    val pi = alarmIntent(context, title, body)
    am.cancel(pi)
    return if (canScheduleExact(context)) {
      val show = openAppIntent(context) ?: pi
      am.setAlarmClock(AlarmManager.AlarmClockInfo(endAtMs, show), pi)
      "alarm_clock"
    } else {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAtMs, pi)
      "inexact"
    }
  }

  fun cancel(context: Context) {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    am.cancel(alarmIntent(context, "", ""))
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
  }

  fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(CHANNEL_ID, "Rest timer", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Tells you when your rest between sets is over"
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 400, 200, 400)
      lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
      setSound(
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build()
      )
    }
    nm.createNotificationChannel(channel)
  }

  private fun appIsInForeground(context: Context): Boolean {
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val me = am.runningAppProcesses?.firstOrNull { it.pid == Process.myPid() } ?: return false
    return me.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  fun fire(context: Context, title: String, body: String) {
    if (appIsInForeground(context)) {
      // The app is on screen: the rest chip already ends and buzzes, so just play the sound instead of a banner.
      try { RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))?.play() } catch (_: Exception) {}
      return
    }
    ensureChannel(context)
    val nmc = NotificationManagerCompat.from(context)
    if (!nmc.areNotificationsEnabled()) return
    var icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    if (icon == 0) icon = context.applicationInfo.icon
    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(icon)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .setVibrate(longArrayOf(0, 400, 200, 400))
      .setAutoCancel(true)
      .setColor(0xFF4D9FFF.toInt())
    openAppIntent(context)?.let { builder.setContentIntent(it) }
    try { nmc.notify(NOTIFICATION_ID, builder.build()) } catch (_: SecurityException) {}
  }

  fun isIgnoringBatteryOptimizations(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    return pm.isIgnoringBatteryOptimizations(context.packageName)
  }
}

class RestAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val title = intent.getStringExtra(RestAlarm.EXTRA_TITLE) ?: "Rest over"
    val body = intent.getStringExtra(RestAlarm.EXTRA_BODY) ?: "Time for your next set"
    RestAlarm.fire(context, title, body)
  }
}
