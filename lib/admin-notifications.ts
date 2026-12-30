export interface AdminNotificationCounts {
  unreadForms: number;
  pendingComments: number;
  securityAlerts: number | null;
}

export const notificationCountsChanged = "contentflow:notification-counts-changed";

export function refreshNotificationCounts() {
  window.dispatchEvent(new Event(notificationCountsChanged));
}
