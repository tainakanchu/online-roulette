import type { NewsHead } from "../src/components/horse-race/scene/newsHead";

// 放送の視線は首の回転や原稿の位置をもとに毎フレーム決まる。
// プレビューだけその計算の後に、顔に対する相対方向を上書きする。
export function gazeInspector(params: URLSearchParams, redraw: () => void) {
  const element = (id: string) => document.getElementById(id)!;
  const panel = document.getElementById("gazePanel")!;
  const toggle = document.getElementById("gazeShow") as HTMLButtonElement;
  const auto = document.getElementById("gazeAuto")!;
  const center = document.getElementById("gazeCenter")!;
  const x = element("gazeX") as HTMLInputElement;
  const y = element("gazeY") as HTMLInputElement;
  const horizontal = element("gazeHorizontal") as HTMLOutputElement;
  const vertical = element("gazeVertical") as HTMLOutputElement;
  let manual = params.has("gazeX") || params.has("gazeY");
  let open = params.get("gaze") === "1";
  x.value = params.get("gazeX") ?? "0";
  y.value = params.get("gazeY") ?? "0";
  const sync = () => {
    toggle.textContent = manual ? "視線・手動" : "視線・自動";
    auto.setAttribute("aria-pressed", String(!manual));
    const centered = manual && x.valueAsNumber === 0 && y.valueAsNumber === 0;
    center.setAttribute("aria-pressed", String(centered));
    horizontal.value = manual ? x.value : "―";
    vertical.value = manual ? y.value : "―";
  };
  const display = (enabled: boolean) => {
    toggle.disabled = !enabled;
    panel.hidden = !open || !enabled;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
  };
  toggle.onclick = () => {
    open = !open;
    display(true);
  };
  panel.oninput = () => {
    manual = true;
    sync();
  };
  const reset = (fixed: boolean) => {
    manual = fixed;
    x.value = y.value = "0";
    sync();
    redraw();
  };
  center.onclick = () => reset(true);
  auto.onclick = () => reset(false);
  element("gazeEyes").onclick = () => {
    (element("crop") as HTMLSelectElement).value = "eyes";
    (element("orbit") as HTMLInputElement).checked = false;
    (element("azimuth") as HTMLInputElement).value = "0";
    (element("elevation") as HTMLInputElement).value = "0";
    redraw();
  };
  sync();
  return {
    display,
    apply(head: Pick<NewsHead, "setGaze">) {
      if (!manual) return;
      // 両軸を端まで動かしても瞳孔が瞼の裏に消えないよう、可動域を楕円にする。
      const scale = Math.max(100, Math.hypot(x.valueAsNumber, y.valueAsNumber));
      head.setGaze((x.valueAsNumber * 2.2) / scale, (-y.valueAsNumber * 1.4) / scale);
    },
  };
}
