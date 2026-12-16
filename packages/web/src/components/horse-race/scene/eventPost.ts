import * as THREE from "three";
import { makeCanvas, toSignTexture } from "./courseSignTextures";
import type { VisionInfo } from "./turfVision";

// A removable fascia surrounds the permanent photo-finish mirror on
// G1 days. Artwork is original, using the colours of the meeting.
function colours(title: string) {
  if (/皐月賞|Satsuki Sho/i.test(title)) return ["#c0d77a", "#7daa43", "#347742", "#173c2d"];
  if (/有馬記念|Arima Kinen/i.test(title)) return ["#a82233", "#85192c", "#4a1031", "#fff0bc"];
  if (/ホープフル|Hopeful Stakes/i.test(title)) return ["#158c6c", "#007457", "#0c3e44", "#fff9df"];
  return ["#216496", "#154278", "#0a235a", "#fffcf0"];
}

function surround() {
  // Top of the opening clears the lip of the mirror at 4.16 m.
  const profile = new THREE.Shape();
  profile.moveTo(-1.14, 0.37);
  // Round the shoulders into a shallow crown. Keep the centre at the
  // old height so the lettering and the timing sightline stay put.
  profile.lineTo(-1.14, 4.97);
  profile.quadraticCurveTo(-1.14, 5.18, -0.92, 5.24);
  profile.quadraticCurveTo(0, 5.52, 0.92, 5.24);
  profile.quadraticCurveTo(1.14, 5.18, 1.14, 4.97);
  profile.lineTo(1.14, 0.37);
  profile.lineTo(0.724, 0.37);
  profile.lineTo(0.724, 3.53);
  profile.absarc(0, 3.53, 0.724, 0, Math.PI, false);
  profile.lineTo(-0.724, 0.37);
  profile.closePath();
  // The pressed surround and two folded returns share the artwork
  // and draw call with the fascia. The arch follows its gold stripe.
  const bead = new THREE.Shape();
  bead.moveTo(-0.795, 0.43);
  bead.lineTo(-0.795, 3.53);
  bead.absarc(0, 3.53, 0.795, Math.PI, 0, true);
  bead.lineTo(0.795, 0.43);
  bead.lineTo(0.748, 0.43);
  bead.lineTo(0.748, 3.53);
  bead.absarc(0, 3.53, 0.748, 0, Math.PI, false);
  bead.lineTo(-0.748, 0.43);
  bead.closePath();
  const rails = [-1.04, 1.04].map(x => {
    const rail = new THREE.Shape();
    rail.moveTo(x - 0.037, 0.43);
    rail.lineTo(x - 0.037, 5.026);
    rail.lineTo(x + 0.037, 5.026);
    rail.lineTo(x + 0.037, 0.43);
    rail.closePath();
    return rail;
  });
  const geometry = new THREE.ExtrudeGeometry([profile, bead, ...rails], {
    depth: 0.32,
    bevelThickness: 0.025,
    bevelSize: 0.022,
    bevelSegments: 3,
    curveSegments: 18,
  });
  const { position, uv } = geometry.attributes;
  // ExtrudeGeometry emits two groups per shape (ends and sides).
  const firstTrim = geometry.groups[2].start;
  for (let i = 0; i < position.count; i++) {
    if (i >= firstTrim) position.setZ(i, position.getZ(i) + 0.052);
    uv.setXY(i, 0.5 + position.getX(i) / 2.34, (position.getY(i) - 0.34) / 5.07);
  }
  return geometry;
}

