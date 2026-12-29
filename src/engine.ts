import {
  PLUGIN_HOST_INTERACTION_FEATURE,
  type JsonValue,
  type PluginContext,
  type PortForwardRuleSummary,
} from "@netcatty/plugin-sdk";
import {
  SETTING_CONCURRENCY,
  SETTING_CONFIRM_DESTRUCTIVE_STOP,
  SETTING_REVERSE_STOP_ORDER,
} from "./constants";

export type BatchAction = "start" | "stop";

export type GroupRunPhase =
  | { phase: "IDLE" }
  | { phase: "CONFIRMING"; action: BatchAction }
  | { phase: "RUNNING"; action: BatchAction }
  | { phase: "DONE"; action: BatchAction };

export interface RuleSnapshot {
  label?: string;
  localPort?: number;
  remoteHost?: string;
  remotePort?: number;
  hostLabel?: string;
}

export interface GroupMember {
  ruleId: string;
  addedAt: string;
  snapshot: RuleSnapshot;
}

export interface GroupExecutionPolicy {
  concurrency?: number;
  confirmDestructiveStop?: boolean;
  reverseStopOrder?: boolean;
}

export interface ResolvedExecutionPolicy {
  concurrency: number;
  confirmDestructiveStop: boolean;
  reverseStopOrder: boolean;
}

export interface TunnelGroup {
  id: string;
  name: string;
  order: number;
  members: GroupMember[];
  policy?: GroupExecutionPolicy;
}

export interface GroupsStorageState {
  schemaVersion: 1;
  updatedAt: string;
  groups: TunnelGroup[];
}

export interface ReconciledMember extends GroupMember {
  exists: boolean;
  running: boolean;
  status?: PortForwardRuleSummary["status"];
  rule?: PortForwardRuleSummary;
}

export interface ReconciledGroup extends TunnelGroup {
  reconciledMembers: ReconciledMember[];
  runningCount: number;
  totalExistingCount: number;
  missingCount: number;
  effectivePolicy: ResolvedExecutionPolicy;
  hasCustomPolicy: boolean;
}

export interface BatchFailureItem {
  ruleId: string;
  reason: string;
}

export type BatchRunStatus = "SUCCEEDED" | "PARTIAL_FAILED" | "FAILED" | "CANCELLED" | "NOOP";

export interface GroupBatchRunSummary {
  groupId: string;
  groupName: string;
  action: BatchAction;
  status: BatchRunStatus;
  executedOrder: string[];
  succeededIds: string[];
  skippedIds: string[];
  failed: BatchFailureItem[];
  finishedAt: string;
}

const STATE_KEY = "pf_groups.v1.state";
const LAST_RUN_KEY = "pf_groups.v1.last_run";

