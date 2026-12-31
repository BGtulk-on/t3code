import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { resolveOpenThreadFallbackModelSelection } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import type * as ProjectionStore from "./ProjectionStore.ts";

const MAX_AUTO_SWITCH_AGE_MS = 15 * 60 * 1000;

export function limitFallbackCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate & {
    readonly latestRunModel?: string | null;
  },
  settings: ServerSettings,
  providers: readonly ServerProvider[],
  nowMs: number,
): OrchestrationV2Command | null {
  if (
    !settings.autoSwitchLimitedThreads ||
    settings.fallbackModelSelection === null ||
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    !thread.latestRunModel ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null ||
    thread.lineage.workflowStep === true ||
    thread.usageLimitFallbackOfRunId !== undefined ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return null;
  const failedAtMs = DateTime.toEpochMillis(
    thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt,
  );
  if (nowMs - failedAtMs > MAX_AUTO_SWITCH_AGE_MS) return null;
  if (thread.usageLimitResetAt != null) {
    const resetMs = Date.parse(thread.usageLimitResetAt);
    if (Number.isFinite(resetMs) && resetMs <= nowMs) return null;
  }
  const fallback = resolveOpenThreadFallbackModelSelection({
    currentSelection: { instanceId: thread.providerInstanceId, model: thread.latestRunModel },
    fallbackSelection: settings.fallbackModelSelection,
    providers,
    now: nowMs,
    settings,
    projectId: thread.projectId ?? null,
  });
  if (!fallback) return null;
  const identity = `${thread.id}:${thread.latestRunId}:${fallback.instanceId}:${fallback.model}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-fallback:${identity}`),
    messageId: MessageId.make(`limit-fallback:${identity}`),
    threadId: thread.id,
    modelSelection: fallback,
    usageLimitFallbackOfRunId: thread.latestRunId,
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

export const hasAutoSwitchFallback = Effect.fn("usageLimitFallback.hasAutoSwitchFallback")(
  function* (
    candidate: ProjectionStore.ProjectionLimitRecoveryCandidate & {
      readonly latestRunModel?: string | null;
    },
    settings: ServerSettings,
    now: DateTime.Utc,
  ) {
    const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    if (Option.isNone(registry)) return false;
    return (
      limitFallbackCommand(
        candidate,
        settings,
        yield* registry.value.getProviders,
        DateTime.toEpochMillis(now),
      ) !== null
    );
  },
);