function paint(ctx: CanvasRenderingContext2D, title: string) {
  const [top, centre, low, ink] = colours(title);
  const { width, height } = ctx.canvas;
  const paint = ctx.createLinearGradient(0, 0, 0, height);
  paint.addColorStop(0, top);
  paint.addColorStop(0.36, centre);
  paint.addColorStop(1, low);
  ctx.fillStyle = paint;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, 382);
  // Graduated foil bands sweep behind the opening and around the sides.
  for (const [radius, thickness, tint] of [
    [520, 195, top],
    [433, 4, "#f0cd78"],
    [346, 108, centre],
    [284, 4, "#fff4b3"],
    [236, 54, low],
    [178, 15, "#eee1a7"],
  ] as const) {
    ctx.strokeStyle = tint;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.ellipse(-166, 180, radius, radius * 0.56, -0.63, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  // Raised edging follows the cutout. The inner lip turns into the
  // recess, catching less skylight than the rolled edge of the face.
  for (const [radius, tint, weight] of [
    [172, "rgba(9,21,37,0.76)", 26],
    [169, "#715c36", 18],
    [168, "#e4c884", 13],
    [171, "#fff2bd", 4],
    [164, "#927856", 3],
  ] as const) {
    ctx.strokeStyle = tint;
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.moveTo(256 - radius, height);
    ctx.lineTo(256 - radius, 409);
    ctx.arc(256, 409, radius, Math.PI, Math.PI * 2);
    ctx.lineTo(256 + radius, height);
    ctx.stroke();
  }
  ctx.fillStyle = ink;
  ctx.save();
  // The raised type casts onto the panel below and to the left.
  ctx.shadowColor = "rgba(2,11,26,.72)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetX = -2.3;
  ctx.shadowOffsetY = 2;
  ctx.textAlign = "center";
  ctx.font = "bold 28px Georgia, serif";
  ctx.fillText("N A K A Y A M A", 256, 59);
  const size = Math.max(47, Math.min(79, 594 / Array.from(title).length));
  ctx.font = `bold ${size}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
  ctx.fillText(title, 256, 119 + 0.37 * size, 416);
  ctx.font = "bold 45px Georgia, serif";
  ctx.fillText("GⅠ", 256, 211);
  ctx.restore();
  // Clear coat over the foil. Leave the crown brighter than the sides
  // and divide the removable returns where they meet the uprights.
  const lacquer = ctx.createLinearGradient(0, 0, 0, height);
  lacquer.addColorStop(0, "rgba(4,18,31,0.45)");
  lacquer.addColorStop(0.033, "rgba(230,244,254,0.06)");
  lacquer.addColorStop(0.23, "rgba(4,10,24,0.07)");
  lacquer.addColorStop(0.38, "rgba(7,17,31,0.24)");
  lacquer.addColorStop(0.51, "rgba(19,44,61,0.12)");
  lacquer.addColorStop(1, "rgba(8,17,21,0.43)");
  ctx.fillStyle = lacquer;
  ctx.fillRect(0, 0, width, height);
  const edge = ctx.createLinearGradient(0, 0, width, 0);
  edge.addColorStop(0, "rgba(5, 12, 31, .62)");
  edge.addColorStop(0.06, "rgba(5, 12, 31, .04)");
  edge.addColorStop(0.5, "rgba(255, 254, 250, .03)");
  edge.addColorStop(0.96, "rgba(5, 12, 31, .08)");
  edge.addColorStop(1, "rgba(5, 12, 31, .53)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, width, height);
  for (const x of [28, width - 28]) {
    for (const y of [413, 870]) {
      const left = x < width / 2 ? 0 : width - 103;
      ctx.fillStyle = "rgba(3,18,36,0.51)";
      ctx.fillRect(left, y, 103, 2.5);
      ctx.fillStyle = "rgba(225,239,242,0.28)";
      ctx.fillRect(left, y + 2.5, 103, 1.5);
    }
    ctx.fillStyle = "rgba(12,24,41,0.45)";
    ctx.fillRect(x - 5, 40, 7, height - 58);
    ctx.fillStyle = "#eed692";
    ctx.fillRect(x - 4, 71, 8, height - 99);
    for (let y = 57; y < height; y += 153) {
      ctx.fillStyle = "#0d242e";
      ctx.fillRect(x - 6, y - 1, 11, 14);
      ctx.fillStyle = "#bac4bc";
      ctx.fillRect(x - 5, y - 1, 10, 11);
      ctx.fillStyle = "#efe6c2";
      ctx.fillRect(x - 4, y, 8, 8);
      ctx.fillStyle = "#5a6057";
      ctx.fillRect(x - 2, y + 3, 5, 2);
    }
  }
}

export function createEventPost() {
  const { canvas, ctx } = makeCanvas(512, 1104);
  const texture = toSignTexture(canvas);
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.38, metalness: 0.24 });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <roughnessmap_fragment>",
        `
        #include <roughnessmap_fragment>
        // Roll the bead around the opening in the same coordinates as
        // the printed trim. Its highlight stays attached on angled pans.
        vec2 art = vec2(vMapUv.x,1.0-vMapUv.y)*vec2(512.0,1104.0);
        float arch = length(vec2(art.x-256.0,min(0.0,art.y-409.0))) - 167.0;
        float beading = 1.0 - smoothstep(5.0,9.0,abs(arch));
        float rail = 1.0 - smoothstep(7.0,13.0, abs(abs(art.x-256.0)-228.0));
        float bevel = min(abs(arch-14.0),abs(abs(art.x-256.0)-212.0));
        float lip = (1.0-smoothstep(0.0,12.0,bevel))*smoothstep(70.0,94.0,art.y);
        diffuseColor.rgb *= 1.0 - 0.53 * lip;
        beading = max(beading,rail*smoothstep(68.0,89.0,art.y));
        roughnessFactor = mix(roughnessFactor,0.23,beading);
      `
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor,0.41,beading);
      `
      )
      .replace(
        "#include <normal_fragment_maps>",
        `
        #include <normal_fragment_maps>
        float fine = 1.0 - smoothstep(1.0,5.0,fwidth(arch));
        // Break up the broad reflection with shallow ripples in the
        // sheet. Only the narrow raised rim needs near-field relief.
        float ripple = 0.0014*sin(art.y*0.052 + sin(art.x*0.039)) + 0.0012*sin(art.y*0.023 + art.x*0.017);
        vec2 relief = vec2(dFdx(ripple), dFdy(ripple)) + 0.003*fine*vec2(dFdx(beading),dFdy(beading));
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 u = cross(dy,normal), v = cross(normal,dx);
        float det = dot(dx,u);
        vec3 slope = (relief.x*u + relief.y*v)/max(abs(det),1.e-10);
        normal = normalize(normal - sign(det)*slope*inversesqrt(1.0+dot(slope,slope)));
      `
      );
  };
  const mesh = new THREE.Mesh(surround(), material);
  mesh.position.z = 0.24;
  mesh.castShadow = mesh.receiveShadow = true;
  // The removable fascia has a real opening on either side of the
  // timing column. Leave the service road and the inner rails visible.
  const backing = new THREE.BoxGeometry(0.346, 3.96, 0.24);
  const recess = new THREE.MeshStandardMaterial({ color: "#427163", metalness: 0.18, roughness: 0.44 });
  const inset = new THREE.Mesh(backing, recess);
  inset.position.set(0, 2.37, -0.22);
  inset.castShadow = inset.receiveShadow = true;
  mesh.add(inset);
  mesh.visible = false;
  let printed: string | undefined;
  function update(info: Pick<VisionInfo, "grade" | "title"> | null) {
    mesh.visible = info?.grade === "G1";
    if (!mesh.visible || !info) return;
    const title = info.title.replace(/\s*\(G1\)$/, "");
    if (title === printed) return;
    paint(ctx, title);
    texture.needsUpdate = true;
    printed = title;
  }
  return {
    mesh,
    update,
    dispose() {
      backing.dispose();
      recess.dispose();
      mesh.geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
