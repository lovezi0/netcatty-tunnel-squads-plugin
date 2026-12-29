import { createElement } from "react";
import { definePlugin, PLUGIN_HOST_INTERACTION_FEATURE, type PluginContext } from "@netcatty/plugin-sdk";
import { registerHostReactView } from "@netcatty/plugin-sdk/semantic";
import {
  CMD_OPEN_PANEL,
  CMD_START_GROUP,
  CMD_STOP_GROUP,
  VIEW_ID,
} from "./constants";
import { PortForwardGroupEngine, type BatchAction } from "./engine";
import { createTunnelSquadsView } from "./view";

async function pickAndRunGroup(
  context: PluginContext,
  engine: PortForwardGroupEngine,
  action: BatchAction,
): Promise<void> {
  const { groups } = await engine.listReconciledGroups();
  if (groups.length === 0) {
    context.logger.info("No tunnel squads available");
    await context.views.open({ viewId: VIEW_ID });
    return;
  }

  if (!context.enabledFeatures.has(PLUGIN_HOST_INTERACTION_FEATURE)) {
    context.logger.info("Host quick pick is unavailable; opening Tunnel Squads panel");
    await context.views.open({ viewId: VIEW_ID });
    return;
  }

  let picked: string | undefined;
  try {
    picked = await context.ui.quickPick(
      action === "start" ? "选择要启动的隧道编组" : "选择要停止的隧道编组",
      groups.map((group) => ({
        id: group.id,
        label: group.name,
        description: `运行中 ${group.runningCount} / ${group.totalExistingCount} 条规则`,
      })),
    );
  } catch (error) {
    context.logger.warn("Group picker is unavailable; opening Tunnel Squads panel", {
      reason: error instanceof Error ? error.message : String(error),
    });
    await context.views.open({ viewId: VIEW_ID });
    return;
  }
  if (picked === undefined) return;

  const summary = await engine.runBatch(picked, action);
  if (!summary || summary.status === "CANCELLED") return;

  if (summary.status === "PARTIAL_FAILED" || summary.status === "FAILED") {
    context.logger.warn("Tunnel squad batch finished with failures", {
      groupId: summary.groupId,
      action,
      succeeded: summary.succeededIds.length,
      skipped: summary.skippedIds.length,
      failed: summary.failed.length,
    });
  } else {
    context.logger.info("Tunnel squad batch finished", {
      groupId: summary.groupId,
      action,
      status: summary.status,
      succeeded: summary.succeededIds.length,
      skipped: summary.skippedIds.length,
    });
  }
  await context.views.open({ viewId: VIEW_ID });
}

export default definePlugin({
  activate(context) {
    const engine = new PortForwardGroupEngine(context);
    const TunnelSquadsPanel = createTunnelSquadsView(engine);

    context.subscriptions.add(
      registerHostReactView(
        context.views,
        VIEW_ID,
        () => createElement(TunnelSquadsPanel),
      ),
    );

    context.subscriptions.add(
      context.commands.registerCommand(CMD_OPEN_PANEL, async () => {
        await context.views.open({ viewId: VIEW_ID });
      }),
    );

    context.subscriptions.add(
      context.commands.registerCommand(CMD_START_GROUP, async () => {
        await pickAndRunGroup(context, engine, "start");
      }),
    );

    context.subscriptions.add(
      context.commands.registerCommand(CMD_STOP_GROUP, async () => {
        await pickAndRunGroup(context, engine, "stop");
      }),
    );

    if (typeof context.settings?.onDidChange === "function") {
      context.subscriptions.add(
        context.settings.onDidChange(() => {
          engine.notifyChange();
        }),
      );
    }
  },
});
