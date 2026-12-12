import { createRoot } from "react-dom/client";
import { App } from "./App";
import "pretendard-jp/dist/web/variable/pretendardvariable-jp-dynamic-subset.css";
import "./neyuki/tokens.css";
import "./neyuki/type.css";
import "./neyuki/primitives.css";
import "./style.css";
import "./tools.css";

createRoot(document.getElementById("root")!).render(<App />);

// 설치형 앱으로 쓰기 위한 서비스워커 등록. 실패해도 대시보드 동작에는 영향이 없다.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
