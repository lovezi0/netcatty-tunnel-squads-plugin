import { describe, expect, it, vi } from "vitest";
import type { PluginContext, PortForwardRuleSummary } from "@netcatty/plugin-sdk";
import {
  PortForwardGroupEngine,
  type GroupBatchRunSummary,
  type GroupsStorageState,
  type TunnelGroup,
} from "./engine";
import { PLUGIN_ID } from "./constants";

const STATE_KEY = "pf_groups.v1.state";
const LAST_RUN_KEY = "pf_groups.v1.last_run";

interface HarnessRule {
  id: string;
  running?: boolean;
  status?: PortForwardRuleSummary["status"];
  label?: string;
  localPort?: number;
  remoteHost?: string;
  remotePort?: number;
  hostLabel?: string;
}

interface HarnessOptions {
  settings?: Record<string, string | number | boolean>;
  initialState?: GroupsStorageState;
  hostRules?: HarnessRule[];
  startImpl?: (ruleId: string) => void | Promise<void>;
  stopImpl?: (ruleId: string) => void | Promise<void>;
  confirmImpl?: () => boolean | Promise<boolean>;
  features?: string[];
}

function makeGroup(id: string, name: string, ruleIds: string[], order = 0): TunnelGroup {
  return {
    id,
    name,
    order,
    members: ruleIds.map((ruleId, index) => ({
      ruleId,
      addedAt: `t${index + 1}`,
      snapshot: {},
    })),
  };
}

function makeState(groups: TunnelGroup[]): GroupsStorageState {
  return { schemaVersion: 1, updatedAt: "2026-01-01T00:00:00.000Z", groups };
}

