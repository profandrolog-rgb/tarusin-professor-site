// Переключение Realtime (WebSocket) вслед за активным маршрутом.
// supabase-js фиксирует WS-адрес при создании клиента, поэтому при смене
// маршрута меняем endPoint клиента Realtime и закрываем текущее соединение
// без «ручного» disconnect: клиент сам переподключится и перезайдёт в каналы.

import { routeManager } from "./backendRouteManager";

type RealtimeLike = {
  endPoint: string;
  conn: { close: () => void; readyState?: number } | null;
  channels: unknown[];
  isConnected: () => boolean;
};

let realtime: RealtimeLike | null = null;

export const realtimeEndpoint = (base: string) =>
  `${base.replace(/^http/i, "ws")}/realtime/v1/websocket`;

export function applyRealtimeRoute(rt: RealtimeLike, base: string) {
  const next = realtimeEndpoint(base);
  if (rt.endPoint === next) return;
  rt.endPoint = next;
  if (rt.conn) {
    try { rt.conn.close(); } catch { /* ignore */ }
  }
}

/** Realtime считается исправным, если каналов нет или соединение открыто. */
export function isRealtimeHealthy(): boolean {
  if (!realtime) return true;
  return realtime.channels.length === 0 || realtime.isConnected();
}

export function installRealtimeFailover() {
  void import("@/integrations/supabase/client").then(({ supabase }) => {
    realtime = (supabase as unknown as { realtime: RealtimeLike }).realtime;
    if (!realtime) return;
    applyRealtimeRoute(realtime, routeManager.getActive());
    routeManager.onChange((base) => realtime && applyRealtimeRoute(realtime, base));
  }).catch(() => { /* Realtime остаётся на исходном адресе */ });
}
