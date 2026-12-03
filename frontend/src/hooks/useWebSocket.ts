import { useEffect, useRef, useState } from 'react';
import type { WsEvent } from '../types';

export type WsStatus = 'connecting' | 'open' | 'closed';

/**
 * Real-time sync with the backend (port 3030, proxied by Vite at /ws).
 * Reconnects automatically with exponential back-off.
 */
export function useWebSocket(onEvent: (e: WsEvent) => void): WsStatus {
  const [status, setStatus] = useState<WsStatus>('connecting');
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const url =
      import.meta.env.VITE_WS_URL ??
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

    const connect = () => {
      if (disposed) return;
      setStatus('connecting');
      ws = new WebSocket(url);
      ws.onopen = () => {
        retry = 0;
        setStatus('open');
      };
      ws.onmessage = (msg) => {
        try {
          handler.current(JSON.parse(msg.data as string) as WsEvent);
        } catch (err) {
          console.error('Bad WS message', err);
        }
      };
      ws.onclose = () => {
        setStatus('closed');
        if (disposed) return;
        const delay = Math.min(10_000, 500 * 2 ** retry++);
        timer = setTimeout(connect, delay);
      };
      ws.onerror = () => ws?.close();
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return status;
}
