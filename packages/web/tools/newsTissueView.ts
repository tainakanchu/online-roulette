import { DoubleSide, MeshStandardMaterial, type Object3D, type SkinnedMesh } from "three";
import { newsCast } from "../src/components/horse-race/scene/newsCast";
import type { TissueState } from "../src/components/horse-race/scene/newsTissue";
import { labels, regions } from "./newsTissueRegions";

// スキニング後のワールド座標で比較すると、骨の回転も皮下の動きに含まれてしまう。
function displacementMap() {
  const map = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.89 });
  map.onBeforeCompile = shader => {
    shader.vertexShader =
      "attribute vec3 tissueRest; varying float shiftMM;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nshiftMM=1000.*distance(position,tissueRest);"
      );
    shader.fragmentShader =
      "varying float shiftMM;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         vec3 low = mix(vec3(.021,.041,.083), vec3(.02,.52,.49), clamp(shiftMM/1.5,0.,1.));
         vec3 mid = mix(low,vec3(.95,.57,.08),clamp((shiftMM-1.5)/1.5,0.,1.));
         diffuseColor.rgb = mix(mid,vec3(.98,.087,.048),clamp((shiftMM-3.)/1.5,0.,1.));`
      );
  };
  return map;
}

export function tissueInspector(scene: Object3D, params: URLSearchParams, redraw: () => void) {
  const panel = document.getElementById("tissuePanel")!;
  const show = document.getElementById("tissueShow") as HTMLButtonElement;
  const close = document.getElementById("tissueClose")!;
  const details = document.getElementById("tissueDetails") as HTMLDetailsElement;
  const person = document.getElementById("tissuePerson")!;
  const total = document.getElementById("tissueMax")!;
  const table = document.getElementById("tissueParts") as HTMLTableSectionElement;
  const muscle = document.getElementById("muscle") as HTMLInputElement;
  const fat = document.getElementById("fat") as HTMLInputElement;
  const color = document.getElementById("tissueColor") as HTMLInputElement;
  const clothes = document.getElementById("clothes") as HTMLInputElement;
  const map = displacementMap();
  const cast = Object.entries(newsCast).map(([id, bio]) => {
    const body = scene.getObjectByName(id)!.getObjectByName("BaseLayer") as SkinnedMesh;
    body.geometry.setAttribute("tissueRest", body.geometry.attributes.position.clone());
    return { id, name: bio.name, state: () => body.userData.tissue as TissueState | undefined };
  });
  const rows = regions.map(key => {
    const row = table.insertRow();
    const title = document.createElement("th");
    title.scope = "row";
    title.textContent = labels[key];
    row.append(title);
    return { key, muscle: row.insertCell(), fat: row.insertCell() };
  });
  muscle.checked = params.get("muscle") !== "0";
  fat.checked = params.get("fat") !== "0";
  const compact = matchMedia("(max-width: 650px)");
  details.open = !compact.matches;
  compact.onchange = () => {
    details.open = !compact.matches;
  };
  color.checked = params.get("tissueMap") === "1";
  let active = params.get("tissue") === "1" || color.checked;
  const showMap = () => {
    if (color.checked) clothes.checked = false;
  };
  showMap();
  color.oninput = showMap;
  clothes.addEventListener("input", () => {
    if (clothes.checked) color.checked = false;
  });
  let subject = "";
  const apply = () => {
    for (const actor of cast) {
      const state = actor.state();
      const unavailable = state === undefined;
      if (unavailable) continue;
      state.muscle = muscle.checked;
      state.fat = fat.checked;
    }
  };
  const put = (element: HTMLElement, text: string) => {
    const changed = element.textContent !== text;
    if (changed) element.textContent = text;
  };
  const display = (id: string) => {
    subject = id;
    const actor = cast.find(a => a.id === id);
    const state = actor?.state();
    const canInspect = Boolean(actor && state);
    const availabilityChanged = show.disabled !== !canInspect || !show.title;
    if (availabilityChanged) {
      show.disabled = !canInspect;
      show.title = canInspect ? "体の変形を比較" : "人物を1人選択してください";
    }
    const visible = active && canInspect;
    const visibilityChanged = panel.hidden !== !visible;
    if (visibilityChanged) {
      panel.hidden = !visible;
      show.setAttribute("aria-expanded", String(visible));
    }
    const skip = !visible || !state || !actor;
    if (skip) return;
    put(person, actor.name);
    put(total, state.totalMM.toFixed(2));
    for (const row of rows) {
      const values = state.regions[row.key];
      put(row.muscle, values.muscleMM.toFixed(2));
      put(row.fat, values.fatMM.toFixed(2));
    }
  };
  const toggle = (open: boolean) => {
    active = open;
    display(subject);
    const reveal = open && compact.matches;
    if (reveal) panel.scrollIntoView({ block: "nearest" });
    redraw();
  };
  show.onclick = () => toggle(!active);
  close.onclick = () => {
    toggle(false);
    show.focus();
  };
  document.addEventListener("keydown", event => {
    const escape = active && event.key === "Escape";
    if (escape) toggle(false);
  });
  return { apply, display, overlay: () => (active && color.checked ? map : undefined) };
}
