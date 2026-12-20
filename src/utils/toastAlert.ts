export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

export interface LowStockAlertMeta {
  type: 'LOW_STOCK';
  restaurantId: string;
  items: Array<{ id: string; stock: number }>;
}

export interface DashboardAlertEventDetail {
  id: string;
  message: string;
  variant: AlertVariant;
  durationMs: number;
  alertKey?: string;
  meta?: LowStockAlertMeta;
}

export const DASHBOARD_ALERT_EVENT = 'tabletapy_dashboard_alert';
export const DASHBOARD_ALERT_DISMISS_EVENT = 'tabletapy_dashboard_alert_dismiss';
export const LOW_STOCK_DISMISSED_PREFIX = 'tabletapy_low_stock_dismissed_';

function inferAlertVariant(message: string): AlertVariant {
  const lower = message.toLowerCase();
  if (
    lower.includes('error') ||
    lower.includes('failed') ||
    lower.includes('❌') ||
    lower.includes('cannot') ||
    lower.includes('short:')
  ) {
    return 'error';
  }
  if (
    lower.includes('⚠️') ||
    lower.includes('warning') ||
    lower.includes('please ') ||
    lower.includes('must ') ||
    lower.includes('enter ') ||
    lower.includes('at least') ||
    lower.includes('deferred') ||
    lower.includes('offline') ||
    lower.includes('queued')
  ) {
    return 'warning';
  }
  if (
    lower.includes('✅') ||
    lower.includes('saved') ||
    lower.includes('collected') ||
    lower.includes('settled') ||
    lower.includes('free') ||
    lower.includes('updated') ||
    lower.includes('added') ||
    lower.includes('recorded') ||
    lower.includes('copied') ||
    lower.includes('sent') ||
    lower.includes('handed over') ||
    lower.includes('cleared')
  ) {
    return 'success';
  }
  return 'info';
}

export function showDashboardAlert(
  message: string,
  variant?: AlertVariant,
  durationMs?: number,
  options?: { alertKey?: string; meta?: LowStockAlertMeta }
): void {
  if (typeof window === 'undefined' || !message) return;
  const resolvedVariant = variant || inferAlertVariant(message);
  const resolvedDuration =
    durationMs !== undefined
      ? durationMs
      : resolvedVariant === 'error' || resolvedVariant === 'warning'
        ? 6500
        : 4000;

  window.dispatchEvent(
    new CustomEvent<DashboardAlertEventDetail>(DASHBOARD_ALERT_EVENT, {
      detail: {
        id: options?.alertKey || `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        alertKey: options?.alertKey,
        message,
        variant: resolvedVariant,
        durationMs: resolvedDuration,
        meta: options?.meta,
      },
    })
  );
}

export function dismissDashboardAlertByKey(alertKey: string): void {
  if (typeof window === 'undefined' || !alertKey) return;
  window.dispatchEvent(
    new CustomEvent<{ alertKey: string }>(DASHBOARD_ALERT_DISMISS_EVENT, {
      detail: { alertKey },
    })
  );
}
