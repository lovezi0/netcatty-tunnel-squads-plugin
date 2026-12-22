import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import type { PluginContext } from "@netcatty/plugin-sdk";
import { CMD_OPEN_PANEL, CMD_START_GROUP, CMD_STOP_GROUP, VIEW_ID } from "./constants";

const captured = vi.hoisted(() => ({
  viewId: null as string | null,
  render: null as (() => ReactNode) | null,
}));

vi.mock("@netcatty/plugin-sdk/host-react", () => ({
  registerHostReactView: (_views: unknown, viewId: string, render: () => ReactNode) => {
    captured.viewId = viewId;
    captured.render = render;
    return { dispose() {} };
  },
}));

import plugin from "./index";

describe("插件入口", () => {
  it("注册的视图渲染回调返回可渲染的 React 元素并包含初始界面", () => {
    const commands = new Map<string, unknown>();
    const subscriptions: unknown[] = [];
    const context = {
      pluginId: "com.txpoi.tunnel-squads",
      views: {},
      commands: {
        registerCommand(id: string, handler: unknown) {
          commands.set(id, handler);
          return { dispose() {} };
        },
      },
      subscriptions: {
        add(disposable: unknown) {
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

    expect(captured.viewId).toBe(VIEW_ID);
    expect(captured.render).toBeTypeOf("function");
    const node = captured.render!();
    expect(node).toBeTruthy();
    expect((node as { $$typeof?: unknown }).$$typeof).toBeTruthy();
    expect(renderToString(node)).toContain("隧道编组");
    expect([...commands.keys()].sort()).toEqual([CMD_OPEN_PANEL, CMD_START_GROUP, CMD_STOP_GROUP].sort());
    expect(subscriptions).toHaveLength(4);
  });
});
