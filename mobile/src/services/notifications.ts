import { Platform } from 'react-native';

type HandlerModule = {
  setNotificationHandler?: (handler: {
    handleNotification: () => Promise<{
      shouldShowAlert: boolean;
      shouldPlaySound: boolean;
      shouldSetBadge: boolean;
      shouldShowBanner: boolean;
      shouldShowList: boolean;
    }>;
  }) => void;
};

type PermissionsModule = {
  getPermissionsAsync?: () => Promise<{ status: string }>;
  requestPermissionsAsync?: () => Promise<{ status: string }>;
};

type ChannelModule = {
  setNotificationChannelAsync?: (
    channelId: string,
    channel: Record<string, unknown>
  ) => Promise<unknown>;
};

type SchedulerModule = {
  scheduleNotificationAsync?: (input: Record<string, unknown>) => Promise<string>;
};

function safeRequire<T>(loader: () => T): T | null {
  try {
    return loader();
  } catch {
    return null;
  }
}

const handlerMod = safeRequire<HandlerModule>(() =>
  require('expo-notifications/build/NotificationsHandler')
);
const permissionsMod = safeRequire<PermissionsModule>(() =>
  require('expo-notifications/build/NotificationPermissions')
);
const channelMod = safeRequire<ChannelModule>(() =>
  require('expo-notifications/build/setNotificationChannelAsync')
);
const schedulerMod = safeRequire<SchedulerModule>(() =>
  require('expo-notifications/build/scheduleNotificationAsync')
);

try {
  handlerMod?.setNotificationHandler?.({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch {
  // Ignore foreground handler setup if unavailable in current Expo Go runtime
}

export async function initializeNotifications(): Promise<string | null> {
  try {
    if (Platform.OS === 'android' && channelMod?.setNotificationChannelAsync) {
      await channelMod.setNotificationChannelAsync('reminders', {
        name: 'Sync AI Reminders',
        importance: 4, // AndroidImportance.HIGH
        vibrationPattern: [0, 250, 250, 250],
      });
    }

    if (!permissionsMod?.getPermissionsAsync || !permissionsMod?.requestPermissionsAsync) {
      return null;
    }

    const { status: existingStatus } = await permissionsMod.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await permissionsMod.requestPermissionsAsync();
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
  try {
    if (!schedulerMod?.scheduleNotificationAsync) return;
    const targetMs = new Date(remindAtIso).getTime();
    const diffSeconds = Math.max(5, Math.floor((targetMs - Date.now()) / 1000));

    await schedulerMod.scheduleNotificationAsync({
      content: {
        title: 'Sync AI Reminder',
        body: title,
        sound: true,
      },
      trigger: {
        type: 'timeInterval',
        seconds: diffSeconds,
        repeats: false,
      },
    });
  } catch {
    // Graceful no-op if local notification scheduling is unavailable in Expo Go
  }
}
