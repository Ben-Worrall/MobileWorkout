import { Platform, AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import RestAlarm from '../modules/rest-alarm';

const CHANNEL_ID = 'rest-timer';
const REMINDER_CHANNEL_ID = 'reminders';
const REST_ID = 'rest-end';
const WEIGH_IN_ID = 'weigh-in';
let configured = false;

// Safe to call repeatedly. Creates the channels and decides how to present a notification that fires while the app is open.
export async function configureNotifications() {
  if (configured || Platform.OS !== 'android') return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      // In the foreground the app already shows it (rest chip / weigh-in prompt), so skip the banner.
      shouldShowAlert: AppState.currentState !== 'active',
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Rest timer',
    description: 'Tells you when your rest between sets is over',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 400, 200, 400],
    sound: 'default',
    enableVibrate: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
    name: 'Reminders',
    description: 'Sunday weigh-in reminder',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

export async function ensureNotificationPermission() {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (current.canAskAgain === false) return false;
    const asked = await Notifications.requestPermissionsAsync();
    return !!asked.granted;
  } catch {
    return false;
  }
}

// ── Rest timer ─────────────────────────────────────────────────────
// Prefers the native alarm-clock alarm (on time even in Doze / battery saver). The expo-notifications path is only a
// fallback for builds without the native module.

export async function cancelRestNotification() {
  try {
    if (RestAlarm) RestAlarm.cancel();
    await Notifications.cancelScheduledNotificationAsync(REST_ID);
  } catch {}
}

export async function scheduleRestEnd(endAtMs, exerciseName) {
  if (Platform.OS !== 'android') return;
  const title = 'Rest over';
  const body = exerciseName ? `Time for your next set of ${exerciseName}` : 'Time for your next set';
  try {
    await configureNotifications();
    await cancelRestNotification();
    if (endAtMs - Date.now() < 1000) return;
    if (RestAlarm) {
      RestAlarm.schedule(endAtMs, title, body);
      return;
    }
    await Notifications.scheduleNotificationAsync({
      identifier: REST_ID,
      content: { title, body, sound: 'default', priority: Notifications.AndroidNotificationPriority.HIGH },
      trigger: { date: new Date(endAtMs), channelId: CHANNEL_ID },
    });
  } catch (e) {
    console.warn('[notifications] schedule failed:', e && e.message);
  }
}

// Battery optimisation can still delay alarms on some phones (Samsung/Xiaomi "sleeping apps").
export function batteryOptimisationStatus() {
  if (!RestAlarm) return { supported: false, exempt: true };
  try {
    return { supported: true, exempt: !!RestAlarm.isIgnoringBatteryOptimizations() };
  } catch {
    return { supported: false, exempt: true };
  }
}

export function requestBatteryExemption() {
  try { if (RestAlarm) RestAlarm.requestIgnoreBatteryOptimizations(); } catch {}
}

// ── Weigh-in reminder ──────────────────────────────────────────────
// One reminder at 9:00 on `whenMs` (a timestamp). Replaces any earlier one; pass null to just cancel.
export async function scheduleWeighInReminder(whenMs) {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.cancelScheduledNotificationAsync(WEIGH_IN_ID);
    if (!whenMs || whenMs <= Date.now()) return;
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    await configureNotifications();
    await Notifications.scheduleNotificationAsync({
      identifier: WEIGH_IN_ID,
      content: { title: 'Sunday weigh-in', body: 'Step on the scale and log your weight in Gym Note.' },
      trigger: { date: new Date(whenMs), channelId: REMINDER_CHANNEL_ID },
    });
  } catch (e) {
    console.warn('[notifications] weigh-in reminder failed:', e && e.message);
  }
}
