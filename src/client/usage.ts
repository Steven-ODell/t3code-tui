// Pure presentation helpers copied from the web sidebar; keep fixture parity.
import type { ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import { elapsedShare } from "@t3tools/shared/usageLimits";
import { providersWithLimits } from "@t3tools/shared/usageLimits";

export interface SidebarLimitWindow {
  readonly id: string;
  /** "5h", "7d", or a compact family/provider label when durations are shared or unknown. */
  readonly shortLabel: string;
  readonly window: ServerProviderUsageWindow;
  readonly usedPercent: number;
  /** How far into the window the clock is, 0-100; null without a reset time. */
  readonly elapsedPercent: number | null;
  /**
   * Points under even pace: positive means headroom, negative means spending
   * faster than the window elapses. Null when the elapsed share is unknown.
   */
  readonly paceGap: number | null;
}

export interface SidebarLimitProvider {
  readonly instanceId: string;
  readonly driver: ServerProvider["driver"];
  readonly windows: ReadonlyArray<SidebarLimitWindow>;
}

const ANTIGRAVITY_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

function durationLabel(minutes: number | undefined): string | null {
  if (minutes === undefined || minutes <= 0) return null;
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function antigravityShortLabel(
  window: ServerProviderUsageWindow,
  duration: string | null,
): string | null {
  const family = window.id.startsWith("gemini-")
    ? "gem"
    : window.id.startsWith("claude-")
      ? "cld"
      : window.id.startsWith("gpt-")
        ? "gpt"
        : null;
  if (family === null) return null;
  return duration ? `${family} ${duration}` : family;
}

function orderWindows(
  driver: ServerProvider["driver"],
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  if (driver !== "antigravity") return windows;
  return [...windows].sort(
    (left, right) =>
      Number(!left.id.startsWith("gemini-")) - Number(!right.id.startsWith("gemini-")) ||
      left.id
        .replace(/-(5h|weekly|quota)$/, "")
        .localeCompare(right.id.replace(/-(5h|weekly|quota)$/, "")) ||
      ANTIGRAVITY_KIND_ORDER[left.kind] - ANTIGRAVITY_KIND_ORDER[right.kind],
  );
}

/**
 * The subscription windows to show in the sidebar footer, per provider that
 * reports any. Windows keep the provider's order (Antigravity groups Gemini
 * first, session before weekly, and leaves out its "3p-" windows); a duration two windows share (Claude's
 * weekly and weekly-Opus) falls back to the provider's labels.
 */
export function sidebarLimitProviders(
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ReadonlyArray<SidebarLimitProvider> {
  return providersWithLimits(providers).flatMap((provider) => {
    const reported = provider.usageLimits?.windows ?? [];
    const rawWindows =
      provider.driver === "antigravity"
        ? reported.filter((window) => !window.id.startsWith("3p-"))
        : reported;
    if (rawWindows.length === 0) return [];
    const windows = orderWindows(provider.driver, rawWindows);
    const durations = windows.map((window) => durationLabel(window.windowDurationMins));
    return [
      {
        instanceId: String(provider.instanceId),
        driver: provider.driver,
        windows: windows.map((window, index) => {
          const duration = durations[index] ?? null;
          const unique =
            duration !== null && durations.indexOf(duration) === durations.lastIndexOf(duration);
          const elapsed = elapsedShare(window, now);
          const usedPercent = Math.round(window.usedPercent);
          const elapsedPercent = elapsed === null ? null : Math.round(elapsed * 100);
          const shortLabel =
            (provider.driver === "antigravity"
              ? antigravityShortLabel(window, duration)
              : null) ?? (unique ? duration : window.label);
          return {
            id: window.id,
            shortLabel,
            window,
            usedPercent,
            elapsedPercent,
            paceGap: elapsedPercent === null ? null : elapsedPercent - usedPercent,
          };
        }),
      },
    ];
  });
}

/** Whole percent, but never "0%" for a context that has something in it. */
export function formatContextFillPercent(percent: number): string {
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

export function formatContextWindowTokens(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "0";
  }
  if (value < 1_000) {
    return `${Math.round(value)}`;
  }
  if (value < 10_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  // Anything from 999,500 rounds to 1000k, so it belongs to the next unit.
  if (value < 999_500) {
    return `${Math.round(value / 1_000)}k`;
  }
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
}
