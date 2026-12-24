import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { PortForwardRuleSummary } from "@netcatty/plugin-sdk";
import {
  PortForwardGroupEngine,
  type GroupBatchRunSummary,
  type ReconciledGroup,
  type ReconciledMember,
} from "./engine";

export const TUNNEL_SQUADS_VIEW_CSS = `
.tunnel-squads {
  display: flex;
  gap: 16px;
  height: 100%;
  min-height: 0;
  padding: 16px;
  overflow: hidden;
  box-sizing: border-box;
  color: hsl(var(--foreground));
  background: hsl(var(--background));
  font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.tunnel-squads *, .tunnel-squads *::before, .tunnel-squads *::after { box-sizing: border-box; }
.tunnel-squads__sidebar {
  flex: none;
  width: 280px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding-right: 16px;
  border-right: 1px solid hsl(var(--border));
}
.tunnel-squads__title { margin: 0; font-size: 15px; font-weight: 600; }
.tunnel-squads__create { display: flex; gap: 6px; }
.tunnel-squads__groups {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow: auto;
}
.tunnel-squads__group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.tunnel-squads__group:hover { background: hsl(var(--muted)); }
.tunnel-squads__group--active {
  background: hsl(var(--muted));
  box-shadow: inset 2px 0 0 hsl(var(--primary));
}
.tunnel-squads__group-name { font-weight: 600; overflow-wrap: anywhere; }
.tunnel-squads__group-meta { font-size: 12px; color: hsl(var(--muted-foreground)); }
.tunnel-squads__hint { font-size: 12px; color: hsl(var(--muted-foreground)); }
.tunnel-squads button {
  flex: none;
  padding: 5px 10px;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  background: hsl(var(--muted));
  color: hsl(var(--foreground));
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.tunnel-squads button:hover:not(:disabled) { border-color: hsl(var(--primary)); }
.tunnel-squads button:disabled { opacity: 0.5; cursor: default; }
.tunnel-squads button.tunnel-squads__primary {
  background: hsl(var(--primary));
  border-color: hsl(var(--primary));
  color: hsl(var(--primary-foreground));
}
.tunnel-squads input, .tunnel-squads select {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
  font: inherit;
}
.tunnel-squads__main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: hidden;
}
.tunnel-squads__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.tunnel-squads__heading { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.tunnel-squads__heading h2 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
.tunnel-squads__rename { display: flex; align-items: center; gap: 6px; max-width: 420px; }
.tunnel-squads__meta { font-size: 12px; color: hsl(var(--muted-foreground)); }
.tunnel-squads__actions { display: flex; gap: 8px; flex: none; margin-right: 40px; }
.tunnel-squads__error {
  padding: 8px 10px;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  background: hsl(var(--muted));
}
.tunnel-squads__empty { padding: 24px 0; color: hsl(var(--muted-foreground)); }
.tunnel-squads__add { display: flex; gap: 8px; }
.tunnel-squads__table-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid hsl(var(--border));
  border-radius: 8px;
}
.tunnel-squads table { width: 100%; border-collapse: collapse; }
.tunnel-squads th, .tunnel-squads td {
  padding: 7px 10px;
  text-align: left;
  vertical-align: middle;
  border-bottom: 1px solid hsl(var(--border));
}
.tunnel-squads th {
  font-size: 12px;
  font-weight: 600;
  color: hsl(var(--muted-foreground));
}
.tunnel-squads tbody tr:last-child td { border-bottom: 0; }
.tunnel-squads__index { width: 32px; color: hsl(var(--muted-foreground)); }
.tunnel-squads__endpoint {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.tunnel-squads__state { white-space: nowrap; }
.tunnel-squads__missing { color: hsl(var(--muted-foreground)); }
.tunnel-squads__row-actions { display: flex; gap: 4px; }
.tunnel-squads__empty-cell { color: hsl(var(--muted-foreground)); }
.tunnel-squads__footer { font-size: 12px; color: hsl(var(--muted-foreground)); }

`.trim();

function formatRuleOption(rule: PortForwardRuleSummary): string {
  const target = rule.remoteHost
    ? `${rule.remoteHost}${rule.remotePort !== undefined ? `:${rule.remotePort}` : ""}`
    : rule.type === "dynamic" ? "SOCKS" : "-";
  return `${rule.label || rule.id} · ${rule.localPort} → ${target}`;
}

function formatEndpoint(member: ReconciledMember): string {
  const localPort = member.snapshot.localPort ?? "-";
  const remoteHost = member.snapshot.remoteHost ?? "-";
  const remotePort = member.snapshot.remotePort ?? "-";
  return `${localPort} → ${remoteHost}:${remotePort}`;
}

