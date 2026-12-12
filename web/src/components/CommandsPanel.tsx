import { useEffect, useRef, useState } from "react";
import { Check, Crown, Globe, Pencil, Plus, Timer, Trash2, X, Zap } from "lucide-react";
import { PLATFORMS, type CommandForm, type Custom, type Draft, type Platform } from "../types";
import { commandDraft } from "../dashboard";
import { BrandIcon, Empty, Glyph, Hint, META, Panel, Switch } from "./shared";

const EMPTY_DRAFT: CommandForm = {
  trigger: "",
  aliases: "",
  response: "",
  privilegedOnly: false,
  cooldownSec: 0,
  platforms: [],
};

export function CommandsPanel({
  commands,
  prefix,
  onSave,
  onToggle,
  onDelete,
  busy,
}: {
  commands: Custom[];
  prefix: string;
  onSave: (draft: Draft, id?: number) => Promise<boolean>;
  onToggle: (command: Custom) => void;
  onDelete: (command: Custom) => void;
  busy: boolean;
}) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<number>();
  // 추가폼은 기본으로 접어 둔다. 항상 펼쳐 두면 패널 높이의 대부분을 차지한다.
  const [formOpen, setFormOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const reset = () => {
    setDraft(EMPTY_DRAFT);
    setEditingId(undefined);
    setFormOpen(false);
  };
  const startEdit = (command: Custom) => {
    const { id, enabled: _enabled, aliases, ...rest } = command;
    setDraft({ ...rest, aliases: aliases.join(", ") });
    setEditingId(id);
    setFormOpen(true);
  };
  useEffect(() => {
    if (editingId !== undefined && !commands.some(({ id }) => id === editingId)) reset();
  }, [commands, editingId]);
  useEffect(() => {
    if (formOpen && editingId !== undefined) formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [editingId, formOpen]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next = commandDraft(draft, editingId, commands);
    if (!busy && next && (await onSave(next, editingId))) reset();
  };
  const togglePlatform = (platform: Platform) =>
    setDraft({
      ...draft,
      platforms: draft.platforms.includes(platform)
        ? draft.platforms.filter((value) => value !== platform)
        : [...draft.platforms, platform],
    });

  return (
    <Panel
      icon={Zap}
      title="커스텀 명령어"
      count={commands.length}
      tail={
        <button
          className={
            formOpen ? "btn btn-sm ny-button ny-button--sm ny-button--secondary" : "btn btn-sm ny-button ny-button--sm"
          }
          type="button"
          disabled={busy}
          onClick={() => (formOpen ? reset() : setFormOpen(true))}
        >
          <Glyph icon={formOpen ? X : Plus} size={15} />
          {formOpen ? "닫기" : "추가"}
        </button>
      }
    >
      {commands.length === 0 ? (
        <Empty icon={Zap} title="커스텀 명령어 없음" />
      ) : (
        <div className="cmd-list">
          {commands.map((command) => (
            <article className="cmd" key={command.id} data-off={!command.enabled}>
              <div className="cmd-main">
                <div className="trigger-row">
                  <code className="trigger">
                    {prefix}
                    {command.trigger}
                  </code>
                  {(command.aliases ?? []).map((alias) => (
                    <code className="trigger trigger-alias" key={alias}>
                      {prefix}
                      {alias}
                    </code>
                  ))}
                </div>
                <p className="cmd-response">{command.response}</p>
                <div className="tags">
                  {command.privilegedOnly && (
                    <span className="tag ny-badge">
                      <Glyph icon={Crown} size={12} />
                      방송자·모더레이터 전용
                    </span>
                  )}
                  {command.cooldownSec > 0 && (
                    <span className="tag ny-badge">
                      <Glyph icon={Timer} size={12} />
                      {command.cooldownSec}초
                    </span>
                  )}
                  {(command.platforms ?? []).length === 0 ? (
                    <span className="tag ny-badge">
                      <Glyph icon={Globe} size={12} />
                      전체
                    </span>
                  ) : (
                    (command.platforms ?? []).map((platform) => (
                      <span className="tag ny-badge" key={platform}>
                        <BrandIcon platform={platform} size={12} />
                        {META[platform].label}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div className="cmd-actions">
                <Switch
                  disabled={busy}
                  compact
                  checked={command.enabled}
                  onChange={() => onToggle(command)}
                  label={`${command.trigger} 활성화`}
                />
                <button
                  type="button"
                  disabled={busy}
                  className="btn-icon ny-button ny-button--icon"
                  onClick={() => startEdit(command)}
                  aria-label={`${command.trigger} 편집`}
                  title="편집"
                >
                  <Glyph icon={Pencil} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="btn-icon ny-button ny-button--icon ny-button--danger"
                  onClick={() => onDelete(command)}
                  aria-label={`${command.trigger} 삭제`}
                  title="삭제"
                >
                  <Glyph icon={Trash2} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {formOpen && (
        <form className="form" onSubmit={submit} ref={formRef}>
          <fieldset className="cmd-fields" disabled={busy}>
            <div className="form-grid">
              <label className="field ny-field">
                <span>트리거 (공백 없이)</span>
                <input
                  className="ny-input ny-input--mono"
                  required
                  pattern="\S+"
                  title="공백 없이 입력하세요."
                  value={draft.trigger}
                  placeholder="예: 날씨"
                  onChange={(event) => setDraft({ ...draft, trigger: event.target.value.trim() })}
                />
              </label>
              <label className="field ny-field">
                <span>별칭 (쉼표로 구분)</span>
                <input
                  className="ny-input ny-input--mono"
                  pattern="\s*[^,\s]*(?:\s*,\s*[^,\s]*)*\s*"
                  title="별칭에는 공백을 사용할 수 없습니다."
                  value={draft.aliases}
                  placeholder="예: 웨더, weather"
                  onChange={(event) => setDraft({ ...draft, aliases: event.target.value })}
                />
              </label>
              <label className="field ny-field">
                <span>쿨다운 (초)</span>
                <input
                  className="ny-input"
                  type="number"
                  min="0"
                  value={draft.cooldownSec}
                  onChange={(event) => setDraft({ ...draft, cooldownSec: Number(event.target.value) })}
                />
              </label>
            </div>

            <label className="field ny-field">
              <span>응답 · 변수: {"{author} {platform} {args} {channel}"}</span>
              <input
                className="ny-input"
                required
                pattern=".*\S.*"
                title="응답 내용을 입력하세요."
                value={draft.response}
                placeholder="{author}님 안녕하세요!"
                onChange={(event) => setDraft({ ...draft, response: event.target.value })}
              />
            </label>

            <div className="field ny-field">
              <span>
                동작 플랫폼
                <Hint label="동작 플랫폼 설명">
                  선택하지 않으면 <b>모든 플랫폼</b>에서 동작합니다.
                </Hint>
              </span>
              <div className="chips">
                {PLATFORMS.map((platform) => (
                  <button
                    type="button"
                    className="chip ny-chip"
                    key={platform}
                    aria-pressed={draft.platforms.includes(platform)}
                    onClick={() => togglePlatform(platform)}
                  >
                    <BrandIcon platform={platform} size={17} />
                    {META[platform].label}
                  </button>
                ))}
              </div>
            </div>

            <Switch
              checked={draft.privilegedOnly}
              onChange={(next) => setDraft({ ...draft, privilegedOnly: next })}
              icon={<Glyph icon={Crown} size={16} />}
              label="방송자·모더레이터 전용"
            />

            <div className="form-actions">
              <button className="btn ny-button" type="submit">
                <Glyph icon={editingId ? Check : Plus} />
                {editingId ? "변경 저장" : "명령어 추가"}
              </button>
              <button className="btn ny-button ny-button--secondary" type="button" onClick={reset}>
                <Glyph icon={X} />
                취소
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </Panel>
  );
}
