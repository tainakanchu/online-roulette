import { describe, expect, it, vi } from "vitest";
import type * as THREE from "three";
import { GpuTimer, gpuName } from "../gpuTimer";

const TIME_ELAPSED = 0x88bf;
const GPU_DISJOINT = 0x8fbb;

function device() {
  let nanoseconds: number | null = null;
  let isLost = false;
  let isDisjoint = false;
  const open = new Set<number>();
  const gl = {
    QUERY_RESULT: 1,
    QUERY_RESULT_AVAILABLE: 2,
    createQuery: vi.fn(() => ({})),
    deleteQuery: vi.fn(),
    beginQuery: vi.fn((target: number) => {
      if (open.has(target)) throw new Error("A query is already active");
      open.add(target);
    }),
    endQuery: vi.fn((target: number) => {
      if (!open.delete(target)) throw new Error("No query is active");
    }),
    getQueryParameter: (_query: object, name: number) =>
      isLost ? null : name === gl.QUERY_RESULT ? nanoseconds : nanoseconds !== null,
    getParameter: (name: number) => (name === GPU_DISJOINT ? isDisjoint : null),
  };
  const has = vi.fn(() => true);
  const renderer = { getContext: () => gl, extensions: { has } } as unknown as THREE.WebGLRenderer;
  return {
    gl,
    has,
    timer: new GpuTimer(renderer),
    finish: (ms: number | null) => (nanoseconds = ms === null ? null : ms * 1e6),
    lose: (value: boolean) => (isLost = value),
    disjoint: (value: boolean) => (isDisjoint = value),
  };
}

describe("GPU の時間の計測", () => {
  it("結果が出るまで次を頼まず、数フレーム遅れてミリ秒で返す", () => {
    const { gl, timer, finish } = device();
    timer.begin();
    timer.end();
    expect(gl.beginQuery).toHaveBeenCalledWith(TIME_ELAPSED, expect.anything());
    for (let frame = 0; frame < 5; frame++) {
      expect(timer.read()).toBeUndefined();
      timer.begin();
      timer.end();
    }
    expect(gl.beginQuery).toHaveBeenCalledTimes(1);
    finish(12.5);
    expect(timer.read()).toBe(12.5);
    expect(timer.read()).toBeUndefined();
    finish(null);
    timer.begin();
    expect(gl.createQuery).toHaveBeenCalledTimes(1);
    timer.dispose();
    expect(gl.deleteQuery).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2, 3, 4])("結果が %i フレーム遅れても、4 フレームに 1 度の描画を偏りなく含む", latency => {
    const { gl, timer, finish } = device();
    const phases = [0, 0, 0, 0];
    let since = 0;
    finish(null);
    for (let frame = 0; frame < 1200; frame++) {
      if (frame - since >= latency) finish(1);
      timer.read();
      const count = gl.beginQuery.mock.calls.length;
      timer.begin();
      timer.end();
      if (gl.beginQuery.mock.calls.length > count) {
        phases[frame % 4]++;
        since = frame;
        finish(null);
      }
    }
    expect(Math.max(...phases) - Math.min(...phases)).toBeLessThanOrEqual(2);
  });

  it("GPU が無効と知らせた計測は捨てて、測り直す", () => {
    const { gl, timer, finish, disjoint } = device();
    timer.begin();
    timer.end();
    finish(900);
    disjoint(true);
    expect(timer.read()).toBeUndefined();
    disjoint(false);
    timer.begin();
    timer.end();
    finish(9);
    expect(gl.beginQuery).toHaveBeenCalledTimes(2);
    expect(timer.read()).toBe(9);
  });

  it("コンテキストが失われても止まらず、復帰したら新しい計測から始める", () => {
    const { gl, timer, finish, lose } = device();
    timer.begin();
    timer.end();
    lose(true);
    expect(timer.read()).toBeUndefined();
    lose(false);
    for (let frame = 0; frame < 2; frame++) {
      timer.begin();
      timer.end();
    }
    expect(gl.createQuery).toHaveBeenCalledTimes(2);
    finish(7);
    expect(timer.read()).toBe(7);
  });

  it("描画の途中で例外が出ても、次のフレームで計測を閉じる", () => {
    const { gl, timer } = device();
    timer.begin();
    timer.begin();
    timer.end();
    timer.end();
    expect(gl.beginQuery).toHaveBeenCalledTimes(1);
    expect(gl.endQuery).toHaveBeenCalledTimes(1);
  });

  it("測れないブラウザでは何も頼まない", () => {
    const { gl, has, timer } = device();
    has.mockReturnValue(false);
    timer.begin();
    timer.end();
    expect(timer.read()).toBeUndefined();
    expect(gl.createQuery).not.toHaveBeenCalled();
  });
});

it("GPU の名前は、伏せられているときだけ拡張で調べる", () => {
  const getExtension = vi.fn<() => object | null>(() => ({ UNMASKED_RENDERER_WEBGL: 2 }));
  const named = (renderer: string) => {
    const gl = { RENDERER: 1, getExtension, getParameter: (name: number) => (name === 1 ? renderer : "Apple GPU") };
    return gpuName({ getContext: () => gl } as unknown as THREE.WebGLRenderer);
  };
  expect(named("Radeon R9 200 Series, or similar")).toBe("Radeon R9 200 Series, or similar");
  expect(getExtension).not.toHaveBeenCalled();
  expect(named("WebKit WebGL")).toBe("Apple GPU");
  getExtension.mockReturnValue(null);
  expect(named("WebKit WebGL")).toBe("WebKit WebGL");
});