function createBatchHarness(options: HarnessOptions = {}) {
  const stored = new Map<string, unknown>();
  if (options.initialState) {
    stored.set(STATE_KEY, structuredClone(options.initialState));
  }

  const ruleMap = new Map<string, PortForwardRuleSummary>();
  for (const [index, rule] of (options.hostRules ?? []).entries()) {
    ruleMap.set(rule.id, {
      id: rule.id,
      label: rule.label ?? rule.id,
      type: "local",
      localPort: rule.localPort ?? 8000 + index,
      bindAddress: "127.0.0.1",
      remoteHost: rule.remoteHost ?? "10.0.0.1",
      remotePort: rule.remotePort ?? 22,
      hostLabel: rule.hostLabel ?? "bastion",
      status: rule.status ?? (rule.running ? "active" : "inactive"),
    });
  }

  const ruleSnapshot = () => [...ruleMap.values()].map((rule) => ({ ...rule }));

  const portForward = {
    list: vi.fn(async () => ({ rules: ruleSnapshot() })),
    create: vi.fn(async () => ({ ok: false, error: "not used" })),
    delete: vi.fn(async () => ({ ok: false, error: "not used" })),
    start: vi.fn(async (params: { ruleId: string }) => {
      const rule = ruleMap.get(params.ruleId);
      if (!rule) return { ok: false, error: `rule not found: ${params.ruleId}` };
      try {
        await options.startImpl?.(params.ruleId);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      rule.status = "active";
      return { ok: true, rule: { ...rule } };
    }),
    stop: vi.fn(async (params: { ruleId: string }) => {
      const rule = ruleMap.get(params.ruleId);
      if (!rule) return { ok: false, error: `rule not found: ${params.ruleId}` };
      try {
        await options.stopImpl?.(params.ruleId);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      rule.status = "inactive";
      return { ok: true, rule: { ...rule } };
    }),
  };

  const settingsValues = new Map<string, string | number | boolean>();
  for (const [key, value] of Object.entries(options.settings ?? {})) {
    settingsValues.set(key.startsWith(".") ? `${PLUGIN_ID}${key}` : key, value);
  }
  const settings = {
    get: vi.fn(async (settingId: string) => settingsValues.get(settingId)),
    update: vi.fn(async () => ({ restartRequired: false })),
    onDidChange: vi.fn(() => ({ dispose() {} })),
  };

  const storage = {
    get: vi.fn(async (key: string) => (stored.has(key) ? structuredClone(stored.get(key)) : undefined)),
    set: vi.fn(async (key: string, value: unknown) => {
      stored.set(key, structuredClone(value));
    }),
    delete: vi.fn(async (key: string) => {
      stored.delete(key);
    }),
    keys: vi.fn(async () => [...stored.keys()]),
  };

  const confirm = vi.fn(async (_params?: { title: string }) =>
    options.confirmImpl ? await options.confirmImpl() : true,
  );
  const ui = {
    confirm,
    quickPick: vi.fn(async () => undefined),
    input: vi.fn(async () => undefined),
    openExternalUrl: vi.fn(async () => false),
  };

  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  const context = {
    pluginId: PLUGIN_ID,
    enabledFeatures: new Set(options.features ?? [
      "views.vault-pages",
      "views.host-drawn",
      "vault.port-forwarding",
      "host.interactions",
      "commands.interactive",
      "metadata.brand-icon",
    ]),
    storage,
    settings,
    ui,
    portForward,
    logger,
  } as unknown as PluginContext;

  return {
    engine: new PortForwardGroupEngine(context),
    portForward,
    storage,
    settings,
    ui,
    confirm,
    logger,
    readState: () => stored.get(STATE_KEY) as GroupsStorageState | undefined,
    readLastRun: () => stored.get(LAST_RUN_KEY) as GroupBatchRunSummary | undefined,
    setRuleStatus(ruleId: string, status: PortForwardRuleSummary["status"]) {
      const rule = ruleMap.get(ruleId);
      if (rule) rule.status = status;
    },
  };
}

describe("分组与成员管理", () => {
  it("创建、重命名、删除分组并持久化状态", async () => {
    const { engine } = createBatchHarness();
    const first = await engine.createGroup("  生产  ");
    expect(first.name).toBe("生产");
    expect(first.order).toBe(0);
    const second = await engine.createGroup("测试");
    expect(second.order).toBe(1);

    await engine.renameGroup(first.id, "生产环境");
    let state = await engine.loadState();
    expect(state.schemaVersion).toBe(1);
    expect(state.groups.map((group) => group.name)).toEqual(["生产环境", "测试"]);

    await engine.deleteGroup(first.id);
    state = await engine.loadState();
    expect(state.groups.map((group) => group.id)).toEqual([second.id]);
    expect(state.groups[0].order).toBe(0);
    await expect(engine.createGroup("   ")).rejects.toThrow("分组名称不能为空");
  });

  it("添加成员保持幂等并保存宿主规则快照", async () => {
    const { engine, portForward } = createBatchHarness({
      initialState: makeState([makeGroup("grp_a", "组A", [])]),
      hostRules: [
        { id: "pf_db", label: "数据库", localPort: 15432, remoteHost: "10.0.0.5", remotePort: 5432, hostLabel: "跳板机" },
      ],
    });

    await engine.addMember("grp_a", "pf_db");
    await engine.addMember("grp_a", "pf_db");
    await expect(engine.addMember("grp_a", "pf_missing")).rejects.toThrow("端口转发规则不存在");

    const state = await engine.loadState();
    expect(state.groups[0].members).toHaveLength(1);
    expect(state.groups[0].members[0].snapshot).toEqual({
      label: "数据库",
      localPort: 15432,
      remoteHost: "10.0.0.5",
      remotePort: 5432,
      hostLabel: "跳板机",
    });

    await engine.removeMember("grp_a", "pf_db");
    expect((await engine.loadState()).groups[0].members).toEqual([]);
    expect(portForward.delete).not.toHaveBeenCalled();
  });

  it("reorderMembers 将未列出的成员追加到末尾", async () => {
    const { engine } = createBatchHarness({
      initialState: makeState([makeGroup("grp_a", "组A", ["pf_a", "pf_b", "pf_c"])]),
    });
    await engine.reorderMembers("grp_a", ["pf_c", "pf_missing", "pf_a"]);
    expect((await engine.loadState()).groups[0].members.map((member) => member.ruleId)).toEqual([
      "pf_c",
      "pf_a",
      "pf_b",
    ]);
  });

  it("moveMemberByDelta 在越界或未知成员时不改动顺序", async () => {
    const { engine } = createBatchHarness({
      initialState: makeState([makeGroup("grp_a", "组A", ["pf_a", "pf_b", "pf_c"])]),
    });
    await engine.moveMemberByDelta("grp_a", "pf_a", -1);
    await engine.moveMemberByDelta("grp_a", "pf_c", 1);
    await engine.moveMemberByDelta("grp_a", "pf_unknown", 1);
    expect((await engine.loadState()).groups[0].members.map((member) => member.ruleId)).toEqual([
      "pf_a",
      "pf_b",
      "pf_c",
    ]);

    await engine.moveMemberByDelta("grp_a", "pf_a", 1);
    await engine.moveMemberByDelta("grp_a", "pf_c", -1);
    expect((await engine.loadState()).groups[0].members.map((member) => member.ruleId)).toEqual([
      "pf_b",
      "pf_c",
      "pf_a",
    ]);
  });

  it("listReconciledGroups 合并宿主状态并标记缺失规则", async () => {
    const { engine } = createBatchHarness({
      initialState: makeState([makeGroup("grp_a", "组A", ["pf_a", "pf_b", "pf_c", "pf_d", "pf_missing"])]),
      hostRules: [
        { id: "pf_a", label: "A", status: "active" },
        { id: "pf_b", status: "inactive" },
        { id: "pf_c", status: "connecting" },
        { id: "pf_d", status: "error" },
      ],
    });

    const { groups, allHostRules } = await engine.listReconciledGroups();
    expect(allHostRules).toHaveLength(4);
    const group = groups[0];
    expect(group.runningCount).toBe(2);
    expect(group.totalExistingCount).toBe(4);
    expect(group.missingCount).toBe(1);
    expect(group.reconciledMembers[0]).toMatchObject({ exists: true, running: true, status: "active" });
    expect(group.reconciledMembers[0].snapshot.label).toBe("A");
    expect(group.reconciledMembers[4]).toMatchObject({ exists: false, running: false });
    expect(group.reconciledMembers[4].rule).toBeUndefined();
  });
});

describe("批量执行", () => {
  it("start 跳过已运行规则并按幂等汇总", async () => {
    const { engine, portForward, readLastRun } = createBatchHarness({
      settings: { ".confirmDestructiveStop": false, ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_a", "组A", ["pf_a", "pf_b"])]),
      hostRules: [
        { id: "pf_a", running: true },
        { id: "pf_b", running: false },
      ],
    });

    const summary = await engine.runBatch("grp_a", "start");
    expect(summary?.status).toBe("SUCCEEDED");
    expect(summary?.executedOrder).toEqual(["pf_b"]);
    expect(summary?.succeededIds).toEqual(["pf_b"]);
    expect(summary?.skippedIds).toEqual(["pf_a"]);
    expect(portForward.start).toHaveBeenCalledTimes(1);
    expect(portForward.start).toHaveBeenCalledWith({ ruleId: "pf_b" });
    expect(readLastRun()).toMatchObject({ groupId: "grp_a", action: "start", status: "SUCCEEDED" });

    const again = await engine.runBatch("grp_a", "start");
    expect(again?.status).toBe("NOOP");
    expect(again?.skippedIds).toEqual(["pf_a", "pf_b"]);
    expect(again?.executedOrder).toEqual([]);
    expect(portForward.start).toHaveBeenCalledTimes(1);
  });

  it("stop 在并发为 1 且默认逆序时按成员列表逆序关停", async () => {
    const stopOrder: string[] = [];
    const { engine, portForward, ui, readLastRun } = createBatchHarness({
      settings: {
        ".confirmDestructiveStop": false,
        ".concurrency": 1,
      },
      initialState: makeState([
        makeGroup("grp_order", "依赖链隧道", ["pf_bastion", "pf_db", "pf_app"]),
      ]),
      hostRules: [
        { id: "pf_bastion", running: true },
        { id: "pf_db", running: true },
        { id: "pf_app", running: true },
      ],
      stopImpl: async (ruleId) => {
        stopOrder.push(ruleId);
      },
    });

    const summary = await engine.runBatch("grp_order", "stop");
    expect(portForward.stop).toHaveBeenCalledTimes(3);
    expect(stopOrder).toEqual(["pf_app", "pf_db", "pf_bastion"]);
    expect(summary?.executedOrder).toEqual(["pf_app", "pf_db", "pf_bastion"]);
    expect(summary?.succeededIds).toEqual(["pf_app", "pf_db", "pf_bastion"]);
    expect(summary?.status).toBe("SUCCEEDED");
    expect(readLastRun()).toMatchObject({ action: "stop", status: "SUCCEEDED" });
    expect(ui.confirm).not.toHaveBeenCalled();
  });

  it("当 reverseStopOrder 为 false 时 stop 按成员正序关停", async () => {
    const stopOrder: string[] = [];
    const { engine } = createBatchHarness({
      settings: {
        ".confirmDestructiveStop": false,
        ".concurrency": 1,
        ".reverseStopOrder": false,
      },
      initialState: makeState([
        makeGroup("grp_order_asc", "正序停组", ["pf_bastion", "pf_db", "pf_app"]),
      ]),
      hostRules: [
        { id: "pf_bastion", running: true },
        { id: "pf_db", running: true },
        { id: "pf_app", running: true },
      ],
      stopImpl: async (ruleId) => {
        stopOrder.push(ruleId);
      },
    });

    const summary = await engine.runBatch("grp_order_asc", "stop");
    expect(stopOrder).toEqual(["pf_bastion", "pf_db", "pf_app"]);
    expect(summary?.succeededIds).toEqual(["pf_bastion", "pf_db", "pf_app"]);
  });

  it("stop 默认先确认，取消后返回 CANCELLED 且不执行任何停止", async () => {
    let allow = false;
    const order: string[] = [];
    const { engine, portForward, ui } = createBatchHarness({
      settings: { ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_safe", "谨慎组", ["pf_a"])]),
      hostRules: [{ id: "pf_a", running: true }],
      stopImpl: async (ruleId) => {
        order.push(ruleId);
      },
      confirmImpl: () => allow,
    });

    const cancelled = await engine.runBatch("grp_safe", "stop");
    expect(ui.confirm).toHaveBeenCalledTimes(1);
    expect(cancelled?.status).toBe("CANCELLED");
    expect(cancelled?.executedOrder).toEqual([]);
    expect(portForward.stop).not.toHaveBeenCalled();
    expect(engine.getPhase("grp_safe")).toEqual({ phase: "IDLE" });

    allow = true;
    const stopped = await engine.runBatch("grp_safe", "stop");
    expect(stopped?.status).toBe("SUCCEEDED");
    expect(ui.confirm).toHaveBeenCalledTimes(2);
    expect(order).toEqual(["pf_a"]);
  });

  it("宿主不提供 host.interactions 时 stop 跳过确认直接执行", async () => {
    const { engine, portForward, ui } = createBatchHarness({
      features: [
        "views.vault-pages",
        "views.host-drawn",
        "vault.port-forwarding",
        "commands.interactive",
        "metadata.brand-icon",
      ],
      settings: { ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_no_ui", "无交互组", ["pf_a"])]),
      hostRules: [{ id: "pf_a", running: true }],
    });

    const summary = await engine.runBatch("grp_no_ui", "stop");
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(portForward.stop).toHaveBeenCalledTimes(1);
    expect(summary?.status).toBe("SUCCEEDED");
  });

  it("停止确认因交互权限失败时降级继续停止并记录告警", async () => {
    const { engine, portForward, ui, logger } = createBatchHarness({
      settings: { ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_denied", "拒绝交互组", ["pf_a"])]),
      hostRules: [{ id: "pf_a", running: true }],
      confirmImpl: async () => {
        throw new Error("permission denied: ui.interact");
      },
    });

    const summary = await engine.runBatch("grp_denied", "stop");
    expect(ui.confirm).toHaveBeenCalledTimes(1);
    expect(portForward.stop).toHaveBeenCalledTimes(1);
    expect(summary?.status).toBe("SUCCEEDED");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("并发池将同时执行数限制在配置值内", async () => {
    let active = 0;
    let maxActive = 0;
    const ruleIds = ["r1", "r2", "r3", "r4", "r5"];
    const { engine, portForward } = createBatchHarness({
      settings: { ".concurrency": 2 },
      initialState: makeState([makeGroup("grp_pool", "并发组", ruleIds)]),
      hostRules: ruleIds.map((id) => ({ id, running: false })),
      startImpl: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
      },
    });

    const summary = await engine.runBatch("grp_pool", "start");
    expect(summary?.status).toBe("SUCCEEDED");
    expect([...(summary?.succeededIds ?? [])].sort()).toEqual(ruleIds);
    expect(portForward.start).toHaveBeenCalledTimes(5);
    expect(maxActive).toBe(2);
  });

  it("单个规则失败时汇总为 PARTIAL_FAILED 并记录原因", async () => {
    const { engine, portForward, readLastRun } = createBatchHarness({
      settings: { ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_partial", "部分失败组", ["pf_a", "pf_b", "pf_c"])]),
      hostRules: [
        { id: "pf_a", running: false },
        { id: "pf_b", running: false },
        { id: "pf_c", running: false },
      ],
      startImpl: async (ruleId) => {
        if (ruleId === "pf_b") throw new Error("端口占用");
      },
    });

    const summary = await engine.runBatch("grp_partial", "start");
    expect(portForward.start).toHaveBeenCalledTimes(3);
    expect(summary?.status).toBe("PARTIAL_FAILED");
    expect([...(summary?.succeededIds ?? [])].sort()).toEqual(["pf_a", "pf_c"]);
    expect(summary?.failed).toEqual([{ ruleId: "pf_b", reason: "端口占用" }]);
    expect(readLastRun()).toMatchObject({ status: "PARTIAL_FAILED" });
  });

  it("全部规则失败时汇总为 FAILED", async () => {
    const { engine } = createBatchHarness({
      settings: { ".concurrency": 2 },
      initialState: makeState([makeGroup("grp_fail", "全败组", ["pf_a", "pf_b"])]),
      hostRules: [
        { id: "pf_a", running: false },
        { id: "pf_b", running: false },
      ],
      startImpl: async () => {
        throw new Error("未连接");
      },
    });

    const summary = await engine.runBatch("grp_fail", "start");
    expect(summary?.status).toBe("FAILED");
    expect(summary?.succeededIds).toEqual([]);
    expect(summary?.failed).toHaveLength(2);
  });

  it("分组正在执行时重复 runBatch 返回 null", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const { engine } = createBatchHarness({
      settings: { ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_lock", "锁组", ["r1"])]),
      hostRules: [{ id: "r1", running: false }],
      startImpl: async () => {
        entered();
        await gate;
      },
    });

    const pending = engine.runBatch("grp_lock", "start");
    await started;
    expect(engine.getPhase("grp_lock")).toEqual({ phase: "RUNNING", action: "start" });
    await expect(engine.runBatch("grp_lock", "start")).resolves.toBeNull();
    release();
    const summary = await pending;
    expect(summary?.status).toBe("SUCCEEDED");
    expect(engine.getPhase("grp_lock")).toEqual({ phase: "IDLE" });
  });

  it("分组不存在时抛错，无可用规则时返回 NOOP", async () => {
    const { engine, portForward } = createBatchHarness({
      initialState: makeState([
        makeGroup("grp_empty", "空组", []),
        makeGroup("grp_missing", "缺规则组", ["pf_gone"]),
      ]),
      hostRules: [],
    });

    await expect(engine.runBatch("grp_unknown", "start")).rejects.toThrow("未找到分组");
    const empty = await engine.runBatch("grp_empty", "start");
    expect(empty?.status).toBe("NOOP");
    const missing = await engine.runBatch("grp_missing", "stop");
    expect(missing?.status).toBe("NOOP");
    expect(portForward.start).not.toHaveBeenCalled();
    expect(portForward.stop).not.toHaveBeenCalled();
  });

  it("停止确认弹窗标题在分组名超长时截断到 128 字符以内", async () => {
    const longName = "长分组名".repeat(60);
    const { engine, confirm } = createBatchHarness({
      settings: { ".concurrency": 1 },
      initialState: makeState([makeGroup("grp_long", longName, ["pf_a"])]),
      hostRules: [{ id: "pf_a", running: true }],
      confirmImpl: () => false,
    });

    const result = await engine.runBatch("grp_long", "stop");
    expect(result?.status).toBe("CANCELLED");
    expect(confirm).toHaveBeenCalledTimes(1);
    const params = confirm.mock.calls[0]?.[0] as unknown as { title: string } | undefined;
    expect(params?.title).toBeDefined();
    expect(Array.from(params!.title).length).toBeLessThanOrEqual(128);
  });
});

describe("分组执行策略", () => {
  it("未配置独立策略时继承全局设置，配置后按分组覆盖执行", async () => {
    const stopOrder: string[] = [];
    const { engine, confirm } = createBatchHarness({
      settings: {
        ".concurrency": 1,
        ".confirmDestructiveStop": true,
        ".reverseStopOrder": true,
      },
      initialState: makeState([makeGroup("grp_a", "组A", ["pf_1", "pf_2"])]),
      hostRules: [
        { id: "pf_1", running: true },
        { id: "pf_2", running: true },
      ],
      stopImpl: async (ruleId) => {
        stopOrder.push(ruleId);
      },
    });

    let { groups } = await engine.listReconciledGroups();
    expect(groups[0].hasCustomPolicy).toBe(false);
    expect(groups[0].effectivePolicy).toEqual({
      concurrency: 1,
      confirmDestructiveStop: true,
      reverseStopOrder: true,
    });

    await engine.updateGroupPolicy("grp_a", {
      concurrency: 1,
      confirmDestructiveStop: false,
      reverseStopOrder: false,
    });

    ({ groups } = await engine.listReconciledGroups());
    expect(groups[0].hasCustomPolicy).toBe(true);
    expect(groups[0].effectivePolicy).toEqual({
      concurrency: 1,
      confirmDestructiveStop: false,
      reverseStopOrder: false,
    });

    const summary = await engine.runBatch("grp_a", "stop");
    expect(summary?.status).toBe("SUCCEEDED");
    expect(confirm).not.toHaveBeenCalled();
    expect(stopOrder).toEqual(["pf_1", "pf_2"]);
  });

  it("两个分组的独立策略互不干扰且可独立并发", async () => {
    let active = 0;
    let maxActive = 0;
    const ruleIds = ["r1", "r2", "r3", "r4"];
    const { engine } = createBatchHarness({
      settings: {
        ".concurrency": 1,
        ".confirmDestructiveStop": true,
        ".reverseStopOrder": true,
      },
      initialState: makeState([
        makeGroup("grp_fast", "高并发组", ruleIds, 0),
        makeGroup("grp_safe", "默认组", [], 1),
      ]),
      hostRules: ruleIds.map((id) => ({ id, running: false })),
      startImpl: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
      },
    });

    await engine.updateGroupPolicy("grp_fast", { concurrency: 3 });
    await engine.updateGroupPolicy("grp_safe", { confirmDestructiveStop: false });

    const { groups } = await engine.listReconciledGroups();
    const fast = groups.find((group) => group.id === "grp_fast")!;
    const safe = groups.find((group) => group.id === "grp_safe")!;
    expect(fast.effectivePolicy).toEqual({
      concurrency: 3,
      confirmDestructiveStop: true,
      reverseStopOrder: true,
    });
    expect(safe.effectivePolicy).toEqual({
      concurrency: 1,
      confirmDestructiveStop: false,
      reverseStopOrder: true,
    });

    const summary = await engine.runBatch("grp_fast", "start");
    expect(summary?.status).toBe("SUCCEEDED");
    expect(maxActive).toBe(3);
  });

  it("resetGroupPolicy 清除覆盖并恢复跟随全局默认设置", async () => {
    const { engine } = createBatchHarness({
      settings: {
        ".concurrency": 4,
        ".confirmDestructiveStop": false,
        ".reverseStopOrder": false,
      },
      initialState: makeState([makeGroup("grp_reset", "重置组", [])]),
    });

    await engine.updateGroupPolicy("grp_reset", {
      concurrency: 2,
      confirmDestructiveStop: true,
      reverseStopOrder: true,
    });
    await engine.resetGroupPolicy("grp_reset");

    const { groups } = await engine.listReconciledGroups();
    expect(groups[0].hasCustomPolicy).toBe(false);
    expect(groups[0].policy).toBeUndefined();
    expect(groups[0].effectivePolicy).toEqual({
      concurrency: 4,
      confirmDestructiveStop: false,
      reverseStopOrder: false,
    });
  });
});
