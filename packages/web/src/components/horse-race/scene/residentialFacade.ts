import * as THREE from "three";

// One square covers a full storey. The upper five rows are balcony
// interiors, then detached houses, gable ends and stair landings.
function residentialAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;
  let state = 3914;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  function rect(fill: string | CanvasGradient, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  }
  function pane(x: number, y: number, w: number, h: number, sash: string) {
    rect("#2e3336", x - 2, y - 3, w + 4, h + 6);
    const sky = ctx.createLinearGradient(0, y, 0, y + h);
    sky.addColorStop(0, "#657884");
    sky.addColorStop(0.61, "#829399");
    sky.addColorStop(0.74, "#536064");
    sky.addColorStop(1, "#303938");
    rect(sky, x, y, w, h);
    const curtain = ["#cdc7bb", "#b7b8b2", "#a49781", "#81888d", "#dedbd0"][Math.floor(random() * 5)];
    const fraction = random();
    const drawn = fraction > 0.69 ? 1 : fraction * 0.82;
    for (let i = 0; i < 2; ++i) {
      const amount = Math.round(drawn * w * 0.5);
      const start = i ? x + w - amount : x;
      rect(curtain, start, y, amount, h);
      for (let j = 3; j < amount; j += 5) rect("#39333736", start + j, y, 2, h);
    }
    if (random() < 0.24) {
      const lowered = Math.round(h * (0.51 + random() * 0.47));
      rect("#8e8b85", x, y, w, lowered);
      for (let j = 3; j < lowered; j += 4) rect("#393a3b65", x, y + j, w, 1);
    }
    rect(sash, x + w / 2 - 1, y, 2, h);
    rect("#252a2f5c", x, y, w, 6);
    rect("#e6e2d6", x - 3, y + h + 2, w + 6, 2);
  }
  for (let row = 0; row < 8; ++row) {
    for (let col = 0; col < 8; ++col) {
      ctx.setTransform(1, 0, 0, 1, col * 128, row * 128);
      rect("#d5d0c5", 0, 0, 128, 128);
      if (row < 5) {
        // Shadowed balcony back wall, sliding doors, privacy screen.
        rect("#938f84", 0, 0, 128, 128);
        const left = col % 2 === 0;
        pane(left ? 9 : 34, 23, 84, 84, "#404544");
        rect("#c4bcad", left ? 102 : 8, 32, 17, 73);
        rect("#5b5854", left ? 106 : 12, 40, 9, 4);
        if (random() > 0.38) {
          // Outdoor condenser on the balcony floor.
          const x = left ? 91 : 5;
          rect("#414747", x, 80, 30, 25);
          rect("#dadacf", x, 78, 29, 23);
          rect("#727676", x + 3, 81, 17, 17);
          for (let j = 2; j < 16; j += 3) rect("#b8bdb5", x + 3, 81 + j, 17, 1);
        }
        if (random() < 0.23) {
          // Rail for airing linen, occasionally occupied.
          rect("#a8a9a9", 13, 47, 92, 2);
          for (let n = 0; n < 3; ++n) {
            rect(["#eeeeea", "#8b9faa", "#b9a998"][n], 17 + 23 * n, 49, 18, 31 + random() * 13);
          }
        }
        const recess = ctx.createLinearGradient(0, 0, 0, 110);
        recess.addColorStop(0, "#13171adc");
        recess.addColorStop(0.4, "#161b2099");
        recess.addColorStop(0.77, "#1c212644");
        recess.addColorStop(1, "#101112be");
        rect(recess, 0, 0, 128, 128);
        rect("#161a2055", 0, 0, 15, 110);
        rect("#a5a297", 0, 7, 5, 85);
        // Narrow rail above a translucent privacy panel. The projecting
        // floor slab and its concrete upstand are separate geometry.
        rect("#393e44", 0, 75, 128, 4);
        rect("#e8e8df", 0, 75, 128, 1);
        rect("#8795989e", 0, 82, 128, 45);
        for (let j = 1; j < 128; j += 32) rect("#3d4547", j, 78, 2, 39);
        rect("#383e40", 0, 111, 128, 17);
      } else if (row === 5) {
        pane(17, 29, 87, 67, "#646667");
        rect("#3a3a3a69", 0, 0, 128, 20);
        rect("#514f4b", 12, 24, 98, 4);
      } else if (row === 6) {
        // The short elevations have small service windows, not a
        // continuation of a wraparound balcony.
        if (col % 3 !== 0) pane(38, 38, 48, 42, "#494a48");
        rect("#9d9e98", 101, 25, 11, 8);
        rect("#777975", 98, 28, 16, 2);
        rect("#77746c55", 0, 0, 128, 6);
      } else {
        // A half-level stair landing glimpsed through dark glazing.
        rect("#4d5659", 0, 0, 128, 128);
        for (let i = 0; i < 10; i++) rect("#858987", 12 + i * 10, 88 - i * 6, 12, 9);
        rect("#29303a", 0, 0, 128, 17);
        rect("#929692", 0, 17, 128, 5);
        rect("#292c2c", 0, 109, 128, 19);
        for (const x of [4, 64, 119]) rect("#a9aaa6", x, 7, 4, 106);
      }
      // Rain tracks and fine joints in the cladding, filtered by mipmaps.
      for (let i = 0; i < 24; i++) rect("#4039340d", random() * 125, 0, 1 + random(), 38 + random() * 90);
      for (let j = 3; j < 128; j += 5) rect("#25282b13", 0, j, 128, 1);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  return map;
}

export function residentialFacade() {
  const map = residentialAtlas();
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.86 });
  material.onBeforeCompile = shader => {
    const varying = "centroid varying vec4 vBay;\n";
    shader.vertexShader =
      varying +
      "attribute vec4 frontage;\n" +
      shader.vertexShader.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        bool endWall = abs(normal.z) < 0.5;
        float bays = endWall ? max(1.0, floor(length(instanceMatrix[2].xyz) / 3.0 + 0.5)) : frontage.x;
        float type = endWall && frontage.z == 0.0 ? 6.0 : frontage.z;
        vBay = vec4(vec2(uv.x, 1.0 - uv.y) * vec2(bays, frontage.y), type, frontage.w);`
      );
    shader.fragmentShader =
      varying +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
      // Derive the footprint before jumping to a different flat. Otherwise
      // mip selection paints a light strip at every column in a camera pan.
      vec2 grid = vBay.xy;
      vec2 cell = floor(grid);
      float offset = floor(vBay.w + 0.5);
      float column = mod(cell.x + offset, 8.0);
      float row = floor(vBay.z + 0.5);
      if (row < 0.5) row = mod(cell.y * 3.0 + floor(column * 1.7) + offset, 5.0);
      // Swap curtains between floors without shifting the service shafts.
      if (row == 6.0 && column < 6.0) column = mod(column + 3.0 * cell.y, 6.0);
      vec2 tile = vec2(column, row) + clamp(fract(grid), 0.018, 0.982);
      diffuseColor *= textureGrad(map, tile * 0.125, dFdx(grid) * 0.125, dFdy(grid) * 0.125);
    `
      );
  };
  return { material, map };
}
