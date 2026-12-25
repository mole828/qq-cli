import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import React, { useEffect, useState } from "react";
import { render, Text } from "ink";
import {
  installReactPerfMeasureGuard,
  isReactDevToolsMeasureOptions,
} from "../src/react-perf-guard.js";

test("isReactDevToolsMeasureOptions matches React DevTools performance tracks only", () => {
  assert.equal(
    isReactDevToolsMeasureOptions({
      start: 0,
      end: 1,
      detail: { devtools: { track: "Components \u269B" } },
    }),
    true
  );
  assert.equal(
    isReactDevToolsMeasureOptions({
      start: 0,
      end: 1,
      detail: { devtools: { track: "Blocking", trackGroup: "Scheduler \u269B" } },
    }),
    true
  );
  assert.equal(isReactDevToolsMeasureOptions(undefined), false);
  assert.equal(isReactDevToolsMeasureOptions("start-mark"), false);
  assert.equal(
    isReactDevToolsMeasureOptions({
      start: 0,
      end: 1,
      detail: { devtools: { track: "Custom Track" } },
    }),
    false
  );
  assert.equal(
    isReactDevToolsMeasureOptions({ start: 0, end: 1, detail: { custom: true } }),
    false
  );
});

test("installReactPerfMeasureGuard drops React DevTools measures while preserving normal measures", () => {
  performance.clearMeasures();
  const restore = installReactPerfMeasureGuard();
  const noopDuplicateRestore = installReactPerfMeasureGuard();
  try {
    performance.measure("\u200bApp", {
      start: 0,
      end: 1,
      detail: { devtools: { track: "Components \u269B", properties: [["a", "b"]] } },
    });
    performance.measure("Blocking", {
      start: 0,
      end: 1,
      detail: { devtools: { track: "Blocking", trackGroup: "Scheduler \u269B" } },
    });
    assert.equal(performance.getEntriesByType("measure").length, 0);

    const entry = performance.measure("app-custom-measure", { start: 0, end: 1 });
    assert.equal(entry?.name, "app-custom-measure");
    assert.equal(performance.getEntriesByType("measure").length, 1);

    // Calling the duplicate guard's restore must not undo the active guard.
    noopDuplicateRestore();
    performance.measure("\u200bStillGuarded", {
      start: 0,
      end: 1,
      detail: { devtools: { track: "Components \u269B" } },
    });
    assert.equal(performance.getEntriesByType("measure").length, 1);
  } finally {
    restore();
    performance.clearMeasures();
  }

  // After restore, performance.measure behaves normally again.
  performance.measure("\u200bAfterRestore", {
    start: 0,
    end: 1,
    detail: { devtools: { track: "Components \u269B" } },
  });
  assert.equal(performance.getEntriesByType("measure").length, 1);
  performance.clearMeasures();
});

test("guarded Ink renders in development mode do not accumulate PerformanceMeasure entries", async () => {
  performance.clearMeasures();
  const restore = installReactPerfMeasureGuard();
  const stdout = new PassThrough() as PassThrough & {
    columns: number;
    rows: number;
    isTTY: boolean;
  };
  stdout.columns = 80;
  stdout.rows = 24;
  stdout.isTTY = false;
  stdout.on("data", () => {});

  const stdin = new PassThrough() as PassThrough & { isTTY: boolean };
  stdin.isTTY = false;

  let bump: (() => void) | null = null;
  function Counter() {
    const [count, setCount] = useState(0);
    useEffect(() => {
      bump = () => setCount((c) => c + 1);
    }, []);
    return React.createElement(Text, null, `count:${count}`);
  }

  const instance = render(React.createElement(Counter), {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    patchConsole: false,
  });

  try {
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 30; i += 1) {
      bump?.();
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(
      performance.getEntriesByType("measure").length,
      0,
      "React dev renders should not accumulate Node PerformanceMeasure entries"
    );
  } finally {
    instance.unmount();
    restore();
    performance.clearMeasures();
  }
});
