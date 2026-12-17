import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { visibleWidth as piVisibleWidth } from "@earendil-works/pi-tui";

import { composeRow, renderRows, wrapRow } from "./layout";
import { parseSnapshot, type Snapshot } from "./snapshot";
import { recordingTheme } from "./testing";

const snap = parseSnapshot(
  readFileSync(join(import.meta.dir, "..", "testdata", "snapshot-full.json"), "utf8"),
) as Snapshot;

/**
 * The two single-widget rows, injected rather than taken from the fixture, so
 * these assertions describe the layout rule and not whichever widgets happened
 * to be visible when snapshot-full.json was regenerated.
 */
function withExtraRows(base: Snapshot): Snapshot {
  return {
    ...base,
    config: { ...base.config, row3: ["autoMode"], row4: ["cache"] },
    widgets: {
      ...base.widgets,
      autoMode: { visible: true, spans: [{ kind: "text", intent: "ok", text: "auto \u25cf" }] },
      cache: { visible: true, spans: [{ kind: "text", intent: "ok", text: "cache 79.3%" }] },
    },
  };
}

/** The same snapshot with both extra rows switched off in config. */
function withoutExtraRows(base: Snapshot): Snapshot {
  return { ...base, config: { ...base.config, row3: [], row4: [] } };
}

const NOW = 1748260800000;

describe("composeRow", () => {
  it("joins visible widgets with the snapshot's separator", () => {
    const { theme } = recordingTheme();
    const row = composeRow(["model", "cwd"], snap, 200, theme);
    expect(row).toContain(snap.config.separator.trim());
  });

  it("skips widgets marked invisible and collapses their separators", () => {
    const { theme } = recordingTheme();
    const hidden: Snapshot = {
      ...snap,
      widgets: { ...snap.widgets, cwd: { visible: false } },
    };
    const row = composeRow(["model", "cwd", "duration"], hidden, 200, theme);
    const seps = row.split(snap.config.separator).length - 1;
    expect(seps).toBe(1);
  });

  it("honours config.hide regardless of row membership", () => {
    const { theme } = recordingTheme();
    const hidden: Snapshot = { ...snap, config: { ...snap.config, hide: ["cwd"] } };
    expect(composeRow(["model", "cwd"], hidden, 200, theme)).not.toContain(snap.config.separator);
  });

  it("expands a flex marker to fill the remaining width", () => {
    const { theme } = recordingTheme();
    const row = composeRow(["model", snap.config.flexName, "cwd"], snap, 100, theme);
    expect(piVisibleWidth(row)).toBe(100);
  });

  it("puts no separator beside a flex spacer, which is itself the gap", () => {
    const { theme } = recordingTheme();
    const row = composeRow(["model", snap.config.flexName, "cwd"], snap, 100, theme);
    expect(row.split(snap.config.separator).length - 1).toBe(0);
  });

  it("drops the lowest-priority widget first on overflow", () => {
    const { theme } = recordingTheme();
    const names = ["model", "cwd", "git", "duration"];
    const wide = composeRow(names, snap, 300, theme);
    const narrow = composeRow(names, snap, 30, theme);
    expect(piVisibleWidth(narrow)).toBeLessThanOrEqual(30);
    expect(narrow.length).toBeLessThan(wide.length);
  });

  it("selects the compact span list below config.compactWidth", () => {
    const { theme } = recordingTheme();
    const wide = composeRow(["context"], snap, 200, theme);
    const narrow = composeRow(["context"], snap, snap.config.compactWidth - 1, theme);
    expect(narrow).not.toBe(wide);
    // The compact context form drops the bar, so it is strictly narrower.
    expect(piVisibleWidth(narrow)).toBeLessThan(piVisibleWidth(wide));
  });
});

describe("wrapRow", () => {
  it("packs segments across lines rather than dropping them", () => {
    const { theme } = recordingTheme();
    const lines = wrapRow(snap.config.row1, snap, 40, theme);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(piVisibleWidth(l)).toBeLessThanOrEqual(40);
  });
});