function describeMemberState(member: ReconciledMember): string {
  if (!member.exists) return "规则已删除";
  switch (member.status) {
    case "active": return "运行中";
    case "connecting": return "连接中";
    case "error": return "异常";
    default: return "已停止";
  }
}

export function createTunnelSquadsView(engine: PortForwardGroupEngine) {
  return function TunnelSquadsPanel() {
    const [groups, setGroups] = useState<ReconciledGroup[]>([]);
    const [allRules, setAllRules] = useState<PortForwardRuleSummary[]>([]);
    const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
    const [newGroupName, setNewGroupName] = useState("");
    const [selectedRuleToAdd, setSelectedRuleToAdd] = useState("");
    const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState("");
    const [lastSummary, setLastSummary] = useState<GroupBatchRunSummary | null>(null);
    const [errorText, setErrorText] = useState<string | null>(null);

    const refresh = useCallback(async () => {
      try {
        const [{ groups: nextGroups, allHostRules }, summary] = await Promise.all([
          engine.listReconciledGroups(),
          engine.getLastRunSummary(),
        ]);
        setGroups(nextGroups);
        setAllRules(allHostRules);
        setLastSummary(summary);
        setSelectedGroupId((previous) => {
          if (previous && nextGroups.some((group) => group.id === previous)) return previous;
          return nextGroups[0]?.id ?? null;
        });
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : String(error));
      }
    }, []);

    useEffect(() => {
      void refresh();
      return engine.subscribe(() => {
        void refresh();
      });
    }, [refresh]);

    useEffect(() => {
      setSelectedRuleToAdd("");
      setEditingGroupId(null);
      setRenameDraft("");
    }, [selectedGroupId]);

    const runAction = useCallback(async (action: () => Promise<void>) => {
      setErrorText(null);
      try {
        await action();
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : String(error));
      }
    }, []);

    const activeGroup = groups.find((group) => group.id === selectedGroupId) ?? null;
    const activePhase = activeGroup ? engine.getPhase(activeGroup.id) : { phase: "IDLE" as const };
    const isBusy = activePhase.phase === "RUNNING" || activePhase.phase === "CONFIRMING";

    const availableRules = activeGroup
      ? allRules.filter((rule) => !activeGroup.members.some((member) => member.ruleId === rule.id))
      : [];

    const handleCreateGroup = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!newGroupName.trim()) return;
      void runAction(async () => {
        const created = await engine.createGroup(newGroupName);
        setNewGroupName("");
        setSelectedGroupId(created.id);
      });
    };

    const handleAddMember = () => {
      if (!activeGroup || !selectedRuleToAdd) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.addMember(groupId, selectedRuleToAdd);
        setSelectedRuleToAdd("");
      });
    };

    const handleBatch = (action: "start" | "stop") => {
      if (!activeGroup) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.runBatch(groupId, action);
      });
    };

    const handleStartRename = () => {
      if (!activeGroup) return;
      setEditingGroupId(activeGroup.id);
      setRenameDraft(activeGroup.name);
      setErrorText(null);
    };

    const handleCancelRename = () => {
      setEditingGroupId(null);
      setRenameDraft("");
    };

    const handleRenameGroup = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!activeGroup) return;
      const trimmed = renameDraft.trim();
      if (!trimmed) return;
      if (trimmed === activeGroup.name) {
        handleCancelRename();
        return;
      }
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.renameGroup(groupId, trimmed);
        setEditingGroupId(null);
        setRenameDraft("");
      });
    };

    const handleDeleteGroup = () => {
      if (!activeGroup) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.deleteGroup(groupId);
      });
    };

    const handleMove = (member: ReconciledMember, delta: number) => {
      if (!activeGroup) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.moveMemberByDelta(groupId, member.ruleId, delta);
      });
    };

    const handleRemove = (member: ReconciledMember) => {
      if (!activeGroup) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.removeMember(groupId, member.ruleId);
      });
    };

    return (
      <div className="tunnel-squads">
        <aside className="tunnel-squads__sidebar">
          <h3 className="tunnel-squads__title">隧道编组</h3>
          <form className="tunnel-squads__create" onSubmit={handleCreateGroup}>
            <input
              value={newGroupName}
              onChange={(event) => setNewGroupName(event.target.value)}
              placeholder="新建分组名称"
              aria-label="新建分组名称"
            />
            <button type="submit" disabled={!newGroupName.trim()}>创建</button>
          </form>
          {groups.length === 0 ? (
            <div className="tunnel-squads__hint">还没有分组</div>
          ) : (
            <ul className="tunnel-squads__groups">
              {groups.map((group) => (
                <li key={group.id}>
                  <button
                    type="button"
                    className={`tunnel-squads__group${group.id === activeGroup?.id ? " tunnel-squads__group--active" : ""}`}
                    onClick={() => setSelectedGroupId(group.id)}
                  >
                    <span className="tunnel-squads__group-name">{group.name}</span>
                    <span className="tunnel-squads__group-meta">
                      运行中 {group.runningCount} / {group.totalExistingCount}
                      {group.missingCount > 0 ? ` · 缺失 ${group.missingCount}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <main className="tunnel-squads__main">
          {errorText && <div className="tunnel-squads__error" role="alert">{errorText}</div>}

          {!activeGroup ? (
            <div className="tunnel-squads__empty">在左侧创建或选择一个隧道编组。</div>
          ) : (
            <>
              <header className="tunnel-squads__header">
                <div className="tunnel-squads__heading">
                  {editingGroupId === activeGroup.id ? (
                    <form className="tunnel-squads__rename" onSubmit={handleRenameGroup}>
                      <input
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") handleCancelRename();
                        }}
                        placeholder="分组名称"
                        aria-label="修改分组名称"
                        autoFocus
                      />
                      <button type="submit" className="tunnel-squads__primary" disabled={!renameDraft.trim() || isBusy}>
                        保存
                      </button>
                      <button type="button" onClick={handleCancelRename}>
                        取消
                      </button>
                    </form>
                  ) : (
                    <h2>{activeGroup.name}</h2>
                  )}
                  <span className="tunnel-squads__meta">
                    运行中 {activeGroup.runningCount} / {activeGroup.totalExistingCount}
                    {activeGroup.missingCount > 0 ? ` · 缺失 ${activeGroup.missingCount}` : ""}
                  </span>
                </div>
                <div className="tunnel-squads__actions">
                  <button
                    type="button"
                    className="tunnel-squads__primary"
                    disabled={isBusy}
                    onClick={() => handleBatch("start")}
                  >
                    全部启动
                  </button>
                  <button type="button" disabled={isBusy} onClick={() => handleBatch("stop")}>
                    全部停止
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || editingGroupId === activeGroup.id}
                    onClick={handleStartRename}
                  >
                    重命名
                  </button>
                  <button type="button" disabled={isBusy} onClick={handleDeleteGroup}>
                    删除分组
                  </button>
                </div>
              </header>

              <div className="tunnel-squads__add">
                <select
                  value={selectedRuleToAdd}
                  onChange={(event) => setSelectedRuleToAdd(event.target.value)}
                  disabled={availableRules.length === 0 || isBusy}
                  aria-label="选择端口转发规则"
                >
                  <option value="">
                    {availableRules.length === 0 ? "没有可加入的端口转发规则" : "选择要加入分组的端口转发规则"}
                  </option>
                  {availableRules.map((rule) => (
                    <option key={rule.id} value={rule.id}>{formatRuleOption(rule)}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedRuleToAdd || isBusy}
                  onClick={handleAddMember}
                >
                  加入分组
                </button>
              </div>

              <div className="tunnel-squads__table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>规则</th>
                      <th>端点</th>
                      <th>状态</th>
                      <th>排序</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeGroup.reconciledMembers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="tunnel-squads__empty-cell">尚未加入任何规则</td>
                      </tr>
                    ) : activeGroup.reconciledMembers.map((member, index) => (
                      <tr key={member.ruleId}>
                        <td className="tunnel-squads__index">{index + 1}</td>
                        <td>{member.snapshot.label || member.ruleId}</td>
                        <td className="tunnel-squads__endpoint">{formatEndpoint(member)}</td>
                        <td className={`tunnel-squads__state${member.exists ? "" : " tunnel-squads__missing"}`}>
                          {describeMemberState(member)}
                        </td>
                        <td>
                          <div className="tunnel-squads__row-actions">
                            <button
                              type="button"
                              disabled={index === 0 || isBusy}
                              onClick={() => handleMove(member, -1)}
                            >
                              上移
                            </button>
                            <button
                              type="button"
                              disabled={index === activeGroup.reconciledMembers.length - 1 || isBusy}
                              onClick={() => handleMove(member, 1)}
                            >
                              下移
                            </button>
                            <button type="button" disabled={isBusy} onClick={() => handleRemove(member)}>
                              移除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {lastSummary && (
            <footer className="tunnel-squads__footer">
              最近执行：[{lastSummary.groupName}] {lastSummary.action.toUpperCase()} · {lastSummary.status}
              （成功 {lastSummary.succeededIds.length}，跳过 {lastSummary.skippedIds.length}，失败 {lastSummary.failed.length}）
            </footer>
          )}
        </main>
      </div>
    );
  };
}
