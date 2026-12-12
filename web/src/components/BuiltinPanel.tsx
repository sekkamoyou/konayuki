import { Puzzle } from "lucide-react";
import type { Builtin } from "../types";
import { Empty, Panel, Switch } from "./shared";

export function BuiltinPanel({
  builtins,
  prefix,
  onToggle,
  busy,
}: {
  busy: boolean;
  builtins: Builtin[];
  prefix: string;
  onToggle: (builtin: Builtin) => void;
}) {
  return (
    <Panel icon={Puzzle} title="기본 명령어" count={builtins.length} collapsible defaultOpen={false}>
      {builtins.length === 0 ? (
        <Empty icon={Puzzle} title="기본 명령어 없음" />
      ) : (
        <div className="builtin-list">
          {builtins.map((builtin) => (
            <div className="builtin" key={builtin.name}>
              <div className="builtin-info">
                <b>
                  {prefix}
                  {builtin.name}
                </b>
                <small>
                  {builtin.description}
                  {(builtin.aliases ?? []).length > 0 && ` · 별칭: ${(builtin.aliases ?? []).join(", ")}`}
                </small>
              </div>
              <Switch
                disabled={busy}
                compact
                checked={builtin.enabled}
                onChange={() => onToggle(builtin)}
                label={`${builtin.name} 활성화`}
              />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
