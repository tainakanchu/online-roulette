import { describe, expect, it, vi } from "vitest";
import { render } from "ink-testing-library";
import { ConfirmSpin } from "../components/ConfirmSpin.js";
import { OptionsInput } from "../components/OptionsInput.js";
import { GroupList } from "../components/GroupDivision.js";
import { RaceCard } from "../components/HorseRace.js";
import { buildRaceField } from "../lib/race.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("GroupList", () => {
  it("shows every group with its members", () => {
    const { lastFrame } = render(
      <GroupList
        groups={[
          { label: "Fire 🔥", color: "#FF6B6B", items: ["Alice", "Bob"] },
          { label: "Water 💧", color: "#4169E1", items: ["Carol"] },
        ]}
      />
    );
    const frame = lastFrame() ?? "";
    expect(frame).toContain("Fire 🔥 (2)");
    expect(frame).toContain("Water 💧 (1)");
    expect(frame).toContain("• Alice");
    expect(frame).toContain("• Carol");
  });
});

describe("RaceCard", () => {
  it("lists the runners", () => {
    const field = buildRaceField(["Deep", "Gold"], 2400, 20);
    const { lastFrame } = render(<RaceCard field={field} distance={2400} overflow={1} />);
    const frame = lastFrame() ?? "";
    expect(frame).toContain("2400m · 2 runners");
    expect(frame).toContain("1 entry over the limit");
    expect(frame).toMatch(/1\s+\S*\s+Deep/);
  });
});

describe("ConfirmSpin", () => {
  it("starts on Enter and shuffles on S", async () => {
    const onSpin = vi.fn();
    const onShuffle = vi.fn();
    const { stdin, lastFrame } = render(
      <ConfirmSpin options={["A", "B", "C"]} onSpin={onSpin} onShuffle={onShuffle} actionLabel="divide" />
    );
    expect(lastFrame()).toContain("Enter to divide, S to shuffle");
    await tick();
    stdin.write("s");
    await tick();
    expect(onShuffle).toHaveBeenCalledTimes(1);
    expect([...onShuffle.mock.calls[0][0]].sort()).toEqual(["A", "B", "C"]);
    stdin.write("\r");
    await tick();
    expect(onSpin).toHaveBeenCalledTimes(1);
  });
});

describe("OptionsInput", () => {
  it("collects items until Enter on an empty line", async () => {
    const onSubmit = vi.fn();
    const { stdin, lastFrame } = render(
      <OptionsInput initialItems={["Alice"]} onSubmit={onSubmit} minItems={3} />
    );
    await tick();
    expect(lastFrame()).toContain("At least 3 options required");
    for (const key of ["B", "o", "b", "\r"]) {
      stdin.write(key);
      await tick();
    }
    // 改行を含む塊（速い入力・ペースト）も 1 行 1 項目
    stdin.write("Carol\rDave\r");
    await tick();
    expect(lastFrame()).toContain("4. Dave");
    stdin.write("\r");
    await tick();
    expect(onSubmit).toHaveBeenCalledWith(["Alice", "Bob", "Carol", "Dave"]);
  });
});
