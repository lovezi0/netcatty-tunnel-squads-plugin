import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "@netcatty/plugin-sdk";
import { CMD_OPEN_PANEL, CMD_START_GROUP, CMD_STOP_GROUP, VIEW_ID } from "./constants";
import plugin from "./index";

describe("插件入口", () => {
  it("注册的语义视图在 open 时输出合法的 host-ui.v2.update 帧", () => {
    const commands = new Map<string, unknown>();
    const subscriptions: Array<{ dispose(): void }> = [];
    const viewListeners = new Map<string, (message: unknown) => void>();
    const postedMessages: Array<{ viewId: string; message: unknown }> = [];

    const context = {
      pluginId: "com.txpoi.tunnel-squads",
      views: {
        onDidReceiveMessage(viewId: string, listener: (message: unknown) => void) {
          viewListeners.set(viewId, listener);
          return {
            dispose() {
              viewListeners.delete(viewId);
            },
          };
        },
        postMessage(viewId: string, message: unknown) {
          postedMessages.push({ viewId, message });
        },
      },
      commands: {
        registerCommand(id: string, handler: unknown) {
          commands.set(id, handler);
          return { dispose() {} };
        },
      },
      subscriptions: {
        add(disposable: { dispose(): void }) {
          subscriptions.push(disposable);
          return disposable;
        },
      },
      storage: { get: async () => undefined, set: async () => {}, delete: async () => {}, keys: async () => [] },
      settings: { get: async () => undefined },
      portForward: { list: async () => ({ rules: [] }) },
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      ui: {},
    } as unknown as PluginContext;

    plugin.activate(context);

    expect(viewListeners.has(VIEW_ID)).toBe(true);
    expect([...commands.keys()].sort()).toEqual([CMD_OPEN_PANEL, CMD_START_GROUP, CMD_STOP_GROUP].sort());
    expect(subscriptions).toHaveLength(4);

    viewListeners.get(VIEW_ID)!({ kind: "host-ui.open", instanceId: "inst_1" });

    expect(postedMessages.length).toBeGreaterThan(0);
    const first = postedMessages[0];
    expect(first.viewId).toBe(VIEW_ID);
    const frame = first.message as { kind: string; instanceId: string; ops: unknown[] };
    expect(frame.kind).toBe("host-ui.v2.update");
    expect(frame.instanceId).toBe("inst_1");
    expect(Array.isArray(frame.ops)).toBe(true);

    const serialized = JSON.stringify(frame.ops);
    expect(serialized).toContain("隧道编组");
    expect(serialized).toContain('"kind":"Stack"');
    expect(serialized).not.toContain('"kind":"div"');
    expect(serialized).not.toContain('"kind":"table"');

    for (const sub of subscriptions) sub.dispose();
    expect(viewListeners.has(VIEW_ID)).toBe(false);
  });

  it("命令面板分组选择不可用时回退打开编组面板", async () => {
    const commands = new Map<string, () => Promise<void>>();
    const open = vi.fn(async () => ({ opened: true, focused: true }));
    const warn = vi.fn();
    const context = {
      pluginId: "com.txpoi.tunnel-squads",
      enabledFeatures: new Set([
        "views.vault-pages",
        "views.host-drawn",
        "vault.port-forwarding",
        "host.interactions",
        "commands.interactive",
        "metadata.brand-icon",
      ]),
      views: {
        open,
        onDidReceiveMessage() {
          return { dispose() {} };
        },
        postMessage() {},
      },
      commands: {
        registerCommand(id: string, handler: () => Promise<void>) {
          commands.set(id, handler);
          return { dispose() {} };
        },
      },
      subscriptions: {
        add(disposable: unknown) {
          return disposable;
        },
      },
      storage: {
        get: async (key: string) =>
          key === "pf_groups.v1.state"
            ? {
                schemaVersion: 1,
                updatedAt: "2026-01-01T00:00:00.000Z",
                groups: [{ id: "grp_a", name: "组A", order: 0, members: [] }],
              }
            : undefined,
        set: async () => {},
        delete: async () => {},
        keys: async () => [],
      },
      settings: { get: async () => undefined },
      portForward: { list: async () => ({ rules: [] }) },
      logger: { debug() {}, info() {}, warn, error() {} },
      ui: {
        quickPick: vi.fn(async () => {
          throw new Error("permission denied: ui.interact");
        }),
      },
    } as unknown as PluginContext;

    plugin.activate(context);
    await commands.get(CMD_START_GROUP)?.();

    expect(open).toHaveBeenCalledWith({ viewId: VIEW_ID });
    expect(warn).toHaveBeenCalled();
  });

  it("存在分组时渲染执行策略按钮与锚定浮层", async () => {
    const viewListeners = new Map<string, (message: unknown) => void>();
    const postedMessages: Array<{ viewId: string; message: unknown }> = [];
    const subscriptions: Array<{ dispose(): void }> = [];
    const onDidChange = vi.fn(() => ({ dispose() {} }));

    const context = {
      pluginId: "com.txpoi.tunnel-squads",
      views: {
        onDidReceiveMessage(viewId: string, listener: (message: unknown) => void) {
          viewListeners.set(viewId, listener);
          return { dispose() { viewListeners.delete(viewId); } };
        },
        postMessage(viewId: string, message: unknown) {
          postedMessages.push({ viewId, message });
        },
      },
      commands: {
        registerCommand() {
          return { dispose() {} };
        },
      },
      subscriptions: {
        add(disposable: { dispose(): void }) {
          subscriptions.push(disposable);
          return disposable;
        },
      },
      storage: {
        get: async (key: string) =>
          key === "pf_groups.v1.state"
            ? {
                schemaVersion: 1,
                updatedAt: "2026-01-01T00:00:00.000Z",
                groups: [{ id: "grp_a", name: "组A", order: 0, members: [] }],
              }
            : undefined,
        set: async () => {},
        delete: async () => {},
        keys: async () => [],
      },
      settings: { get: async () => undefined, onDidChange },
      portForward: { list: async () => ({ rules: [] }) },
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      ui: {},
    } as unknown as PluginContext;

    plugin.activate(context);
    expect(onDidChange).toHaveBeenCalledTimes(1);
    expect(subscriptions).toHaveLength(5);

    viewListeners.get(VIEW_ID)!({ kind: "host-ui.open", instanceId: "inst_policy" });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const combined = JSON.stringify(postedMessages.map((entry) => entry.message));
    expect(combined).toContain("执行策略");
    expect(combined).toContain("group-policy-trigger");
    expect(combined).toContain('"kind":"Popover"');

    for (const sub of subscriptions) sub.dispose();
  });
});
