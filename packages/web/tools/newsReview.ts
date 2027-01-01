import { previewSeat } from "./newsSeatView";
import { hairInspector } from "./newsHairView";
import { gazeInspector } from "./newsGazeView";
import { sampleExpression } from "./newsExpressions";
import { turntableAngle, turntableHead, turntableTime } from "./newsTurntable";
import { tissueInspector } from "./newsTissueView";
import { sampleAction, stride, cycleSeconds, type NewsAction } from "../src/components/horse-race/scene/newsActions";
import { sampleFrame } from "../src/components/horse-race/scene/newsDance";
import { loadChoreography } from "../src/components/horse-race/scene/newsEnding";
import { showPerformer } from "../src/components/horse-race/scene/newsInShot";
// Vite 開発時専用。モデル、照明、トーンマッピング、カンペは本編と共通。
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { NewsStudio, createNewsScreens, loadNewsModels } from "../src/components/horse-race/scene/newsStudio";
import { newsCast } from "../src/components/horse-race/scene/newsCast";
import type { NewsWind } from "../src/components/horse-race/scene/newsWind";
import { NewsHead } from "../src/components/horse-race/scene/newsHead";
import type { NewsShot } from "../src/utils/raceNews";

const canvas = document.querySelector("canvas")!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
const [models, dance] = await Promise.all([
  loadNewsModels({ fittingRoom: true }),
  loadChoreography().catch(error => {
    console.warn("ダンスの動作データを読み込めませんでした", error);
    document.querySelector('#action option[value="dance"]')?.remove();
  }),
]);
const room = new RoomEnvironment();
const pmrem = new THREE.PMREMGenerator(renderer);
const light = pmrem.fromScene(room, 0.04);
pmrem.dispose();
room.dispose();
const studio = new NewsStudio(renderer, models, createNewsScreens(models), light.texture);
studio.setOnAir(true);
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
document.querySelector("form")!.addEventListener("submit", event => event.preventDefault());
const words = new Intl.Segmenter("ja", { granularity: "word" });
function cardLines(text: string) {
  const short = Array.from(text).length <= 7;
  if (short) return [text];
  // 文字数だけで割ると、番組名や「スタジオ」の途中で改行してしまう。
  const middle = text.length / 2;
  const breaks = Array.from(words.segment(text))
    .filter(
      token => token.index > 0 && !/^(から|まで|です|ます|と|で|が|に|を|は|の|へ|！|？|。|、)$/.test(token.segment)
    )
    .map(token => token.index);
  breaks.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
  const split = breaks[0] ?? Array.from(text).slice(0, 7).join("").length;
  return [text.slice(0, split), text.slice(split)];
}
studio.setInfo({
  photo: null,
  race: "中山記念",
  winner: "1",
  course: "芝 1800 m",
  time: "1:47.2",
  resultTitle: "レース結果",
  corner: "RACING",
  rows: [],
  get cueCardHolder() {
    const holder = field("holder").value;
    return holder === "main" || holder === "sub" ? holder : "AD";
  },
  cueCard: seconds => {
    const custom = field("cueText").value.trim();
    const text = custom || `${Math.ceil(seconds)}秒前`;
    const lines = cardLines(text);
    return { lines, accent: [lines.length - 1] };
  },
});
const set = studio.scene.children.filter(item => !(item instanceof THREE.Light) && item.type !== "Object3D");
const isPerformer = (object: THREE.Object3D) => ["AnchorM", "AnchorF", "AD"].includes(object.name);
const scenery = set.filter(object => !isPerformer(object));
// 動画のターンテーブルでは光源とレンズを固定して人物が回転する。
const poses = new Map(
  set
    .filter(isPerformer)
    .map(person => [person, { position: person.position.clone(), rotation: person.quaternion.clone() }])
);
const axis = new THREE.Vector3(0, 1, 0);
const pivot = new THREE.Vector3();
const rigs = set.filter(isPerformer).map(object => {
  const helper = new THREE.SkeletonHelper(object);
  const lines = helper.material as THREE.LineBasicMaterial;
  lines.depthTest = lines.depthWrite = false;
  lines.transparent = true;
  lines.vertexColors = false;
  lines.color.set("#59f9ea");
  lines.toneMapped = false;
  helper.renderOrder = 30;
  const markers = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    new THREE.MeshBasicMaterial({
      color: "#ffd478",
      toneMapped: false,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
    helper.bones.length
  );
  markers.frustumCulled = false;
  markers.renderOrder = 31;
  const matrix = new THREE.Matrix4();
  studio.scene.add(helper, markers);
  const update = (visible: boolean) => {
    helper.visible = markers.visible = visible;
    if (!visible) return;
    object.updateWorldMatrix(true, true);
    helper.bones.forEach((joint, i) => {
      const small = joint.parent?.name.startsWith("Wrist") || /[123][LR]$/.test(joint.name);
      const radius = small ? 0.0023 : 0.006;
      matrix.makeScale(radius, radius, radius).copyPosition(joint.matrixWorld);
      markers.setMatrixAt(i, matrix);
    });
    markers.instanceMatrix.needsUpdate = true;
  };
  return { update, subject: object.name };
});
const sweep = document.createElement("canvas");
sweep.width = 16;
sweep.height = 256;
const context = sweep.getContext("2d")!;
const gradient = context.createLinearGradient(0, 0, 0, 256);
for (const [y, colour] of [
  [0, "#9b9794"],
  [0.37, "#a6a3a0"],
  [0.74, "#a6a3a0"],
  [0.83, "#bdbab7"],
  [1, "#cecac7"],
] as const)
  gradient.addColorStop(y, colour);
context.fillStyle = gradient;
context.fillRect(0, 0, 16, 256);
const cyclorama = new THREE.CanvasTexture(sweep);
cyclorama.colorSpace = THREE.SRGBColorSpace;
const backdrop = new THREE.Color("#687380");
const background = studio.scene.background;
const chair = studio.scene.getObjectByName("ChairL")!.clone();
const settleSeat = previewSeat(chair, studio.scene.getObjectByName("SuitM"));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.35 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
const grid = new THREE.GridHelper(24, 60, 0x8a9aaa, 0x8293a2);
studio.scene.add(chair, floor, grid);

const showHair = hairInspector(studio.scene);
// 着衣用の材質は足元の高さで靴下やストッキングの色を切り替える。
// 全面を確認するときだけ専用の不透明な布に替え、戻すときは元の材質をそのまま使う。
const inner = new THREE.MeshStandardMaterial({ color: 0x353d47, roughness: 0.89, side: THREE.DoubleSide });
const baseLayers = studio.scene
  .getObjectsByProperty("name", "BaseLayer")
  .filter((object): object is THREE.SkinnedMesh => object instanceof THREE.SkinnedMesh)
  .map(mesh => ({ mesh, dressed: mesh.material }));
const cueCards = ["AnchorM", "AnchorF", "AD"].map(id => studio.scene.getObjectByName(id + "_Card")!);
const crewSkin = studio.scene.getObjectByName("AD")!.getObjectByName("Skin") as THREE.SkinnedMesh;
// AD の原点は両肩の中央。直前に歩いていた場合の腰の揺れを拾わないよう初期位置を使う。
const crewSeatX = crewSkin.skeleton.getBoneByName("Pelvis")!.position.x;
const crewHands = crewSkin.material as THREE.MeshPhysicalMaterial;
// 半袖の境目は三角形の辺に沿う。確認中だけ腕に沿った座標で袖口を決め、
// 手指の材質と元のスキニングは保ったまま前腕まで肌着で覆う。
const crewSleeves = crewHands.clone();
crewSleeves.side = THREE.DoubleSide;
crewSleeves.defines = { ...crewHands.defines, USE_UV1: "" };
crewSleeves.onBeforeCompile = (shader, renderer) => {
  crewHands.onBeforeCompile(shader, renderer);
  shader.uniforms.uInnerColor = { value: inner.color };
  shader.vertexShader =
    "varying float vSleeve;\n" +
    shader.vertexShader.replace(
      "#include <uv_vertex>",
      "#include <uv_vertex>\nvSleeve = abs(uv1.x) > .5 ? 1. : uv1.y;"
    );
  shader.fragmentShader =
    "varying float vSleeve; uniform vec3 uInnerColor;\n" +
    shader.fragmentShader
      .replace(
        "#include <normal_fragment_begin>",
        `float visibleHand = smoothstep(.918, .922, vSleeve);
     diffuseColor.rgb = mix(uInnerColor, diffuseColor.rgb, visibleHand);
     roughnessFactor = mix(.89, roughnessFactor, visibleHand);
     detail.a = mix(.5, detail.a, visibleHand);
     #include <normal_fragment_begin>`
      )
      .replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
        material.specularColor = mix(vec3(.04), material.specularColor, visibleHand);
        material.specularColorBlended = mix(vec3(.04), material.specularColorBlended, visibleHand);`
      )
      .replace(
        "float cosine = dot(n, light.direction);",
        "if (vSleeve < .92) return;\nfloat cosine = dot(n, light.direction);"
      );
};
crewSleeves.customProgramCacheKey = () => crewHands.customProgramCacheKey() + ":inner";
// 静止状態の辺を複製すると、風で動く布と関節で曲がる袖の両方からずれる。
// 同じ頂点・骨を参照する線を子にして、衣装の表示切替や影は元の面に任せる。
const clothWires = ["StudioBlouse", "Skirt"].map(name => {
  const garment = studio.scene.getObjectByName("AnchorF")!.getObjectByName(name) as THREE.SkinnedMesh;
  const lines = new THREE.MeshBasicMaterial({
    color: name === "StudioBlouse" ? 0x102c47 : 0x9affeb,
    wireframe: true,
    toneMapped: false,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  lines.onBeforeCompile = shader => {
    // 深度テストを切ると背面の線が透けるため、表面とのちらつきだけを避ける。
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      "#include <project_vertex>\ngl_Position.z -= .000009*gl_Position.w;"
    );
  };
  const wire = new THREE.SkinnedMesh(garment.geometry, lines);
  wire.bind(garment.skeleton, garment.bindMatrix);
  wire.frustumCulled = false;
  wire.renderOrder = 1;
  wire.visible = false;
  garment.add(wire);
  return wire;
});
const params = new URLSearchParams(location.search);
const actor = params.get("subject");
const profiles = document.getElementById("profiles")!;
function showCast(visible: boolean) {
  profiles.hidden = !visible;
  field("cast").setAttribute("aria-expanded", String(visible));
}
for (const [role, person] of Object.entries(newsCast)) {
  const label = document.querySelector(`#subject option[value="${role}"]`)!;
  label.textContent += "・" + person.name.split(" ")[0];
  const card = document.createElement("section");
  const text = (tag: string, body: string, parent: HTMLElement = card) => {
    const elem = document.createElement(tag);
    elem.textContent = body;
    parent.append(elem);
    return elem;
  };
  text("div", person.role).className = "role";
  const title = text("h3", person.name);
  text("small", "　" + person.reading, title);
  text(
    "small",
    `${person.age}歳　${person.gender}　${person.nationality}人　${person.hometown}出身　${person.heightCm} cm`
  );
  for (const part of [person.background, person.manner, person.wardrobe]) text("p", part);
  field("bios").append(card);
}
showCast(params.get("cast") === "1");
field("cast").onclick = () => showCast(Boolean(profiles.hidden));
field("closeProfiles").onclick = () => showCast(false);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") showCast(false);
});
const wind: NewsWind = { speed: 0, direction: 0, gusts: true };
field("gusts").checked = params.get("gusts") !== "0";
const from = params.get("from");
if (from && Array.from(document.querySelectorAll("#from option")).some(o => o.getAttribute("value") === from))
  field("from").value = from;
