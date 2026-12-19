import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function initializeNotifications(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('reminders', {
        name: 'TaskPilot Reminders',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
      });
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      return null;
    }

    return 'local-notifications-enabled';
  } catch {
    return null;
  }
}

export async function scheduleLocalReminderNotification(
  title: string,
  remindAtIso: string
): Promise<void> {
  const targetMs = new Date(remindAtIso).getTime();
  const diffSeconds = Math.max(5, Math.floor((targetMs - Date.now()) / 1000));

  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'TaskPilot Reminder',
      body: title,
      sound: true,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: diffSeconds,
      repeats: false,
    },
  });
}