describe("renderRows", () => {
  // The contract pi enforces: every returned line fits the width it pushed in.
  // Measured with pi-tui's own visibleWidth, not ours, so this is pi's verdict.
  for (const width of [20, 40, 60, 80, 120, 200]) {
    it(`returns only lines that fit at width ${width}`, () => {
      const { theme } = recordingTheme();
      const rows = renderRows(snap, width, theme, NOW);
      expect(rows.length).toBeGreaterThan(0);
      for (const line of rows) {
        expect([width, line, piVisibleWidth(line) <= width]).toEqual([width, line, true]);
      }
    });
  }

  it("never exceeds config.maxLines", () => {
    const { theme } = recordingTheme();
    expect(renderRows(snap, 40, theme, NOW).length).toBeLessThanOrEqual(snap.config.maxLines);
  });

  it("returns no empty rows, which would leave blank gaps in the dock", () => {
    const { theme } = recordingTheme();
    for (const line of renderRows(snap, 120, theme, NOW)) {
      expect(line.trim().length).toBeGreaterThan(0);
    }
  });

  it("merges the two dashboard rows when they fit on one line", () => {
    const { theme } = recordingTheme();
    const wide = renderRows(snap, 400, theme, NOW);
    const narrow = renderRows(snap, 40, theme, NOW);
    expect(wide.length).toBeLessThan(narrow.length);
  });

  it("uses only theme tokens, so switching themes changes the output", () => {
    const a = recordingTheme();
    const b = recordingTheme({
      ansi: {
        text: "\x1b[38;2;0;0;0m",
        dim: "\x1b[38;2;1;1;1m",
        muted: "\x1b[38;2;2;2;2m",
        accent: "\x1b[38;2;3;3;3m",
        success: "\x1b[38;2;4;4;4m",
        warning: "\x1b[38;2;5;5;5m",
        error: "\x1b[38;2;6;6;6m",
        mdLink: "\x1b[38;2;7;7;7m",
        customMessageLabel: "\x1b[38;2;8;8;8m",
      },
    });
    const ra = renderRows(snap, 120, a.theme, NOW);
    const rb = renderRows(snap, 120, b.theme, NOW);
    // Same structure, different bar colours: the ramp came from the theme.
    expect(ra.length).toBe(rb.length);
    expect(ra.join("\n")).not.toBe(rb.join("\n"));
    expect(a.tokens().length).toBeGreaterThan(3);
  });

  it("survives a snapshot with no widgets at all", () => {
    const { theme } = recordingTheme();
    const empty: Snapshot = {
      ...snap,
      widgets: {},
      activity: { ...snap.activity, tools: [], agents: [], todos: null },
    };
    expect(renderRows(empty, 80, theme, NOW)).toEqual([]);
  });

  it("no longer allocates a live command row between snapshots", () => {
    // The whole reason the component owns a tick: nothing about the snapshot
    // changes here, only the render clock, and the output must still move.
    const { theme } = recordingTheme();
    const at0 = renderRows(snap, 120, theme, NOW).join("\n");
    const at7 = renderRows(snap, 120, theme, NOW + 7000).join("\n");
    expect(at7).toBe(at0);
  });

  it("packs rows 3 and 4 onto the dashboard's lines when they fit", () => {
    const { theme } = recordingTheme();
    const rows = renderRows(withExtraRows(snap), 400, theme, NOW);
    // Width 400 holds every widget, so auto mode and the cache share the
    // dashboard's one line instead of taking lines of their own.
    expect(rows[0]).toContain("auto \u25cf");
    expect(rows[0]).toContain("cache 79.3%");
  });

  it("packs every dashboard widget as one flow, not one block per row", () => {
    const { theme } = recordingTheme();
    const quiet: Snapshot = {
      ...withExtraRows(snap),
      activity: { ...snap.activity, tools: [], agents: [], todos: null },
    };
    const c = quiet.config;
    const names = [...(c.row1 ?? []), ...(c.row2 ?? []), ...(c.row3 ?? []), ...(c.row4 ?? [])];
    quiet.config = { ...c, hide: [...c.hide, "context", "tokens", "voice"] };
    for (const width of [60, 80, 120]) {
      expect(renderRows(quiet, width, theme, NOW)).toEqual(wrapRow(names, quiet, width, theme));
    }
  });

  it("costs no line when an extra row's widget is hidden", () => {
    const { theme } = recordingTheme();
    const withRows = withExtraRows(snap);
    const hidden: Snapshot = {
      ...withRows,
      widgets: { ...withRows.widgets, autoMode: { visible: false }, cache: { visible: false } },
    };
    expect(renderRows(hidden, 400, theme, NOW)).toEqual(renderRows(withoutExtraRows(snap), 400, theme, NOW));
  });

  it("honours the hide list for the extra rows", () => {
    const { theme } = recordingTheme();
    const withRows = withExtraRows(snap);
    const hidden: Snapshot = { ...withRows, config: { ...withRows.config, hide: ["autoMode", "cache"] } };
    expect(renderRows(hidden, 400, theme, NOW)).toEqual(renderRows(withoutExtraRows(snap), 400, theme, NOW));
  });
});


