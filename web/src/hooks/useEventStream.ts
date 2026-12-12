import { useEffect, useState } from "react";
import type { FeedItem, Status } from "../types";

export function useEventStream(token: string, ready: boolean) {
  const [status, setStatus] = useState<Status>();
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const stream = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    let sequence = 0;
    stream.onerror = () => setOffline(true);
    stream.addEventListener("status", (event) => {
      setOffline(false);
      setStatus(JSON.parse((event as MessageEvent).data));
    });
    stream.onmessage = (event) => {
      const message = JSON.parse(event.data);
      const item: FeedItem = {
        key: ++sequence,
        platform: message.platform,
        author: message.author,
        text: message.text,
        privileged: Boolean(message.isPrivileged),
        at: Date.now(),
      };
      setFeed((list) => [...list, item].slice(-120));
    };
    return () => stream.close();
  }, [token, ready]);

  return { status, setStatus, feed, offline };
}
