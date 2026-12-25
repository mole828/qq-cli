// React 19's development reconciler records Chrome DevTools performance tracks
// via performance.measure() on every render without ever calling clearMeasures().
// In long-running Node.js TUI processes (such as `npm run dev`), those entries
// and their serialized prop-diff arrays accumulate in Node's global
// measureEntryBuffer until V8 hits heap OOM.

const REACT_TRACK_MARKER = "\u269B"; // ⚛
const guardedTargets = new WeakSet<object>();

interface PerformanceMeasureLike {
  measure: Performance["measure"];
}

export function isReactDevToolsMeasureOptions(options: unknown): boolean {
  if (!options || typeof options !== "object") return false;
  const detail = (options as { detail?: unknown }).detail;
  if (!detail || typeof detail !== "object") return false;
  const devtools = (detail as { devtools?: unknown }).devtools;
  if (!devtools || typeof devtools !== "object") return false;
  const { track, trackGroup } = devtools as {
    track?: unknown;
    trackGroup?: unknown;
  };
  return (
    (typeof track === "string" && track.includes(REACT_TRACK_MARKER)) ||
    (typeof trackGroup === "string" && trackGroup.includes(REACT_TRACK_MARKER))
  );
}

export function installReactPerfMeasureGuard(
  perf: PerformanceMeasureLike | undefined = globalThis.performance
): () => void {
  if (!perf || typeof perf.measure !== "function") {
    return () => {};
  }
  if (guardedTargets.has(perf)) {
    return () => {};
  }

  const hadOwnMeasure = Object.prototype.hasOwnProperty.call(perf, "measure");
  const originalMeasure = perf.measure;

  const guardedMeasure: Performance["measure"] = function (
    this: PerformanceMeasureLike,
    measureName: string,
    startOrMeasureOptions?: string | PerformanceMeasureOptions,
    endMark?: string
  ) {
    if (isReactDevToolsMeasureOptions(startOrMeasureOptions)) {
      return undefined as unknown as PerformanceMeasure;
    }
    return originalMeasure.call(
      this,
      measureName,
      startOrMeasureOptions as string,
      endMark
    );
  };

  perf.measure = guardedMeasure;
  guardedTargets.add(perf);

  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    guardedTargets.delete(perf);
    if (perf.measure !== guardedMeasure) return;
    if (hadOwnMeasure) {
      perf.measure = originalMeasure;
    } else {
      delete (perf as Partial<PerformanceMeasureLike>).measure;
    }
  };
}
