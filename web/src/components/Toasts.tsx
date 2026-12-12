import { useCallback, useRef, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import type { Toast } from "../types";
import { Glyph } from "./shared";

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: "ok" | "error" = "ok") => {
    const id = (seq.current += 1);
    setToasts((list) => [...list, { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 2800);
  }, []);
  return { toasts, push };
}

export function Toasts({ toasts }: { toasts: Toast[] }) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className="toast" key={toast.id} data-kind={toast.kind}>
          <Glyph icon={toast.kind === "error" ? CircleAlert : CircleCheck} size={16} />
          {toast.text}
        </div>
      ))}
    </div>
  );
}