const speed = Number(params.get("wind"));
if (params.has("wind") && Number.isFinite(speed)) field("wind").value = String(speed);
let pulse = 0;
const playWind = () => {
  field("motion").checked = true;
};
for (const name of ["from", "wind", "gusts"]) field(name).addEventListener("input", playWind);
field("burst").onclick = () => {
  pulse = 1.65;
  playWind();
  redraw();
};
field("calm").onclick = () => {
  pulse = 0;
  field("wind").value = "0";
  playWind();
  redraw();
};
if (
  actor &&
  Array.from(document.querySelectorAll("#subject option")).some(option => option.getAttribute("value") === actor)
)
  field("subject").value = actor;
const selected = params.get("action");
const valid =
  selected && Array.from(document.querySelectorAll("#action option")).some(o => o.getAttribute("value") === selected);
if (valid) field("action").value = selected;
field("motion").checked = params.get("paused") !== "1" && (params.has("play") || !!valid || speed > 0);
if (valid) field("crop").value = "full";
field("talk").checked = params.has("talk");
if (selected === "cue") field("crop").value = "bust";
field("cueText").value = Array.from(params.get("cueText") ?? "")
  .slice(0, 14)
  .join("");
const holder = params.get("holder");
if (holder === "main" || holder === "sub") field("holder").value = holder;
field("holdCard").checked = params.get("card") === "1";
field("orbit").checked = params.has("orbit");
field("tracking").checked = params.get("tracking") !== "0";
field("joints").checked = params.has("joints");
field("clothWire").checked = params.get("clothWire") === "1";
for (const id of ["hair", "clothes", "jacket", "mic", "equipment"]) field(id).checked = params.get(id) !== "0";
const tissue = tissueInspector(studio.scene, params, redraw);
const gaze = gazeInspector(params, redraw);
const defaultOutfit = () => {
  field("jacket").checked = field("subject").value !== "AnchorF";
};
if (!params.has("jacket")) defaultOutfit();
field("subject").addEventListener("input", defaultOutfit);
for (const id of ["crop", "azimuth", "elevation", "expression", "strength", "hairView"]) {
  const value = params.get(id);
  if (value) field(id).value = value;
}
const elevation = field("elevation");
let explicitElevation = params.has("elevation");
elevation.addEventListener("input", () => {
  explicitElevation = true;
});
let previous = 0,
  frame = 0,
  elapsed = 0;
