import { useCallback, useEffect, useState } from "react";
import type { PortForwardRuleSummary } from "@netcatty/plugin-sdk";
import {
  Badge,
  Box,
  Button,
  Card,
  Divider,
  EmptyState,
  Input,
  Popover,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Text,
} from "@netcatty/plugin-sdk/semantic";
import {
  PortForwardGroupEngine,
  type GroupBatchRunSummary,
  type GroupExecutionPolicy,
  type ReconciledGroup,
  type ReconciledMember,
} from "./engine";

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

function statusTone(
  member: ReconciledMember,
): "muted" | "success" | "warning" | "danger" {
  if (!member.exists) return "muted";
  switch (member.status) {
    case "active": return "success";
    case "connecting": return "warning";
    case "error": return "danger";
    default: return "muted";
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
    const [policyOpen, setPolicyOpen] = useState(false);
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
      setPolicyOpen(false);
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

    const handleCreateGroup = () => {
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

    const handleRenameGroup = () => {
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

    const handleUpdatePolicy = (patch: GroupExecutionPolicy) => {
      if (!activeGroup) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.updateGroupPolicy(groupId, patch);
      });
    };

    const handleResetPolicy = () => {
      if (!activeGroup) return;
      const groupId = activeGroup.id;
      void runAction(async () => {
        await engine.resetGroupPolicy(groupId);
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
      <Stack
        direction="row"
        gap={16}
        layout={{ width: "100%", height: "100%", p: 16, surface: "background" }}
      >
        <Stack direction="col" gap={12} layout={{ width: 280, height: "100%", flexShrink: 0 }}>
          <Text variant="h3" weight="semibold">隧道编组</Text>
          <Stack direction="row" gap={6} align="center">
            <Input
              value={newGroupName}
              onChange={setNewGroupName}
              onSubmit={handleCreateGroup}
              placeholder="新建分组名称"
              size="sm"
              layout={{ flex: 1, minWidth: 0, ariaLabel: "新建分组名称" }}
            />
            <Button
              size="sm"
              disabled={!newGroupName.trim()}
              onClick={handleCreateGroup}
            >
              创建
            </Button>
          </Stack>
          {groups.length === 0 ? (
            <Text variant="caption" tone="muted">还没有分组</Text>
          ) : (
            <ScrollArea axis="y" layout={{ flex: 1, minHeight: 0 }}>
              <Stack direction="col" gap={6}>
                {groups.map((group) => (
                  <Card
                    key={group.id}
                    padding={8}
                    interactive
                    selected={group.id === activeGroup?.id}
                    onClick={() => setSelectedGroupId(group.id)}
                  >
                    <Stack direction="col" gap={2}>
                      <Text weight="semibold" breakWord>{group.name}</Text>
                      <Text variant="caption" tone="muted">
                        运行中 {group.runningCount} / {group.totalExistingCount}
                        {group.missingCount > 0 ? ` · 缺失 ${group.missingCount}` : ""}
                      </Text>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            </ScrollArea>
          )}
        </Stack>

        <Divider orientation="vertical" />

        <Stack direction="col" gap={12} layout={{ flex: 1, minWidth: 0, height: "100%" }}>
          {errorText && (
            <Card padding={8} tone="danger" layout={{ role: "alert" }}>
              <Text tone="danger" breakWord>{errorText}</Text>
            </Card>
          )}

          {!activeGroup ? (
            <EmptyState
              title="尚未选择隧道编组"
              description="在左侧创建或选择一个隧道编组。"
            />
          ) : (
            <>
              <Stack direction="row" gap={12} align="center" justify="between" wrap>
                <Stack direction="col" gap={2} layout={{ flex: 1, minWidth: 0 }}>
                  {editingGroupId === activeGroup.id ? (
                    <Stack direction="row" gap={6} align="center">
                      <Input
                        value={renameDraft}
                        onChange={setRenameDraft}
                        onSubmit={handleRenameGroup}
                        placeholder="分组名称"
                        size="sm"
                        layout={{ flex: 1, maxWidth: 320, autoFocus: true, ariaLabel: "修改分组名称" }}
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!renameDraft.trim() || isBusy}
                        onClick={handleRenameGroup}
                      >
                        保存
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleCancelRename}
                      >
                        取消
                      </Button>
                    </Stack>
                  ) : (
                    <Text variant="h2" weight="semibold" breakWord>{activeGroup.name}</Text>
                  )}
                  <Text variant="caption" tone="muted">
                    运行中 {activeGroup.runningCount} / {activeGroup.totalExistingCount}
                    {activeGroup.missingCount > 0 ? ` · 缺失 ${activeGroup.missingCount}` : ""}
                  </Text>
                </Stack>
                <Stack direction="row" gap={6} align="center" wrap>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => handleBatch("start")}
                  >
                    全部启动
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => handleBatch("stop")}
                  >
                    全部停止
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isBusy || editingGroupId === activeGroup.id}
                    onClick={handleStartRename}
                  >
                    重命名
                  </Button>
                  <Button
                    anchorId="group-policy-trigger"
                    variant={activeGroup.hasCustomPolicy ? "secondary" : "outline"}
                    size="sm"
                    active={policyOpen}
                    disabled={isBusy}
                    onClick={() => setPolicyOpen((open) => !open)}
                  >
                    {activeGroup.hasCustomPolicy ? "执行策略 *" : "执行策略"}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={isBusy}
                    onClick={handleDeleteGroup}
                  >
                    删除分组
                  </Button>
                </Stack>
              </Stack>

              <Popover
                anchor="group-policy-trigger"
                open={policyOpen}
                width={300}
                onClose={() => setPolicyOpen(false)}
              >
                <Stack direction="col" gap={12} layout={{ p: 12 }}>
                  <Stack direction="row" justify="between" align="center" gap={8}>
                    <Text weight="semibold">执行策略</Text>
                    {activeGroup.hasCustomPolicy && (
                      <Button size="xs" variant="ghost" disabled={isBusy} onClick={handleResetPolicy}>
                        恢复默认
                      </Button>
                    )}
                  </Stack>
                  <Divider />
                  <Stack direction="row" justify="between" align="center" gap={8}>
                    <Text size="sm">批量并发数</Text>
                    <Stack direction="row" gap={6} align="center">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isBusy || activeGroup.effectivePolicy.concurrency <= 1}
                        onClick={() =>
                          handleUpdatePolicy({ concurrency: activeGroup.effectivePolicy.concurrency - 1 })
                        }
                      >
                        -
                      </Button>
                      <Text variant="mono" tabularNumbers textAlign="center" layout={{ width: 24 }}>
                        {activeGroup.effectivePolicy.concurrency}
                      </Text>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isBusy || activeGroup.effectivePolicy.concurrency >= 8}
                        onClick={() =>
                          handleUpdatePolicy({ concurrency: activeGroup.effectivePolicy.concurrency + 1 })
                        }
                      >
                        +
                      </Button>
                    </Stack>
                  </Stack>
                  <Switch
                    checked={activeGroup.effectivePolicy.confirmDestructiveStop}
                    label="停止分组前二次确认"
                    disabled={isBusy}
                    onChange={(checked) => handleUpdatePolicy({ confirmDestructiveStop: checked })}
                  />
                  <Switch
                    checked={activeGroup.effectivePolicy.reverseStopOrder}
                    label="按逆序关闭分组规则"
                    disabled={isBusy}
                    onChange={(checked) => handleUpdatePolicy({ reverseStopOrder: checked })}
                  />
                  <Text variant="caption" tone="muted">
                    {activeGroup.hasCustomPolicy ? "当前分组使用独立策略" : "当前跟随全局默认设置"}
                  </Text>
                </Stack>
              </Popover>

              <Stack direction="row" gap={8} align="center">
                <Select
                  value={selectedRuleToAdd || undefined}
                  options={availableRules.map((rule) => ({
                    value: rule.id,
                    label: formatRuleOption(rule),
                  }))}
                  placeholder={availableRules.length === 0 ? "没有可加入的端口转发规则" : "选择要加入分组的端口转发规则"}
                  disabled={availableRules.length === 0 || isBusy}
                  onChange={setSelectedRuleToAdd}
                  size="sm"
                  layout={{ flex: 1, minWidth: 0 }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!selectedRuleToAdd || isBusy}
                  onClick={handleAddMember}
                >
                  加入分组
                </Button>
              </Stack>

              <Box
                border="all"
                radius="md"
                surface="card"
                overflow="hidden"
                layout={{ flex: 1, minHeight: 0 }}
              >
                <Stack direction="col" layout={{ width: "100%", height: "100%" }}>
                  <Stack
                    direction="row"
                    gap={8}
                    align="center"
                    layout={{ px: 10, py: 7, surface: "muted", border: "bottom" }}
                  >
                    <Text variant="caption" tone="muted" weight="semibold" layout={{ width: 28 }}>#</Text>
                    <Text variant="caption" tone="muted" weight="semibold" layout={{ flex: 1, minWidth: 0 }}>规则</Text>
                    <Text variant="caption" tone="muted" weight="semibold" layout={{ width: 200 }}>端点</Text>
                    <Text variant="caption" tone="muted" weight="semibold" layout={{ width: 84 }}>状态</Text>
                    <Text variant="caption" tone="muted" weight="semibold" layout={{ width: 168 }}>操作</Text>
                  </Stack>
                  <ScrollArea axis="y" layout={{ flex: 1, minHeight: 0 }}>
                    {activeGroup.reconciledMembers.length === 0 ? (
                      <Box layout={{ p: 16 }}>
                        <Text variant="caption" tone="muted">尚未加入任何规则</Text>
                      </Box>
                    ) : (
                      <Stack direction="col" layout={{ width: "100%" }}>
                        {activeGroup.reconciledMembers.map((member, index) => (
                          <Stack
                            key={member.ruleId}
                            direction="row"
                            gap={8}
                            align="center"
                            layout={{
                              px: 10,
                              py: 7,
                              border: index < activeGroup.reconciledMembers.length - 1 ? "bottom" : "none",
                            }}
                          >
                            <Text variant="caption" tone="muted" tabularNumbers layout={{ width: 28 }}>
                              {index + 1}
                            </Text>
                            <Text truncate layout={{ flex: 1, minWidth: 0 }}>
                              {member.snapshot.label || member.ruleId}
                            </Text>
                            <Text variant="mono" size="sm" tabularNumbers truncate layout={{ width: 200 }}>
                              {formatEndpoint(member)}
                            </Text>
                            <Box layout={{ width: 84 }}>
                              <Badge size="xs" variant="soft" tone={statusTone(member)}>
                                {describeMemberState(member)}
                              </Badge>
                            </Box>
                            <Stack direction="row" gap={4} align="center" layout={{ width: 168 }}>
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={index === 0 || isBusy}
                                onClick={() => handleMove(member, -1)}
                              >
                                上移
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={index === activeGroup.reconciledMembers.length - 1 || isBusy}
                                onClick={() => handleMove(member, 1)}
                              >
                                下移
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => handleRemove(member)}
                              >
                                移除
                              </Button>
                            </Stack>
                          </Stack>
                        ))}
                      </Stack>
                    )}
                  </ScrollArea>
                </Stack>
              </Box>
            </>
          )}

          {lastSummary && (
            <Text variant="caption" tone="muted">
              最近执行：[{lastSummary.groupName}] {lastSummary.action.toUpperCase()} · {lastSummary.status}
              （成功 {lastSummary.succeededIds.length}，跳过 {lastSummary.skippedIds.length}，失败 {lastSummary.failed.length}）
            </Text>
          )}
        </Stack>
      </Stack>
    );
  };
}
