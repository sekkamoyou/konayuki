import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, Download, FileArchive, FlaskConical, Trash2, Upload } from "lucide-react";
import { Glyph, META, Panel, Switch } from "./components/shared";
import { PLATFORMS, type Api, type Notify, type Platform, type Settings, type Status } from "./types";

interface Props {
  api: Api;
  notify: Notify;
  refresh(): Promise<void>;
  settings: Settings;
  status: Status;
}

type Actions = Pick<Props, "api" | "notify">;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function ToolsPanel(props: Props) {
  return <>
    <Panel icon={FlaskConical} title="명령어 테스트" collapsible defaultOpen={false}>
      <Preview {...props} />
    </Panel>
    <Panel icon={CalendarClock} title="예약 메시지" collapsible defaultOpen={false}>
      <Schedules {...props} />
    </Panel>
    <Panel icon={FileArchive} title="백업 및 복원" collapsible defaultOpen={false}>
      <Backup {...props} />
    </Panel>
  </>;
}

function Preview({ api, notify, settings }: Actions & Pick<Props, "settings">) {
  const [privileged, setPrivileged] = useState(false);
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setOutput("");
    try {
      const result = await api("/preview", { method: "POST", body: JSON.stringify({ ...fields, isPrivileged: privileged }) }) as { replies: string[] };
      setOutput(result.replies.join("\n") || "응답 없음 · 접두사, 활성 상태, 권한과 플랫폼을 확인하세요.");
    } catch (error) { notify(errorText(error), "error"); }
    finally { setBusy(false); }
  };
  return <form className="tool-form" onSubmit={submit} onChange={() => setOutput("")}>
    <p className="hint">실제 채팅 미전송 · 쿨다운 미적용</p>
    <label className="field ny-field"><span>채팅 입력</span>
      <input className="ny-input" name="text" placeholder={settings.prefix + "hello"} required />
    </label>
    <div className="tool-pair">
      <label className="field ny-field"><span>플랫폼</span>
        <select className="ny-input" name="platform">{PLATFORMS.map((p) => <option key={p} value={p}>{META[p].label}</option>)}</select>
      </label>
      <label className="field ny-field"><span>작성자</span><input className="ny-input" name="author" defaultValue="시청자" required /></label>
    </div>
    <label className="field ny-field"><span>채널 ID</span><input className="ny-input" name="channelId" defaultValue="test" required /></label>
    <Switch label="방송자·모더레이터 권한" checked={privileged} onChange={setPrivileged} />
    <button className="btn ny-button" disabled={busy}>응답 확인</button>
    {output && <output className="tool-result">{output}</output>}
  </form>;
}

interface Target { platform: Platform; channelId: string; label: string }
interface Schedule extends Target { id: number; message: string; nextAt: number | null; intervalMinutes: number; lastResult: string | null }
interface ScheduleData { schedules: Schedule[]; targets: Target[] }
const keyOf = (target: Target) => target.platform + "/" + target.channelId;