it("puts speed immediately before tokens and context on the same line", () => {
  const { theme } = recordingTheme();
  const fixture: Snapshot = { ...snap, widgets: { model: { visible: true, spans: [{ kind: "text", text: "MODEL" }] }, context: { visible: true, spans: [{ kind: "text", text: "CTX70%" }] }, tokens: { visible: true, spans: [{ kind: "text", text: "152.6k tokens" }] }, voice: { visible: true, spans: [{ kind: "text", text: "♦ toggle" }] } },
    config: { ...snap.config, row1: ["model", "context", "tokens", "voice"], row2: [], row3: [], row4: [], padding: 0 },
    activity: { ...snap.activity, tools: [{ id: "1", name: "find", state: "running", startedAtMs: NOW - 4000 }], agents: [], todos: null } };
  const rows = renderRows(fixture, 100, theme, NOW, "80t/s");
  expect(rows).toHaveLength(1);
  const plain = rows[0].replace(/\x1b\[[0-9;]*m/g, "");
  expect(plain).toMatch(/^MODEL +80t\/s │ 152\.6k tokens │ CTX70%$/);
  expect(piVisibleWidth(plain)).toBe(100);
  expect(rows.join("\n")).not.toContain("find");
  expect(rows.join("\n")).not.toContain("toggle");
});

it("keeps the compaction count immediately after context in both footer layouts", () => {
  const { theme } = recordingTheme();
  const fixture: Snapshot = { ...snap, widgets: {
    model: { visible: true, spans: [{ kind: "text", text: "MODEL" }] },
    context: { visible: true, spans: [{ kind: "text", text: "CTX70%" }] },
    compaction: { visible: true, spans: [{ kind: "text", text: "3c" }] },
  },
    config: { ...snap.config, row1: ["model", "compaction", "context"], row2: [], row3: [], row4: [], activityRows: 0, padding: 0 },
  };
  const metrics = ["CTX70%", "3c"].join(fixture.config.separator);
  const wide = renderRows(fixture, 120, theme, NOW, "80t/s").map(row => row.replace(/\x1b\[[0-9;]*m/g, ""));
  expect(wide).toHaveLength(1);
  expect(wide[0].endsWith("80t/s │ " + metrics)).toBe(true);
  expect(piVisibleWidth(wide[0])).toBe(120);
  const narrow = renderRows(fixture, 18, theme, NOW, "80t/s").map(row => row.replace(/\x1b\[[0-9;]*m/g, ""));
  expect(narrow).toContain(metrics);
  const hidden = { ...fixture, config: { ...fixture.config, hide: ["compaction"] } };
  expect(renderRows(hidden, 120, theme, NOW).join("\n")).not.toContain("3c");
});

it("attaches the subscription icon to model and effort without a pipe, but leaves API costs separate", () => {
  const { theme } = recordingTheme();
  const fixture: Snapshot = { ...snap, widgets: {
    model: { visible: true, spans: [{ kind: "text", intent: "accent", text: "GPT-6.1 Sol medium" }] },
    cost: { visible: true, spans: [{ kind: "text", intent: "meta", text: "" }] },
  }, config: { ...snap.config, row1: ["model"], row2: ["cost"], row3: [], row4: [], padding: 0, activityRows: 0 } };
  const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
  expect(renderRows(fixture, 80, theme, NOW).map(plain)).toEqual(["GPT-6.1 Sol medium "]);
  expect(fixture.widgets.model.spans).toHaveLength(1);
  fixture.widgets.cost.spans![0].text = "$0.23";
  expect(renderRows(fixture, 80, theme, NOW).map(plain)).toEqual(["GPT-6.1 Sol medium │ $0.23"]);
});

it("wraps the last left widget only when the combined line stops fitting", () => {
  const { theme } = recordingTheme();
  const text = (value: string) => ({ visible: true, spans: [{ kind: "text" as const, text: value }] });
  const fixture: Snapshot = { ...snap, config: { ...snap.config, row1: ["model", "cwd", "git"], row2: ["tokens", "context"], row3: [], row4: [], padding: 0, activityRows: 0 },
    widgets: { model: text("M".repeat(20)), cwd: text("P".repeat(40)), git: text("G".repeat(12)), tokens: text("152.6k tokens"), context: text("CTX70%") } };
  const render = (width: number) => renderRows(fixture, width, theme, NOW, "80t/s").map(row => row.replace(/\x1b\[[0-9;]*m/g, ""));
  const metrics = "80t/s │ 152.6k tokens │ CTX70%";
  const left = ["M".repeat(20), "P".repeat(40), "G".repeat(12)].join(" │ ");
  const exact = left + "  " + metrics;
  expect(render(exact.length)).toEqual([exact]);
  const rows = render(exact.length - 1);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("M".repeat(20) + " │ " + "P".repeat(40));
  expect(rows[0].endsWith(metrics)).toBe(true);
  expect(rows[1]).toBe("G".repeat(12));
});

it("combines narrow-screen widgets and metrics into one left-aligned wrapping flow", () => {
  const { theme } = recordingTheme();
  const text = (value: string) => ({ visible: true, spans: [{ kind: "text" as const, text: value }] });
  const fixture: Snapshot = { ...snap, config: { ...snap.config, row1: ["model", "cwd"], row2: ["tokens", "context"], row3: [], row4: [], padding: 0, activityRows: 0 },
    widgets: { model: text("MODEL"), cwd: text("PATH"), tokens: text("152.6k tokens"), context: text("CTX70%") } };
  const rows = renderRows(fixture, 40, theme, NOW, "80t/s").map(row => row.replace(/\x1b\[[0-9;]*m/g, ""));
  expect(rows[0]).toBe("MODEL │ PATH │ 80t/s");
  expect(rows[1]).toBe("152.6k tokens │ CTX70%");
  expect(rows.every(row => !row.startsWith(" ") && piVisibleWidth(row) <= 40)).toBe(true);
});

it("fits reserved and combined layouts by cell width, including ANSI, wide glyphs and padding", () => {
  const { theme } = recordingTheme();
  const fixture = { ...snap, activity: { ...snap.activity, tools: [], agents: [], todos: null } };
  for (const padding of [0, 2, 9]) {
    fixture.config = { ...snap.config, padding };
    for (let width = 1; width <= 160; width++) {
      const rows = renderRows(fixture, width, theme, NOW, "\x1b[36m界 80t/s\x1b[39m", ["\x1b[32m◇ lens ✓ clean\x1b[39m"]);
      expect(rows.every(row => piVisibleWidth(row) <= width)).toBe(true);
    }
  }
});

it("keeps activity out of metric-only rows when there are no left widgets", () => {
  const { theme } = recordingTheme();
  const fixture: Snapshot = { ...snap, widgets: {}, config: { ...snap.config, row1: [], row2: [], row3: [], row4: [], padding: 2, activityRows: 2 },
    activity: { tools: [], todos: null, agents: [{ name: "A".repeat(100), model: "m", startedAtMs: NOW }] } };
  const rows = renderRows(fixture, 80, theme, NOW, "80t/s");
  expect(rows.every(row => piVisibleWidth(row) <= 80)).toBe(true);
});

it("counts separators after zero-cell ANSI chips instead of clipping the next widget", () => {
  const { theme } = recordingTheme();
  const rows = wrapRow([], snap, 73, theme, 73, ["\x1b[36m\x1b[39m", "B".repeat(20), "C".repeat(50)]);
  expect(rows.join("\n")).toContain("C".repeat(50));
  expect(rows.every(row => piVisibleWidth(row) <= 73)).toBe(true);
});
