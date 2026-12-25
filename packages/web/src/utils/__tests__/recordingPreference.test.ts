// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { loadRecordingPreference, RECORD_RACES_BY_DEFAULT, saveRecordingPreference } from "../recordingPreference";

describe("レースを録画するかの保存", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("切り替えたことがなければ既定に従い、読んだだけでは保存しない", () => {
    expect(loadRecordingPreference()).toBe(RECORD_RACES_BY_DEFAULT);
    expect(window.localStorage.length).toBe(0);
  });

  it.each([true, false])("切り替えた値（%s）を読み戻せる", isOn => {
    saveRecordingPreference(isOn);
    expect(loadRecordingPreference()).toBe(isOn);
  });

  it("知らない値が保存されていたら既定に戻す", () => {
    saveRecordingPreference(!RECORD_RACES_BY_DEFAULT);
    const [key] = Object.keys(window.localStorage);
    window.localStorage.setItem(key, "maybe");
    expect(loadRecordingPreference()).toBe(RECORD_RACES_BY_DEFAULT);
  });
});
