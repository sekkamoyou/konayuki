import { useState } from "react";
import { Check, Eye, Play, Settings as SettingsIcon } from "lucide-react";
import { PLATFORMS, type Settings } from "../types";
import { BrandIcon, Glyph, Hint, META, Panel, Switch } from "./shared";

export function SettingsPanel({ saved, onSave }: { saved: Settings; onSave: (next: Settings) => Promise<boolean> }) {
  const [draft, setDraft] = useState<Settings>();
  const [saving, setSaving] = useState(false);
  const settings = draft ?? saved;
  const invalidPrefix = !settings.prefix || /^\s/.test(settings.prefix);
  async function save() {
    setSaving(true);
    try {
      if (await onSave(settings)) setDraft(undefined);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Panel icon={SettingsIcon} title="설정" collapsible defaultOpen={false}>
      <label className="field ny-field" style={{ maxWidth: 220 }}>
        <span>명령어 접두사</span>
        <input
          className="ny-input ny-input--mono"
          value={settings.prefix}
          maxLength={10}
          disabled={saving}
          aria-invalid={invalidPrefix}
          onChange={(event) => setDraft({ ...settings, prefix: event.target.value })}
        />
        {invalidPrefix && <small role="alert">접두사를 입력하세요. 공백으로 시작할 수 없습니다.</small>}
      </label>

      <div className="field ny-field">
        <span>플랫폼 활성화 · 다음 시작 또는 재연결 시 적용</span>
        {PLATFORMS.map((platform) => (
          <Switch
            disabled={saving}
            key={platform}
            checked={settings.platformEnabled[platform]}
            onChange={(next) =>
              setDraft({
                ...settings,
                platformEnabled: { ...settings.platformEnabled, [platform]: next },
              })
            }
            icon={<BrandIcon platform={platform} size={16} />}
            label={META[platform].label}
          />
        ))}
      </div>

      {/* 스위치 라벨 안에 버튼을 두면 클릭이 토글로 새므로 Hint 는 라벨 밖에 둔다 */}
      <div className="switch-row">
        <Switch
          disabled={saving}
          checked={settings.youtubePollingEnabled}
          onChange={(next) => setDraft({ ...settings, youtubePollingEnabled: next })}
          icon={<Glyph icon={Play} size={16} />}
          label="YouTube 수신"
          note="저장 후 즉시 적용"
        />
        <Hint label="YouTube 수신 동작과 쿼터 설명">
          1분마다 방송을 확인합니다. 기본 20초 간격으로 채팅을 읽으면 방송별로 시간당 약 900 units를 사용합니다.
          수신을 끄면 방송 확인과 채팅 조회가 중단됩니다.
        </Hint>
      </div>

      <div className="switch-row">
        <Switch
          disabled={saving}
          checked={settings.viewerCountEnabled}
          onChange={(next) => setDraft({ ...settings, viewerCountEnabled: next })}
          label="동시 시청자 수 표시"
          icon={<Glyph icon={Eye} size={16} />}
        />
        <Hint label="시청자 수와 쿼터 설명">
          CHZZK는 채팅 수신 시, Twitch와 YouTube는 1분마다 갱신합니다.
          YouTube는 방송 중 조회당 약 1 unit을 추가로 사용합니다.
        </Hint>
      </div>

      <div className="form-actions">
        <button className="btn ny-button" onClick={() => void save()} disabled={saving || invalidPrefix || !draft}>
          <Glyph icon={Check} />
          {saving ? "저장 중…" : "설정 저장"}
        </button>
        {draft && (
          <button className="btn ny-button ny-button--secondary" disabled={saving} onClick={() => setDraft(undefined)}>
            변경 취소
          </button>
        )}
      </div>
    </Panel>
  );
}
