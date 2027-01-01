import { afterEach, expect, it, vi } from "vitest";
import { StepQueue } from "../stepQueue";

afterEach(() => vi.restoreAllMocks());

/** 何を、どの順で行ったか */
function journal() {
  const done: string[] = [];
  const work = (name: string, steps: number) =>
    function* () {
      for (let i = 1; i <= steps; i++) {
        done.push(`${name}${i}`);
        if (i < steps) yield;
      }
    };
  return { done, work };
}

it("置き換えや破棄で結果を返せなくなった作業だけ一度ずつ通知する", () => {
  const queue = new StepQueue();
  const { work } = journal();
  const discarded = vi.fn();
  queue.add("studio", work("old", 2), () => discarded("old"));
  queue.step();
  queue.add("studio", work("new", 1), () => discarded("new"));
  queue.step();
  queue.add("actor", work("lead", 3), () => discarded("lead"));
  queue.step();
  queue.add("crew", work("crew", 1), () => discarded("crew"));
  queue.clear();
  queue.clear();
  expect(discarded.mock.calls).toEqual([["old"], ["lead"], ["crew"]]);
  expect(queue.isEmpty).toBe(true);
});

it("頼まれた順に、1 歩で 1 つずつ進める", () => {
  const { done, work } = journal();
  const queue = new StepQueue();
  expect(queue.isEmpty).toBe(true);
  queue.step();
  queue.add("stand", work("stand", 3));
  queue.add("gate", () => void done.push("gate"));
  const seen = [];
  while (!queue.isEmpty) {
    queue.step();
    seen.push(done.length);
  }
  expect(done).toEqual(["stand1", "stand2", "stand3", "gate"]);
  expect(seen).toEqual([1, 2, 3, 4]);
});

it("急ぐときは、やりかけのものから残りをすべて済ませる。途中で増えた分も残さない", () => {
  const { done, work } = journal();
  const queue = new StepQueue();
  queue.add("stand", work("stand", 3));
  queue.add("props", () => {
    done.push("props");
    queue.add("marks", work("marks", 2));
  });
  queue.step();
  queue.finish();
  expect(done).toEqual(["stand1", "stand2", "stand3", "props", "marks1", "marks2"]);
  expect(queue.isEmpty).toBe(true);
});

it("同じ名前で頼み直すと、待っているものとも、やりかけのものとも入れ替わる", () => {
  const { done, work } = journal();
  const queue = new StepQueue();
  queue.add("field", work("old", 3));
  queue.add("gate", work("gate", 1));
  queue.step();
  queue.add("field", work("new", 2));
  queue.add("field", work("newest", 2));
  queue.finish();
  // 途中まで組んだ古い方の続きは行わず、頼み直した分は列の最後に回る
  expect(done).toEqual(["old1", "gate1", "newest1", "newest2"]);
});

it("手順の中から自分を頼み直しても、続きは新しい方だけになる", () => {
  const { done, work } = journal();
  const queue = new StepQueue();
  queue.add("gate", function* () {
    done.push("first");
    queue.add("gate", work("again", 2));
    yield;
    done.push("never");
  });
  queue.finish();
  expect(done).toEqual(["first", "again1", "again2"]);
});

it("1 つ失敗しても、残りは用意する", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { done, work } = journal();
  const queue = new StepQueue();
  queue.add("extras", function* () {
    yield;
    throw new Error("part is missing");
  });
  queue.add("props", () => {
    throw new Error("part is missing");
  });
  queue.add("gate", work("gate", 1));
  queue.finish();
  expect(done).toEqual(["gate1"]);
  expect(warn.mock.calls.map(([message]) => message)).toEqual(["Failed to prepare extras", "Failed to prepare props"]);
});

it("片付けたら、やりかけのものも待っているものも行わない", () => {
  const { done, work } = journal();
  const queue = new StepQueue();
  queue.add("stand", work("stand", 3));
  queue.add("gate", work("gate", 1));
  queue.step();
  queue.clear();
  expect(queue.isEmpty).toBe(true);
  queue.finish();
  expect(done).toEqual(["stand1"]);
});