let lastCut = "";
const startTime = Number(params.get("time"));
let actionTime = Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
const danceFrame = field("danceFrame");
if (dance) {
  danceFrame.max = String(dance.tracks.length - 1);
  const seek = () => {
    field("motion").checked = false;
    actionTime = danceFrame.valueAsNumber / dance.fps;
  };
  const startFrame = Number(params.get("frame"));
  const cueFrame = selected === "dance" && params.has("frame") && Number.isFinite(startFrame);
  if (cueFrame) {
    danceFrame.valueAsNumber = startFrame;
    actionTime = danceFrame.valueAsNumber / dance.fps;
  }
  danceFrame.addEventListener("input", seek);
  for (const [button, step] of [
    ["prevFrame", -1],
    ["nextFrame", 1],
  ] as const) {
    field(button).onclick = () => {
      danceFrame.valueAsNumber += step;
      seek();
      redraw();
    };
  }
}
let orbitTime = actionTime;
let lastOrbitAngle = params.has("azimuth") ? undefined : 0;
let lastAction = "";
const followsArm = (crop: string) => crop === "armL" || crop === "armR";
const followsHand = (crop: string) => crop === "hands" || crop === "handsR" || crop === "handsBoth";
function onAction() {
  field("motion").checked = true;
  const action = field("action").value;
  const crop = field("crop").value;
  const limb = followsArm(crop) || followsHand(crop);
  const fullBody =
    !limb && crop !== "shoulder" && ["tpose", "stand", "walk", "sit", "sequence", "raise", "dance"].includes(action);
  if (fullBody) field("crop").value = "full";
  if (action === "cue") {
    if (!limb) field("crop").value = "bust";
    field("equipment").checked = true;
    field("clothes").checked = true;
  }
  if (action === "explain" && field("subject").value === "AD") field("subject").value = "AnchorM";
}
field("action").addEventListener("input", onAction);
function previewFace(head: NewsHead, choice: string, time: number) {
  const strength = field("strength").valueAsNumber / 100;
  const { jaw, closure, smile, articulation } = sampleExpression(choice, time, strength, field("blink").checked);
  head.setExpression(jaw, closure, smile, articulation);
}
field("expression").addEventListener("input", () => {
  const reel = field("expression").value === "reel";
  if (reel) {
    actionTime = 0;
    field("motion").checked = true;
  }
  if (field("expression").value !== "auto") field("crop").value = "head";
});
function draw(now: number) {
  const interval = previous ? (now - previous) / 1000 : 0;
  const dt = Math.min(0.1, interval);
  previous = now;
  const moving = field("motion").checked;
  const subject = field("subject").value;
  const head = studio.scene.getObjectByName(`${subject}_Head`) as NewsHead | undefined;
  const crop = field("crop").value;
  const crew = subject === "AD";
  const action = head ? (field("action").value as NewsAction | "dance") : "program";
  const tpose = action === "tpose";
  const preview = action !== "program";
  if (lastAction && lastAction !== action) actionTime = 0;
  lastAction = action;
  if (moving) actionTime += dt;
  const subjectRoot = studio.scene.getObjectByName(subject);
  const orbit = field("orbit").checked && head;
  const referenceOrbit = orbit && tpose && subject === "AnchorF";
  const azimuthControl = field("azimuth");
  const degrees = Number(azimuthControl.value);
  if (referenceOrbit) {
    const seek = degrees !== lastOrbitAngle;
    if (seek) orbitTime = turntableTime(degrees);
    // 物理演算用の時間上限を適用すると描画が重いときに元動画より遅れる。
    orbitTime += Math.max(0, interval);
    lastOrbitAngle = turntableAngle(orbitTime);
    azimuthControl.value = String(lastOrbitAngle);
  } else {
    lastOrbitAngle = undefined;
    if (orbit) azimuthControl.value = String((degrees + dt * (tpose ? 360 / 18.17 : 40)) % 360);
  }
  const angle = THREE.MathUtils.degToRad(Number(azimuthControl.value));
  for (const [root, pose] of poses) {
    root.quaternion.copy(pose.rotation);
    root.position.copy(pose.position);
    const spin = tpose && root === subjectRoot;
    if (!spin) continue;
    pivot
      .set(0, 0, crew ? 0.095 : 0.39)
      .applyQuaternion(pose.rotation)
      .add(pose.position);
    root.position.sub(pivot).applyAxisAngle(axis, -angle).add(pivot);
    root.rotateY(-angle);
  }
  chair.visible = !!head && action === "sit";
  floor.visible = !!head && ["tpose", "stand", "walk", "sit"].includes(action);
  floor.material.opacity = tpose ? 0.053 : 0.35;
  grid.visible = !tpose && floor.visible && action !== "stand";
  if (head && subjectRoot) {
    chair.position.copy(subjectRoot.position);
    chair.rotation.copy(subjectRoot.rotation);
    if (crew) chair.translateX(crewSeatX).translateZ(-0.36);
    if (chair.visible) settleSeat(subject, sampleAction("sit", actionTime, crew).stand);
    grid.position.y = floor.position.y = subjectRoot.position.y;
  }
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  const resized = canvas.width !== width || canvas.height !== height;
  if (resized) {
    renderer.setSize(width, height, false);
    studio.setSize(width, height);
  }
  // 人物の表示はスタジオ側で切り替える。先に visible を書き換えると
  // 試着を終えた瞬間に髪や衣装が休止中の動きを引き継いでしまう。
  for (const object of scenery) object.visible = !head;
  field("action").disabled = !head;
  gaze.display(!!head);
  field("jacket").disabled = !head || crew || !field("clothes").checked;
  const clothes = field("clothes").checked;
  const accessories = clothes && !tpose;
  field("mic").disabled = !accessories;
  field("equipment").disabled = !accessories;
  const showEquipment = accessories && field("equipment").checked;
  crewSkin.material = clothes ? crewHands : crewSleeves;
  const broadcast = !head && subject !== "wall";
  const optionalCard = crew && (action === "stand" || action === "walk" || action === "sit");
  const holding = optionalCard && showEquipment && field("holdCard").checked;
  document.getElementById("gripControl")!.hidden = !optionalCard;
  field("holdCard").disabled = !showEquipment;
  document.getElementById("holderControl")!.hidden = !broadcast;
  document.getElementById("cueControl")!.hidden = !broadcast && action !== "cue" && !holding;
  // 紙だけを隠すと座っても両手が空中のカンペを握り続ける。小物と別に握りまで切り替える。
  for (const card of cueCards) {
    card.userData.releaseGrip = optionalCard ? !holding : !showEquipment && (action === "cue" || broadcast);
  }
  const jacket = field("jacket").checked && clothes;
  const inspectionMaterial = head ? (tissue.overlay() ?? inner) : inner;
  for (const { mesh, dressed } of baseLayers) {
    mesh.geometry.setDrawRange(0, clothes ? mesh.userData.dressed : Infinity);
    mesh.material = clothes ? dressed : inspectionMaterial;
  }
  studio.scene.traverse(object => {
    const { layer, garment, underJacket } = object.userData;
    if (!layer || layer === "body") return;
    const sub = object.userData.person === "AnchorF";
    const showJacket = head ? jacket : !sub;
    const attached = garment === "Jacket" || (garment === "Microphone" && !sub) || garment === "Blouse";
    const shirt = underJacket || garment === "StudioTop";
    object.visible = field(layer).checked && (!attached || showJacket) && (!shirt || !showJacket);
    const hideAccessory = !accessories && (layer === "equipment" || layer === "mic");
    if (hideAccessory) object.visible = false;
  });
  field("hairView").disabled = !field("hair").checked;
  showHair(field("hairView").value || "beauty", field("hair").checked);
  const wireControl = field("clothWire");
  const inspectClothes = subject === "AnchorF" && clothes;
  wireControl.disabled = !inspectClothes;
  if (!inspectClothes) wireControl.checked = false;
  for (const wire of clothWires) wire.visible = wireControl.checked && wire.parent!.visible;
  studio.scene.background = tpose ? cyclorama : head ? backdrop : background;
  studio.previewSubject = head ? subjectRoot : undefined;
  const shot = head ? "twoShot" : (subject as NewsShot);
  const phase = moving && !preview ? Math.floor(elapsed / 2) % 2 : 0;
  const cut = [subject, action, phase, moving, field("talk").checked].join("/");
  if (lastCut !== cut) {
    lastCut = cut;
    elapsed = phase * 2;
    const speaker = subject === "AnchorF" || subject === "subSingle" ? "sub" : "main";
    studio.setSegment(
      {
        id: subject === "closing" ? "closing" : phase ? "comment" : "headline",
        seconds: 6,
        shot,
        speaker: moving && field("talk").checked ? speaker : null,
        telop: null,
        script: null,
        wall: shot === "wall" ? "result" : "logo",
      },
      10
    );
  }
  if (moving) elapsed += dt;
  if (moving) pulse = Math.max(0, pulse - dt);
  const air = Number(field("wind").value);
  const burst = THREE.MathUtils.smoothstep(pulse, 0, 0.92) * (1 - THREE.MathUtils.smoothstep(pulse, 1.31, 1.65));
  wind.speed = THREE.MathUtils.lerp(air, 12, burst);
  wind.direction = Number(field("from").value);
  wind.gusts = field("gusts").checked;
  field("windSpeed").value = wind.speed.toFixed(1) + " m/s";
  tissue.apply();
  const referenceTurn = tpose && subject === "AnchorF";
  document.getElementById("trackingControl")!.hidden = !referenceTurn;
  const track = referenceTurn && field("tracking").checked;
  // 元動画は全身を収める高さから顔を見上げる。水平の接写では
  // 正面の目・口が3〜4画素下がり、横顔だけが合う。角度は全周で固定する。
  const matchHead = track && crop === "head";
  if (!explicitElevation) elevation.value = matchHead ? "-6" : "0";
  const headPose = track
    ? turntableHead(referenceOrbit ? orbitTime : turntableTime(Number(azimuthControl.value)))
    : undefined;
  document.getElementById("danceControl")!.hidden = action !== "dance";
  if (action === "dance" && dance) {
    const at = (actionTime * dance.fps) % dance.tracks.length;
    // 再生中はコマ番号を読みやすく保つ。停止中は目盛りの間の補間姿勢も選べる。
    danceFrame.valueAsNumber = moving ? Math.floor(at + 1e-7) : at;
    field("danceNumber").value = danceFrame.value;
    const { actors } = sampleFrame(dance, at);
    // 本番のカメラでは登場前や見切れた腕を確認できない。元の立ち位置で選んだ人だけを動かす。
    for (const [i, person] of studio.performers.entries()) {
      const visible = person && showPerformer(person, person.group === subjectRoot);
      if (visible) person.update(moving ? dt : 0, actors[i], wind);
    }
  } else {
    const pose = action === "dance" ? "stand" : action;
    studio.update(moving ? elapsed - phase * 2 : head ? 0 : 1.8, pose, actionTime, wind, headPose);
  }
  tissue.display(subject);
  // 動作側がカンペの表示を毎フレーム決め直すため、確認画面の指定を最後に重ねる。
  for (const card of cueCards) card.visible &&= showEquipment;
  for (const rig of rigs) rig.update(rig.subject === subject && field("joints").checked);

  for (const id of ["crop", "azimuth", "elevation", "orbit", "joints"]) field(id).disabled = !head;
  const expression = field("expression").value || "auto";
  field("expression").disabled = !head;
  document.getElementById("strengthControl")!.hidden = !head || expression === "auto";
  field("strengthValue").value = field("strength").value + "%";
  field("talk").disabled = !!head && expression !== "auto";
  field("blink").disabled = !head || (expression === "auto" ? moving : expression === "reel");
  field("az").value = Math.round(Number(field("azimuth").value)) + "°";
  field("el").value = elevation.value + "°";
  if (head) {
    if (!moving && !preview) {
      head.rotation.set(0, 0, 0);
      head.setExpression(field("talk").checked ? 0.96 : 0, field("blink").checked ? 1 : 0);
    }
    const manualBlink = preview && !moving && expression === "auto" && field("blink").checked;
    if (manualBlink) head.setExpression(0, 1);
    if (headPose && expression === "auto") head.setGaze(headPose.gazeX, headPose.gazeDown);
    if (expression !== "auto") previewFace(head, expression, actionTime);
    gaze.apply(head);
    const target = head.getWorldPosition(new THREE.Vector3());
    const whole = crop === "full";
    const detail = crop === "head";
    if (detail) {
      // 首の付け根を中心にすると、お辞儀の途中で前髪が画面から外れる。
      const reference = tpose && subject === "AnchorF";
      // 位置を角度ごとに合わせると、横顔で顎先が移動する。全周で同じ頭部座標と切り出し中心を使う。
      head.localToWorld(reference ? target.set(0.0033, 0.09595, 0.02) : target.set(0, crew ? 0.12 : 0.1, 0));
      if (reference) target.x += 0.00635;
    } else {
      target.z += crew ? -0.087 : whole ? 0.14 : 0.072;
      target.y = whole ? (crew ? 0.86 : 0.78) : target.y - 0.11;
    }
    if (whole && preview) target.y = action === "stand" ? 0.88 : crew ? 0.93 : 0.96;
    if (tpose && whole) {
      target.x = pivot.x;
      target.z = pivot.z;
      target.y = subject === "AnchorF" ? 0.888 : 0.94;
    }
    grid.position.z = action === "walk" ? (crew ? 1 : -1) * (((stride * actionTime) / cycleSeconds) % 0.4) : 0;
    const lifting = action === "raise" || action === "sequence";
    if (lifting && !detail && !whole) target.y += 0.075;
    const lap = crop === "lap";
    const pants = crop === "trousers";
    const shoes = crop === "shoes";
    const hands = followsHand(crop);
    let handHeight = 0.305;
    const collar = crop === "collar";
    const shoulder = crop === "shoulder";
    const arm = followsArm(crop);
    const jointDetail = lap || pants || shoes || hands || collar || shoulder || arm;
    if (jointDetail) {
      const position = (name: string) => subjectRoot!.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
      if (lap) {
        target.copy(position("Pelvis"));
        target.z += crew ? -0.092 : 0.092;
        target.y += 0.069;
      }
      if (pants) {
        target.copy(position("KneeL")).lerp(position("KneeR"), 0.5);
        target.lerp(position("AnkleL").lerp(position("AnkleR"), 0.5), 0.26);
      }
      if (shoes) {
        target.copy(position("AnkleL")).lerp(position("AnkleR"), 0.5);
        target.z += crew ? -0.052 : 0.052;
      }
      if (hands) {
        target.copy(position(crop === "handsR" ? "Middle1R" : "Middle1L"));
        const both = crop === "handsBoth";
        if (both) {
          // 一方の手だけを追うと、交差の直前にもう一方の指先が見切れる。
          const right = position("Middle1R");
          handHeight += target.distanceTo(right);
          target.lerp(right, 0.5);
        }
      }
      if (arm) {
        const side = crop === "armL" ? "L" : "R";
        target.copy(position("Shoulder" + side)).lerp(position("Wrist" + side), 0.63);
        target.lerp(position("Elbow" + side), 0.26);
      }
      if (shoulder) {
        // 挙手は演者の左腕。肘を追うと、腕を伸ばした瞬間に脇が画面から外れる。
        target.copy(position("ShoulderL"));
        target.y -= 0.038;
      }
      if (collar) {
        target.copy(position("Torso"));
        target.z += crew ? -0.075 : 0.075;
      }
    }
    const eyes = crop === "eyes";
    const lips = crop === "lips";
    const cuff = crop === "cuff";
    const cloth = crop === "jacquard";
    if (eyes || lips) {
      const offset = crew ? 0.123 : subject === "AnchorF" ? 0.095 : 0.092;
      target.copy(head.localToWorld(new THREE.Vector3(0, offset - (lips ? 0.059 : -0.006), 0.093)));
    }
    if ((cuff || cloth) && subjectRoot) {
      const joint = subjectRoot.getObjectByName(cuff ? "WristL" : "Pelvis")!;
      joint.getWorldPosition(target);
      if (cloth) {
        target.y += 0.073;
        target.z += crew ? -0.109 : 0.109;
      } else target.lerp(subjectRoot.getObjectByName("ElbowL")!.getWorldPosition(new THREE.Vector3()), 0.23);
    }
    const closeup = eyes
      ? 0.138
      : lips
        ? 0.108
        : cuff
          ? 0.207
          : cloth
            ? 0.246
            : lap
              ? 0.51
              : pants
                ? 0.685
                : hands
                  ? handHeight
                  : shoes
                    ? action === "walk"
                      ? 0.79
                      : 0.51
                    : collar
                      ? 0.43
                      : shoulder
                        ? 0.41
                        : arm
                          ? 0.985
                          : 0;
    const viewHeight =
      tpose && whole
        ? Math.max(
            subject === "AnchorF" ? 1.839 : 2.03,
            ((crew || subject === "AnchorM" ? 1.95 : 1.73) * height) / width
          )
        : closeup
          ? closeup * Math.max(1, height / width)
          : Math.max(
              whole ? (action === "stand" ? 1.92 : preview ? 2.14 : 1.88) : detail ? 0.335 : lifting ? 1.04 : 0.765,
              ((detail ? 0.265 : 0.87) * height) / width
            );
    const azimuth = tpose ? 0 : angle;
    const polar = THREE.MathUtils.degToRad(90 - Number(elevation.value));
    const distance = tpose && whole ? 6.8 : 2.5;
    studio.camera.position.setFromSphericalCoords(distance, polar, (crew ? Math.PI : 0) + azimuth).add(target);
    studio.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(viewHeight / (distance * 2)));
    studio.camera.lookAt(target);
    studio.camera.updateProjectionMatrix();
    studio.expose(distance);
  } else {
    studio.render();
  }
  if (moving || orbit) frame = requestAnimationFrame(draw);
}
function redraw() {
  cancelAnimationFrame(frame);
  previous = 0;
  draw(performance.now());
}
canvas.addEventListener("pointerdown", e => canvas.setPointerCapture(e.pointerId));
canvas.addEventListener("pointermove", e => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  field("orbit").checked = false;
  field("azimuth").value = String((360 + Number(field("azimuth").value) - 0.45 * e.movementX) % 360);
  const tilt = e.movementY !== 0;
  if (tilt) explicitElevation = true;
  elevation.value = String(Number(elevation.value) + 0.3 * e.movementY);
  redraw();
});
document.querySelector("form")!.addEventListener("input", redraw);
window.addEventListener("resize", redraw);
new ResizeObserver(() => {
  const formResized = canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight;
  if (formResized) redraw();
}).observe(canvas);
redraw();
document.body.dataset.ready = "true";
