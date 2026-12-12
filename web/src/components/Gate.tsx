import { CircleAlert, Moon, Snowflake, Sun } from "lucide-react";
import { Glyph } from "./shared";

export function Gate({
  onSubmit,
  error,
  theme,
  toggleTheme,
}: {
  onSubmit: (token: string) => void;
  error?: string;
  theme: string;
  toggleTheme: () => void;
}) {
  return (
    <main className="gate">
      <div className="gate-card">
        <span className="brand-mark">
          <Glyph icon={Snowflake} size={26} />
        </span>
        <h1 className="ny-page-title">konayuki</h1>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(String(new FormData(event.currentTarget).get("token") ?? ""));
          }}
        >
          <label className="field ny-field">
            <span>대시보드 토큰</span>
            <input className="ny-input" name="token" type="password" placeholder="DASHBOARD_TOKEN" autoFocus required />
          </label>
          {error && (
            <div className="banner error" role="alert">
              <Glyph icon={CircleAlert} size={15} />
              <span>{error}</span>
            </div>
          )}
          <button className="btn ny-button" type="submit">
            접속
          </button>
        </form>
        <button className="btn ny-button ny-button--secondary" type="button" onClick={toggleTheme}>
          <Glyph icon={theme === "dark" ? Sun : Moon} size={17} />
          {theme === "dark" ? "라이트 모드" : "다크 모드"}
        </button>
      </div>
    </main>
  );
}