function Schedules({ api, notify, status }: Actions & Pick<Props, "status">) {
  const [data, setData] = useState<ScheduleData>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const value = await api("/schedules") as ScheduleData;
      if (id === request.current) setData(value);
    } catch (error) { if (id === request.current) notify(errorText(error), "error"); }
  }, [api, notify]);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 15000);
    return () => { clearInterval(timer); request.current++; };
  }, [load]);
  const target = data?.targets.find((t) => keyOf(t) === key);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const nextAt = new Date(String(fields.get("time"))).getTime();
    if (!(nextAt > Date.now())) { notify("현재 시각 이후로 설정하세요.", "error"); return; }
    const intervalMinutes = Number(fields.get("interval"));
    const message = String(fields.get("message")).trim();
    const when = new Date(nextAt).toLocaleString("ko-KR");
    const frequency = intervalMinutes ? `${intervalMinutes}분마다` : "한 번";
    if (!confirm(`메시지 전송을 예약하시겠습니까?\n${target.label} · ${when} · ${frequency}\n\n${message}`)) return;
    setBusy(true);
    try {
      await api("/schedules", { method: "POST", body: JSON.stringify({ ...target, message, nextAt, intervalMinutes }) });
      form.reset();
      setKey("");
      notify("예약 등록 완료");
      await load();
    } catch (error) { notify(errorText(error), "error"); }
    finally { setBusy(false); }
  };
  const remove = async (id: number) => {
    if (!confirm("예약을 삭제하시겠습니까? 이미 전송 중인 메시지는 취소할 수 없습니다.")) return;
    try { await api("/schedules/" + id, { method: "DELETE" }); await load(); }
    catch (error) { notify(errorText(error), "error"); }
  };
  if (!data) return <span className="hint">예약 불러오는 중…</span>;
  return <>
    {data.schedules.map((item) => <article key={item.id} className="tool-result">
      <div className="tool-heading"><strong>{item.label}</strong>
        <button className="btn-icon ny-button ny-button--icon ny-button--danger" aria-label={item.label + " 예약 삭제"} onClick={() => void remove(item.id)}><Glyph icon={Trash2} /></button>
      </div>
      <div>{item.message}</div>
      <small className="hint">{item.nextAt ? new Date(item.nextAt).toLocaleString("ko-KR") : "종료"} · {item.intervalMinutes ? item.intervalMinutes + "분마다" : "한 번"}{item.lastResult && " · " + item.lastResult}</small>
    </article>)}
    {!data.targets.length ? <p className="hint">예약 가능한 채팅방 없음 · YouTube는 수신 중인 방송만 표시</p> :
      <form className="tool-form" onSubmit={submit}>
        <label className="field ny-field"><span>채팅방</span>
          <select className="ny-input" required value={target ? key : ""} onChange={(e) => setKey(e.target.value)}>
            <option value="">채팅방 선택</option>
            {data.targets.map((t) => <option key={keyOf(t)} value={keyOf(t)}>{t.label}</option>)}
          </select>
        </label>
        <label className="field ny-field"><span>메시지</span><input name="message" className="ny-input" maxLength={200} required /></label>
        <label className="field ny-field"><span>첫 전송 시각 (현지 시간)</span><input name="time" className="ny-input" type="datetime-local" required /></label>
        <label className="field ny-field"><span>반복 간격 (분) · 0이면 한 번만 전송</span><input name="interval" className="ny-input" type="number" min={0} max={525600} defaultValue={0} required /></label>
        <p className="hint">Twitch와 CHZZK는 방송 중이 아니어도 연결된 채팅방에 전송합니다. 놓친 예약은 재전송하지 않습니다.</p>
        {target && (!status.active || status.platforms[target.platform].state !== "connected") && <p className="hint">전송 불가 · 예약 시각 전에 봇과 채팅방 연결을 확인하세요.</p>}
        <button className="btn ny-button" disabled={busy || !target}>예약 등록</button>
      </form>}
  </>;
}

function Backup({ api, notify, refresh }: Actions & Pick<Props, "refresh">) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const download = async () => {
    try {
      const backup = await api("/backup");
      const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      if (blob.size > 5 * 1024 * 1024) throw new Error("백업 용량 초과 (최대 5 MiB)");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "konayuki-" + new Date().toISOString().slice(0, 10) + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { notify(errorText(error), "error"); }
  };
  const restore = async (source: File) => {
    setBusy(true);
    try {
      if (source.size > 5 * 1024 * 1024) throw new Error("5 MiB 이하의 백업 파일을 선택하세요.");
      const backup = JSON.parse(await source.text());
      if (backup?.version !== 1 || !Array.isArray(backup.custom)) throw new Error("Konayuki 백업 파일을 선택하세요.");
      if (!confirm(`${source.name}의 커스텀 명령어 ${backup.custom.length}개와 기본 명령어 상태, 설정으로 교체하시겠습니까?\n기존 명령어와 저장하지 않은 변경사항은 삭제됩니다.`)) return;
      await api("/backup", { method: "PUT", body: JSON.stringify(backup) });
      await refresh();
      notify("복원 완료");
    } catch (error) { notify(error instanceof SyntaxError ? "JSON 파일 읽기 실패" : errorText(error), "error"); }
    finally { setBusy(false); }
  };
  return <>
    <p className="hint">명령어 및 설정 백업(JSON) · 계정 정보, 토큰, 예약 메시지, 사용량 제외</p>
    <div className="form-actions">
      <button type="button" className="btn ny-button" disabled={busy} onClick={() => void download()}><Glyph icon={Download} />백업 저장</button>
      <button type="button" className="btn ny-button ny-button--secondary" disabled={busy} onClick={() => file.current?.click()}><Glyph icon={Upload} />파일 복원</button>
      <input hidden ref={file} type="file" accept=".json,application/json" onChange={(event) => {
        const selected = event.target.files?.[0];
        event.target.value = "";
        if (selected) void restore(selected);
      }} />
    </div>
  </>;
}