function isRunningStatus(status: PortForwardRuleSummary["status"] | undefined): boolean {
  return status === "active" || status === "connecting";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncateText(text: string, maxChars: number): string {
  const chars = Array.from(text);
  return chars.length <= maxChars ? text : chars.slice(0, maxChars).join("");
}

export class PortForwardGroupEngine {
  private phases = new Map<string, GroupRunPhase>();
  private listeners = new Set<() => void>();

  constructor(private readonly context: PluginContext) {}

  private get portForward() {
    return this.context.portForward;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  notifyChange(): void {
    this.emitChange();
  }

  getPhase(groupId: string): GroupRunPhase {
    return this.phases.get(groupId) ?? { phase: "IDLE" };
  }

  private setPhase(groupId: string, next: GroupRunPhase): void {
    this.phases.set(groupId, next);
    this.emitChange();
  }

  private async readJson<T>(key: string): Promise<T | undefined> {
    return (await this.context.storage.get(key)) as unknown as T | undefined;
  }

  private async writeJson(key: string, value: unknown): Promise<void> {
    await this.context.storage.set(key, value as JsonValue);
  }

  async loadState(): Promise<GroupsStorageState> {
    const raw = await this.readJson<GroupsStorageState>(STATE_KEY);
    if (!raw || raw.schemaVersion !== 1 || !Array.isArray(raw.groups)) {
      return {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        groups: [],
      };
    }
    return raw;
  }

  async saveState(state: GroupsStorageState): Promise<void> {
    const normalized: GroupsStorageState = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      groups: [...state.groups]
        .sort((a, b) => a.order - b.order)
        .map((group, index) => ({ ...group, order: index })),
    };
    await this.writeJson(STATE_KEY, normalized);
    this.emitChange();
  }

  async getLastRunSummary(): Promise<GroupBatchRunSummary | null> {
    return (await this.readJson<GroupBatchRunSummary>(LAST_RUN_KEY)) ?? null;
  }

  async createGroup(name: string): Promise<TunnelGroup> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error("分组名称不能为空");
    }
    const state = await this.loadState();
    const newGroup: TunnelGroup = {
      id: `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      order: state.groups.length,
      members: [],
    };
    state.groups.push(newGroup);
    await this.saveState(state);
    return newGroup;
  }

  async renameGroup(groupId: string, name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error("分组名称不能为空");
    }
    const state = await this.loadState();
    const target = state.groups.find((group) => group.id === groupId);
    if (!target) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    target.name = trimmed;
    await this.saveState(state);
  }

  async deleteGroup(groupId: string): Promise<void> {
    const state = await this.loadState();
    state.groups = state.groups.filter((group) => group.id !== groupId);
    this.phases.delete(groupId);
    await this.saveState(state);
  }

  private normalizePolicy(policy: GroupExecutionPolicy | undefined): GroupExecutionPolicy | undefined {
    if (!policy) return undefined;
    const normalized: GroupExecutionPolicy = {};
    if (policy.concurrency !== undefined) {
      normalized.concurrency = this.normalizeConcurrency(policy.concurrency);
    }
    if (policy.confirmDestructiveStop !== undefined) {
      normalized.confirmDestructiveStop = policy.confirmDestructiveStop;
    }
    if (policy.reverseStopOrder !== undefined) {
      normalized.reverseStopOrder = policy.reverseStopOrder;
    }
    return Object.keys(normalized).length > 0 ? normalized : undefined;
  }

  private resolvePolicy(
    policy: GroupExecutionPolicy | undefined,
    defaults: ResolvedExecutionPolicy,
  ): ResolvedExecutionPolicy {
    const normalized = this.normalizePolicy(policy);
    return {
      concurrency: normalized?.concurrency ?? defaults.concurrency,
      confirmDestructiveStop: normalized?.confirmDestructiveStop ?? defaults.confirmDestructiveStop,
      reverseStopOrder: normalized?.reverseStopOrder ?? defaults.reverseStopOrder,
    };
  }

  async getDefaultPolicy(): Promise<ResolvedExecutionPolicy> {
    const [rawConcurrency, confirmStop, reverseStopOrder] = await Promise.all([
      this.context.settings.get<number>(SETTING_CONCURRENCY),
      this.context.settings.get<boolean>(SETTING_CONFIRM_DESTRUCTIVE_STOP),
      this.context.settings.get<boolean>(SETTING_REVERSE_STOP_ORDER),
    ]);
    return {
      concurrency: this.normalizeConcurrency(rawConcurrency),
      confirmDestructiveStop: confirmStop ?? true,
      reverseStopOrder: reverseStopOrder ?? true,
    };
  }

  async updateGroupPolicy(groupId: string, patch: GroupExecutionPolicy): Promise<void> {
    const state = await this.loadState();
    const target = state.groups.find((group) => group.id === groupId);
    if (!target) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    const next = this.normalizePolicy({ ...target.policy, ...patch });
    if (next) {
      target.policy = next;
    } else {
      delete target.policy;
    }
    await this.saveState(state);
  }

  async resetGroupPolicy(groupId: string): Promise<void> {
    const state = await this.loadState();
    const target = state.groups.find((group) => group.id === groupId);
    if (!target) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    delete target.policy;
    await this.saveState(state);
  }

  async addMember(groupId: string, ruleId: string): Promise<void> {
    const state = await this.loadState();
    const group = state.groups.find((candidate) => candidate.id === groupId);
    if (!group) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    if (group.members.some((member) => member.ruleId === ruleId)) {
      return;
    }
    const { rules } = await this.portForward.list();
    const hostRule = rules.find((rule) => rule.id === ruleId);
    if (!hostRule) {
      throw new Error(`端口转发规则不存在: ${ruleId}`);
    }
    group.members.push({
      ruleId,
      addedAt: new Date().toISOString(),
      snapshot: {
        label: hostRule.label,
        localPort: hostRule.localPort,
        remoteHost: hostRule.remoteHost,
        remotePort: hostRule.remotePort,
        hostLabel: hostRule.hostLabel,
      },
    });
    await this.saveState(state);
  }

  async removeMember(groupId: string, ruleId: string): Promise<void> {
    const state = await this.loadState();
    const group = state.groups.find((candidate) => candidate.id === groupId);
    if (!group) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    group.members = group.members.filter((member) => member.ruleId !== ruleId);
    await this.saveState(state);
  }

  async reorderMembers(groupId: string, orderedRuleIds: string[]): Promise<void> {
    const state = await this.loadState();
    const group = state.groups.find((candidate) => candidate.id === groupId);
    if (!group) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    const memberMap = new Map(group.members.map((member) => [member.ruleId, member]));
    const nextMembers: GroupMember[] = [];
    for (const id of orderedRuleIds) {
      const found = memberMap.get(id);
      if (found) {
        nextMembers.push(found);
        memberMap.delete(id);
      }
    }
    for (const remaining of memberMap.values()) {
      nextMembers.push(remaining);
    }
    group.members = nextMembers;
    await this.saveState(state);
  }

  async moveMemberByDelta(groupId: string, ruleId: string, delta: number): Promise<void> {
    const state = await this.loadState();
    const group = state.groups.find((candidate) => candidate.id === groupId);
    if (!group) {
      throw new Error(`未找到分组: ${groupId}`);
    }
    const index = group.members.findIndex((member) => member.ruleId === ruleId);
    if (index === -1) return;
    const targetIndex = Math.max(0, Math.min(group.members.length - 1, index + delta));
    if (targetIndex === index) return;
    const copy = [...group.members];
    const [item] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, item);
    group.members = copy;
    await this.saveState(state);
  }

  async listReconciledGroups(): Promise<{
    groups: ReconciledGroup[];
    allHostRules: PortForwardRuleSummary[];
    defaultPolicy: ResolvedExecutionPolicy;
  }> {
    const [state, listResult, defaultPolicy] = await Promise.all([
      this.loadState(),
      this.portForward.list(),
      this.getDefaultPolicy(),
    ]);
    const allHostRules = listResult.rules;
    const ruleMap = new Map(allHostRules.map((rule) => [rule.id, rule]));

    const groups: ReconciledGroup[] = state.groups.map((group) => {
      let runningCount = 0;
      let totalExistingCount = 0;
      let missingCount = 0;

      const reconciledMembers: ReconciledMember[] = group.members.map((member) => {
        const hostRule = ruleMap.get(member.ruleId);
        if (!hostRule) {
          missingCount += 1;
          return {
            ...member,
            exists: false,
            running: false,
          };
        }
        totalExistingCount += 1;
        const isRunning = isRunningStatus(hostRule.status);
        if (isRunning) {
          runningCount += 1;
        }
        return {
          ...member,
          exists: true,
          running: isRunning,
          status: hostRule.status,
          rule: hostRule,
          snapshot: {
            label: hostRule.label ?? member.snapshot?.label,
            localPort: hostRule.localPort ?? member.snapshot?.localPort,
            remoteHost: hostRule.remoteHost ?? member.snapshot?.remoteHost,
            remotePort: hostRule.remotePort ?? member.snapshot?.remotePort,
            hostLabel: hostRule.hostLabel ?? member.snapshot?.hostLabel,
          },
        };
      });

      const normalizedPolicy = this.normalizePolicy(group.policy);
      return {
        ...group,
        policy: normalizedPolicy,
        reconciledMembers,
        runningCount,
        totalExistingCount,
        missingCount,
        effectivePolicy: this.resolvePolicy(normalizedPolicy, defaultPolicy),
        hasCustomPolicy: normalizedPolicy !== undefined,
      };
    });

    return { groups, allHostRules, defaultPolicy };
  }

  private async runWithPool(
    items: string[],
    concurrency: number,
    worker: (ruleId: string) => Promise<void>,
  ): Promise<{ succeededIds: string[]; failed: BatchFailureItem[] }> {
    const succeededIds: string[] = [];
    const failed: BatchFailureItem[] = [];
    let cursor = 0;

    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const currentIndex = cursor;
        cursor += 1;
        const ruleId = items[currentIndex];
        try {
          await worker(ruleId);
          succeededIds.push(ruleId);
        } catch (error) {
          failed.push({ ruleId, reason: errorMessage(error) });
        }
      }
    });

    await Promise.all(runners);
    return { succeededIds, failed };
  }

  private normalizeConcurrency(value: number | undefined): number {
    const raw = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : 2;
    return Math.max(1, Math.min(8, raw));
  }

  private async applyRuleAction(action: BatchAction, ruleId: string): Promise<void> {
    const result = action === "start"
      ? await this.portForward.start({ ruleId })
      : await this.portForward.stop({ ruleId });
    if (!result.ok) {
      throw new Error(result.error ?? `${action === "start" ? "启动" : "停止"}失败: ${ruleId}`);
    }
  }

  async runBatch(groupId: string, action: BatchAction): Promise<GroupBatchRunSummary | null> {
    const currentPhase = this.getPhase(groupId);
    if (currentPhase.phase === "RUNNING" || currentPhase.phase === "CONFIRMING") {
      return null;
    }

    const { groups } = await this.listReconciledGroups();
    const group = groups.find((candidate) => candidate.id === groupId);
    if (!group) {
      throw new Error(`未找到分组: ${groupId}`);
    }

    const existingMembers = group.reconciledMembers.filter((member) => member.exists);
    if (existingMembers.length === 0) {
      const emptySummary: GroupBatchRunSummary = {
        groupId: group.id,
        groupName: group.name,
        action,
        status: "NOOP",
        executedOrder: [],
        succeededIds: [],
        skippedIds: [],
        failed: [],
        finishedAt: new Date().toISOString(),
      };
      await this.writeJson(LAST_RUN_KEY, emptySummary);
      return emptySummary;
    }

    if (action === "stop") {
      const confirmStop = group.effectivePolicy.confirmDestructiveStop;
      if (confirmStop && this.context.enabledFeatures.has(PLUGIN_HOST_INTERACTION_FEATURE)) {
        this.setPhase(groupId, { phase: "CONFIRMING", action });
        let confirmed = false;
        try {
          confirmed = await this.context.ui.confirm({
            title: truncateText(`停止分组「${group.name}」`, 128),
            message: "确定要停止该分组内正在运行的端口转发规则吗？",
            confirmLabel: "停止分组",
            cancelLabel: "取消",
            destructive: true,
          });
        } catch (error) {
          this.context.logger.warn("Stop confirmation is unavailable; continuing without confirmation", {
            groupId,
            reason: errorMessage(error),
          });
          confirmed = true;
        }
        if (!confirmed) {
          this.setPhase(groupId, { phase: "IDLE" });
          return {
            groupId: group.id,
            groupName: group.name,
            action,
            status: "CANCELLED",
            executedOrder: [],
            succeededIds: [],
            skippedIds: [],
            failed: [],
            finishedAt: new Date().toISOString(),
          };
        }
      }
    }

    const skippedIds: string[] = [];
    const queue: string[] = [];
    for (const member of existingMembers) {
      const alreadyInTargetState = action === "start" ? member.running : !member.running;
      if (alreadyInTargetState) {
        skippedIds.push(member.ruleId);
      } else {
        queue.push(member.ruleId);
      }
    }

    if (queue.length === 0) {
      const noopSummary: GroupBatchRunSummary = {
        groupId: group.id,
        groupName: group.name,
        action,
        status: "NOOP",
        executedOrder: [],
        succeededIds: [],
        skippedIds,
        failed: [],
        finishedAt: new Date().toISOString(),
      };
      await this.writeJson(LAST_RUN_KEY, noopSummary);
      return noopSummary;
    }

    this.setPhase(groupId, { phase: "RUNNING", action });
    const concurrency = group.effectivePolicy.concurrency;
    const reverseStopOrder = group.effectivePolicy.reverseStopOrder;

    const executionQueue =
      action === "stop" && reverseStopOrder ? [...queue].reverse() : queue;

    const { succeededIds, failed } = await this.runWithPool(
      executionQueue,
      concurrency,
      async (ruleId) => {
        await this.applyRuleAction(action, ruleId);
      },
    );

    const status: BatchRunStatus =
      failed.length === 0
        ? "SUCCEEDED"
        : succeededIds.length > 0
          ? "PARTIAL_FAILED"
          : "FAILED";

    const summary: GroupBatchRunSummary = {
      groupId: group.id,
      groupName: group.name,
      action,
      status,
      executedOrder: executionQueue,
      succeededIds,
      skippedIds,
      failed,
      finishedAt: new Date().toISOString(),
    };

    await this.writeJson(LAST_RUN_KEY, summary);
    this.setPhase(groupId, { phase: "DONE", action });
    this.setPhase(groupId, { phase: "IDLE" });
    return summary;
  }
}
