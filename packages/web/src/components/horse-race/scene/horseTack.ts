import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { barrel, contour, type headSurface, looseHem, piping, sweptForm } from "./horseAnatomy";
import type { CoatShade } from "./coatShade";
import type { CoatUniforms } from "./horseCoat";
import { boundPanel, saddleContact, shadeSaddle } from "./saddleFabric";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { BIT_RING } from "./horseReins";
import { racingStirrup } from "./racingStirrup";
import { computeVertexNormals } from "./vertexNormals";

type MeshFactory = (geometry: THREE.BufferGeometry, material: THREE.Material) => THREE.Mesh;
type Point = [x: number, y: number, z: number];
export { BIT_RING, Reins } from "./horseReins";

// The boot and the tiny metal fittings on the goggles share a
// material. Reserve negative U for exposed leather, leaving the fittings
// untouched. Store incidence at the vertices before the ankle bends so
// moving the rider's leg never moves old stains around the boot.
export function markBootLeather(geometry: THREE.BufferGeometry, side: number, shaft: boolean) {
  const { uv, position } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) {
    const angle = uv.getX(i) * Math.PI * 2;
    const facing = shaft ? Math.cos(angle) + 0.36 * side * Math.sin(angle) : 9 * (position.getX(i) + 0.06);
    const exposed = THREE.MathUtils.smoothstep(facing, -0.84, 1);
    uv.setXY(i, -1 - exposed, side);
  }
}

export function bootLeather({ uGroom, uSand, uSpray }: Pick<CoatUniforms, "uGroom" | "uSand" | "uSpray">) {
  const material = workedLeather("#ffffff", 0.5);
  material.vertexColors = true;
  material.customProgramCacheKey = () => "boot-leather";
  const finish = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    finish.call(material, shader, renderer);
    Object.assign(shader.uniforms, { uGroom, uSand, uSpray });
    shader.fragmentShader =
      "uniform vec3 uGroom; uniform vec2 uSand; uniform float uSpray;\n" +
      shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `
        #include <roughnessmap_fragment>
        if (uSand.y > 0.35 && uSpray > 0.0) {
          // Damp silt dulls the wax. Larger droplets leave a raised lip
          // that catches the sky, with smaller grains trapped in the folds.
          vec3 seed = uGroom + 0.32 * vStrap.y;
          vec4 stain = noise3(vHide * vec3(2.46, 1.73, 2.28) + seed);
          vec4 grit = noise3(vHide * vec3(8.8, 6.9, 9.7) - seed);
          float forward = clamp(-vStrap.x - 1.0, 0.0, 1.0);
          float load = step(vStrap.x, -0.5) * mix(0.14, 1.0, forward)
            * uSpray * smoothstep(0.35, 0.96, uSand.y);
          float dark = smoothstep(0.30, 0.66, stain.r + 0.12 * pores.g);
          float bead = smoothstep(-0.10, 0.10, 0.13 + 0.19 * grit.a - grit.b + 0.58 * pores.g);
          float stainEdge = 0.092 + 0.13 * stain.a - stain.b + 0.18 * pores.g + 0.40 * (grit.g - 0.5);
          float spray = smoothstep(-0.11, 0.10, stainEdge);
          float flecks = mix(0.25, bead + 0.57 * spray, detail);
          float silt = min(0.94, load * (0.051 + 0.17 * dark + flecks * (0.88 + 0.53 * dark)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.094, 0.056) * (0.48 + grit.g), silt);
          polish -= 0.16 * silt;
          relief += 0.00046 * load * (bead * (1.0 - 0.51 * bead) + 0.52 * spray);
        }
      `
      );
  };
  return material;
}

/** Creases in worked leather follow the material through a stride. */
export function workedLeather(color: string, roughness: number, saddle?: CoatShade, rein = new THREE.Color("#28201f")) {
  const leather = new THREE.MeshStandardMaterial({ color, roughness });
  if (saddle) leather.customProgramCacheKey = () => "saddle-leather";
  leather.onBeforeCompile = shader => {
    centroidColors(shader);
    Object.assign(shader.uniforms, noise3DUniform());
    // Ordinary hide uses the mesh surface. On straps U measures length in
    // metres (offset 2 for reins, 4 for headbands, 6 for cheekpieces) and
    // V is the signed distance across the webbing in half widths. Offset 8
    // reserves the saddle flap's own flat cutting pattern in metres.
    // Offset 9 follows the saddle seat, with V measured from the welt.
    const varyings = "centroid varying vec3 vHide; centroid varying vec2 vStrap;\n";
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vStrap = uv;
      vHide = uv.x > 7.9 ? vec3(uv, 0.0) : uv.x > 1.9 ? vec3(uv.x, uv.y * 0.011, 0.0) : position;
    `
      );
    shader.fragmentShader =
      NOISE3D_GLSL +
      varyings +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        vec2 pores = noise3(vHide * 5.7).rg - 0.5;
        float wax = noise3(vHide * vec3(1.4, 2.1, 1.6)).r;
        float footprint = length(fwidth(vHide));
        vec2 strapPixel = fwidth(vStrap);
        float detail = 1.0 - smoothstep(0.001, 0.013, footprint);
        diffuseColor.rgb *= 0.61 + 0.78 * wax + 0.53 * pores.g;
        float relief = 0.0, polish = 0.0, fastener = 0.0;
        if (vStrap.x > 8.9) {
          float arc = vStrap.x - 9.0;
          float top = smoothstep(-0.006, 0.018, vStrap.y);
          float seam = 1.0 - smoothstep(0.0008, 0.003 + footprint * 0.5, abs(vStrap.y - 0.011));
          float stitch = mix(0.36, smoothstep(-0.18, 0.64, cos(866.0 * arc)),
            1.0 - smoothstep(0.001, 0.004, footprint));
          float wear = top * (1.0 - smoothstep(0.08, 0.29, abs(arc - 0.33)));
          diffuseColor.rgb *= 0.66 + 0.27 * top + wear * (0.10 + 0.12 * wax) - 0.56 * seam * detail;
          diffuseColor.rgb += vec3(0.090, 0.060, 0.034) * seam * stitch * detail;
          // The grippy seat scatters the sky more than a waxed strap.
          // Only the patches rubbed by the rider take a slight polish.
          polish = 0.055 * wear - 0.05 * seam - 0.17;
          relief = -0.0008 * seam;
        } else if (vStrap.x > 7.9) {
          vec2 cut = vStrap - vec2(8.0, 0.0);
          // A recessed seam and burnished binding around the skirt.
          float dist = min(cut.y, min(cut.x, 0.31 - cut.x));
          float edge = 1.0 - smoothstep(0.002, 0.012, dist);
          float channel = 1.0 - smoothstep(0.0, 0.0036, abs(dist - 0.012));
          float run = cut.x + cut.y;
          float dashed = 1.0 - smoothstep(0.21, 0.49, abs(fract(144.0 * run) - 0.5));
          float thread = mix(0.49, dashed, 1.0 - smoothstep(0.001, 0.0046, footprint));
          float scuff = 1.0 - smoothstep(0.055, 0.118, length((cut - vec2(0.18, 0.12)) * vec2(0.8, 1.25)));
          float stud = length(cut - vec2(0.041, 0.158));
          float seat = smoothstep(0.10, 0.22, cut.y);
          fastener = (1.0 - smoothstep(0.005, 0.007, stud)) * detail;
          diffuseColor.rgb *= (1.0 + 0.5 * scuff + 0.35 * edge - 0.67 * channel * detail) * (1.0 - 0.44 * seat);
          diffuseColor.rgb += vec3(0.116, 0.072, 0.042) * channel * thread * thread * detail;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.36, 0.23), fastener);
          polish = 0.09 * scuff + 0.05 * edge + 0.14 * fastener - 0.06 * channel;
          relief = 0.0017 * edge - 0.0008 * channel + 0.0024 * fastener;
        } else if (vStrap.x > 1.9) {
          float s = vStrap.x, v = abs(vStrap.y);
          float edge = smoothstep(0.77, 0.98, v);
          float groove = abs(v - 0.70);
          float seam = 1.0 - smoothstep(0.055, 0.15, groove);
          float pitch = abs(fract(s * 176.0 + v * 0.4) - 0.5);
          float resolved = 1.0 - smoothstep(0.0008, 0.0032, footprint);
          float stitch = (1.0 - smoothstep(0.025, 0.087, groove)) *
            mix(0.38, 1.0 - smoothstep(0.24, 0.46, pitch), resolved);
          float rein = 1.0 - step(3.5, s);
          float grip = smoothstep(2.623, 2.626, s) * rein;
          // Raised rubber studs in staggered rows. Filter both axes
          // before the moving twist compresses them into a dotted line.
          vec2 rubber = vec2((s - 2.635) * 230.0, vStrap.y * 2.32);
          float rubberDetail = 1.0 - smoothstep(0.29, 0.83, length(strapPixel * vec2(230.0, 2.32)));
          rubber.x += 0.5 * mod(floor(rubber.y + 0.5), 2.0);
          vec2 cell = fract(rubber + 0.5) - 0.5;
          float knurl = (1.0 - smoothstep(0.027, 0.16, dot(cell, cell)))
            * rubberDetail * (1.0 - edge) * smoothstep(2.635, 2.637, s);
          float cuff = 1.0 - smoothstep(0.003, 0.006, abs(s - 2.629));
          float eyelet = length(vec2(fract((s - 6.265) / 0.019 + 0.5) - 0.5, v * 0.51));
          float hole = (1.0 - smoothstep(0.087, 0.155, eyelet)) * step(6.201, s) * step(s, 6.272);
          // A rivet and keeper secure each folded bit end. Render them in
          // strap space so both stay with the leather as the rider drives.
          float rivet = length(vec2((s - 2.034) * 290.0, v * 2.25));
          float keeper = 1.0 - step(0.01, abs(s - 3.61));
          fastener = max(keeper, 1.0 - smoothstep(0.79, 1.1, rivet));
          diffuseColor.rgb *= 1.14 + edge * (0.39 + wax) - 0.45 * seam;
          diffuseColor.rgb *= 0.66 + 0.34 * smoothstep(0.004, 0.01, abs(s - 2.055));
          diffuseColor.rgb += vec3(0.15, 0.092, 0.058) * stitch * detail;
          diffuseColor.rgb *= 1.0 - 0.94 * hole * detail;
          diffuseColor.rgb += vec3(0.125, 0.061, 0.033) * hole * (1.0 - hole) * 3.0 * detail;
          // A dyed woven centre sits inside rolled leather edges. Keep
          // the binding and the folded end at the ring free of paint.
          float web = (1.0 - smoothstep(0.42, 0.57, v)) * rein * smoothstep(2.084, 2.102, s);
          float weave = sin(s * 1530.0 + sin(11.0 * vStrap.y)) * resolved;
          diffuseColor.rgb = mix(diffuseColor.rgb, uReinDye * (0.8 + 0.24 * wax + 0.11 * weave), web);
          vec3 rubberBase = mix(vec3(0.012, 0.011, 0.010), uReinDye, 0.084 + 0.4 * cuff);
          diffuseColor.rgb = mix(diffuseColor.rgb, rubberBase *
            (0.91 + 0.28 * pores.g + 0.56 * knurl + 0.34 * edge), grip);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.54, 0.47, 0.35), fastener);
          polish = mix(0.045 + edge * 0.11 - seam * 0.11, -0.15 + 0.09 * knurl + 0.07 * cuff, grip)
            + fastener * 0.16 - hole * 0.26;
          relief = mix(0.00041 * stitch * resolved - 0.00021 * seam - 0.0017 * hole + 0.00023 * web,
            0.00063 * knurl + 0.00045 * cuff, grip)
            * (1.0 - keeper) + 0.00165 * max(0.0, 1.0 - rivet * rivet);
        }
      `
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.67, fastener);
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor += 0.21 * (wax - 0.5) + 0.12 * pores.r - 0.036 - polish;
        if (vStrap.x > 8.9) roughnessFactor = max(0.56, roughnessFactor);
      `
        )
        .replace(
          "#include <lights_physical_fragment>",
          `
        #include <lights_physical_fragment>
        if (vStrap.x > 8.9) {
          // Fine fibres screen neighbouring facets at grazing angles.
          // Keep some shine on the rubbed grain and the raised binding.
          float rolled = 1.0 - smoothstep(0.003, 0.012, abs(vStrap.y));
          float grain = 0.27 + 0.21 * wax + 0.10 * pores.g + 0.25 * rolled;
          material.specularColor *= grain;
          material.specularF90 *= 0.26 * grain + 0.12 * rolled;
        }
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 tx = cross(dy, normal), ty = cross(normal, dx);
        float det = dot(dx, tx);
        float h = ((pores.r + 0.56 * pores.g) * 0.00057 + relief) * detail;
        normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * (tx * dFdx(h) + ty * dFdy(h)));
      `
        );
    if (saddle) shadeSaddle(shader, saddle, false);
    shader.uniforms.uReinDye = { value: rein };
    shader.fragmentShader = "uniform vec3 uReinDye;\n" + shader.fragmentShader;
  };
  return leather;
}

/** An oval in section, with a low rolled seam on the exposed face. */
type Face = ReturnType<typeof headSurface>;
function headband(face: Face, brow: boolean, inset: boolean) {
  const band = new THREE.TorusGeometry(1, 1, inset ? 6 : 8, brow ? 24 : 56);
  const p = band.getAttribute("position"),
    uv = band.getAttribute("uv");
  for (let i = 0; i < p.count; i++) {
    // The browband ends at the two cheek pieces. Only the cavesson
    // follows a full loop through the hollow under the jaw.
    const a = (uv.getX(i) * 2 - 1) * (brow ? 1.3 : Math.PI),
      b = uv.getY(i) * 2 * Math.PI;
    const edge = (inset ? 0.01 : 0.004) + (inset ? 0.002 : 0.005) * Math.cos(b);
    const half = (inset ? 0.006 : 0.016) * Math.sin(b);
    const x = (brow ? 0.06 + 0.05 * Math.cos(a) : 0.478 - 0.014 * Math.cos(a)) + half;
    const { y, z } = face.rim(x, a);
    p.setXYZ(i, x, y + edge * Math.cos(a), z + edge * Math.sin(a));
    if (!inset) uv.setXY(i, 4 + (brow ? 0.45 : 0.68) * uv.getX(i), Math.sin(b));
  }
  computeVertexNormals(band);
  return band;
}

/** Place the buckle in the strap's tangent plane, including the slope of
 * the cheek. A short roller and an angled tongue cross the open frame. */
function strapBuckle(
  head: THREE.Group,
  mesh: MeshFactory,
  iron: THREE.Material,
  leather: THREE.Material,
  points: Point[],
  index: number,
  side: number,
  scale: number
) {
  const [x, y, z] = points[index];
  const tangent = new THREE.Vector3(...points[index + 1]).sub(new THREE.Vector3(...points[index - 1]));
  tangent.z *= side;
  tangent.normalize();
  const cross = new THREE.Vector3(-tangent.y * side, tangent.x * side, 0).normalize();
  const frame = new THREE.Matrix4().makeBasis(tangent, cross, new THREE.Vector3().crossVectors(tangent, cross));
  frame.scale(new THREE.Vector3(scale, scale, scale)).setPosition(x, y, (z + 0.006 * scale) * side);
  const add = (g: THREE.BufferGeometry, m = iron) => head.add(mesh(g.applyMatrix4(frame), m));
  const corners = [
    [-0.016, -0.008],
    [-0.014, -0.012],
    [-0.009, -0.013],
    [0.011, -0.013],
    [0.015, -0.011],
    [0.016, -0.007],
    [0.016, 0.007],
    [0.015, 0.011],
    [0.011, 0.013],
    [-0.009, 0.013],
    [-0.014, 0.012],
    [-0.016, 0.008],
  ];
  const shape = new THREE.CatmullRomCurve3(
    corners.map(([a, b]) => new THREE.Vector3(a, b, 0)),
    true
  );
  add(new THREE.TubeGeometry(shape, 24, 0.00194, 6, true));
  add(
    piping(
      [
        [-0.016, -0.009, 0],
        [-0.016, 0.009, 0],
      ],
      0.00285,
      8
    )
  );
  add(
    piping(
      [
        [0.001, -0.013, 0],
        [0.001, 0.013, 0],
      ],
      0.0018
    )
  );
  add(
    piping(
      [
        [0.002, 0, -0.002],
        [-0.003, 0, 0.002],
        [-0.015, 0, 0.0036],
        [-0.019, 0, 0.0022],
      ],
      0.00155,
      6
    )
  );
  // Folded leather keeper on the loose end, clear of the roller.
  add(
    sweptForm(
      [
        [0.023, 0, -0.003],
        [0.025, 0, -0.002],
        [0.032, 0, -0.002],
        [0.034, 0, -0.003],
      ].map(([a, b, c]) => [a, b, c, 0.013, 0.006]),
      10
    ),
    leather
  );
}

function stitchedStrap(points: Point[], side: number, width: number, cheek = false) {
  const g = sweptForm(
    points.map(([x, y, z]) => [x, y, z * side, width, 0.0036]),
    10
  );
  const uv = g.getAttribute("uv"),
    p = g.getAttribute("position");
  for (let i = 0; i < uv.count; i++) {
    const length = cheek ? 6 + p.getX(i) : 4 + 0.51 * uv.getY(i);
    uv.setXY(i, length, Math.cos(uv.getX(i) * Math.PI * 2));
  }
  return g;
}

export function fitBridle(
  head: THREE.Group,
  face: Face,
  mesh: MeshFactory,
  leather: THREE.Material,
  iron: THREE.Material,
  trim: THREE.Material
) {
  for (const brow of [false, true]) {
    head.add(mesh(headband(face, brow, false), leather), mesh(headband(face, brow, true), trim));
  }
  for (const side of [-1, 1]) {
    // The throatlash leaves the brow keeper, lies behind the masseter and
    // clears the moving throat. Its return meets the opposite strap below.
    const throat: Point[] = [
      [0.075, 0.04],
      [0.038, 0.002],
      [0.022, -0.04],
      [0.021, -0.088],
      [0.047, -0.145],
    ].map(([x, y]) => [x, y, face.flank(x, y) + 0.005]);
    // Wrap under this horse's jaw rather than cutting through a deeper
    // masseter. Give the loose return clearance below the chin.
    for (const [x, angle] of [
      [0.092, 2.31],
      [0.146, 2.48],
      [0.187, 2.64],
      [0.213, 2.8],
      [0.223, 2.97],
      [0.226, Math.PI],
    ]) {
      const { y, z } = face.rim(x, angle);
      const lift = THREE.MathUtils.lerp(0.011, 0.02, THREE.MathUtils.smoothstep(angle, 2.31, Math.PI));
      throat.push([x, y + lift * Math.cos(angle), angle === Math.PI ? -0.002 : z + lift * Math.sin(angle)]);
    }
    head.add(mesh(stitchedStrap(throat, side, 0.008), leather));
    strapBuckle(head, mesh, iron, leather, throat, 2, side, 0.82);

    // The cheekpiece passes behind the eye, then follows the cheekbone to the bit.
    const cheek: Point[] = [
      [-0.037, 0.111],
      [-0.005, 0.088],
      [0.035, 0.067],
      [0.075, 0.04],
      [0.116, 0.016],
      [0.17, -0.005],
      [0.22, -0.018],
      [0.265, -0.024],
      [0.3, -0.028],
      [0.346, -0.035],
      [0.404, -0.041],
      [0.449, -0.047],
      [0.484, -0.054],
    ].map(([x, y]) => {
      // Leave room for both edges of the leather as it rolls over
      // the cheekbone. At the noseband it passes over a second strap.
      const lift = x > 0.479 ? 0.017 : 0.006 + 0.0012 * THREE.MathUtils.smoothstep(x, 0.17, 0.22);
      return [x, y, face.flank(x, y) + lift];
    });
    // Wrap the cheekpiece around the upper edge of the ring. Leave the
    // bottom edge clear for either a lead rope or the two moving reins.
    cheek.push([0.503, -0.059, 0.126], [0.514, -0.062, 0.131]);
    head.add(mesh(stitchedStrap(cheek, side, 0.01, true), leather));
    // Sweep in the plane of the fold so its broad face doesn't twist
    // around the point where the tangent reverses direction.
    const fold = sweptForm(
      [
        [-0.003, 0.007],
        [0, 0.007],
        [0.005, 0.005],
        [0.007, 0],
        [0.005, -0.005],
        [0, -0.007],
        [-0.011, -0.009],
        [-0.03, -0.021],
      ].map(([x, y]) => [x, y, 0, 0.0032, 0.0098]),
      8
    );
    fold
      .rotateX((side * Math.PI) / 2)
      .rotateZ(-0.23)
      .translate(0.514, -0.062, BIT_RING.z * side);
    head.add(mesh(fold, leather));
    // Stop the team-colour inlay before the row of adjustment holes.
    for (const inlay of [cheek.slice(3, 6), cheek.slice(8, 13)]) {
      head.add(
        mesh(
          sweptForm(
            inlay.map(([x, y, z]) => [x, y, (z + 0.0034) * side, 0.0033, 0.0012]),
            6
          ),
          trim
        )
      );
    }
    // The browband threads through a folded keeper at the temple. Raise
    // the outer skin and stud above both straps at the crossing.
    head.add(
      mesh(
        sweptForm(
          cheek
            .slice(2, 5)
            .map(([x, y, z], i) => [x, y, (z + (i === 1 ? 0.009 : 0.001)) * side, i === 1 ? 0.021 : 0.014, 0.007]),
          10
        ),
        leather
      )
    );
    const stud = mesh(new THREE.SphereGeometry(0.0078, 14, 8), iron);
    stud.position.set(cheek[3][0], cheek[3][1], (cheek[3][2] + 0.016) * side);
    stud.scale.z = 0.42;
    const bezel = mesh(new THREE.TorusGeometry(0.0095, 0.00145, 5, 20), iron);
    bezel.position.copy(stud.position);
    head.add(stud, bezel);
    strapBuckle(head, mesh, iron, leather, cheek, 7, side, 1);
    // Small retaining band and a flush rivet secure the shorter turnback.
    const [x, y, z] = cheek[11];
    head.add(
      mesh(
        sweptForm(
          [
            [-0.007, 0.003],
            [-0.003, 0.006],
            [0.004, 0.006],
            [0.006, 0.004],
          ].map(([d, h]) => [x + d, y - 0.17 * d, (z + h) * side, 0.012, 0.005]),
          10
        ),
        leather
      )
    );
    const fastener = mesh(new THREE.SphereGeometry(0.0041, 10, 6), iron);
    fastener.position.set(x, y, (z + 0.011) * side);
    fastener.scale.z = 0.45;
    head.add(fastener);
    const ring = mesh(new THREE.TorusGeometry(BIT_RING.radius, 0.00365, 12, 48), iron);
    ring.position.set(BIT_RING.x, BIT_RING.y, BIT_RING.z * side);
    const collar = mesh(new THREE.TorusGeometry(0.0063, 0.0027, 10, 24), iron);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(BIT_RING.x + BIT_RING.radius, BIT_RING.y, BIT_RING.z * side);
    head.add(ring, collar);
    // The bar passes through the corner of the mouth to the forward edge
    // of the ring. Wrap the rein around the lower, rear edge under tension.
    const corner = face.flank(0.544, BIT_RING.y);
    // Bury the mouthpiece in the lip and turn down the shank to meet
    // the near wall of the collar without plugging the hole in the ring.
    head.add(
      mesh(
        sweptForm(
          [
            [0.537, BIT_RING.y, (corner - 0.024) * side, 0.0067, 0.0067],
            [0.549, BIT_RING.y, (corner - 0.002) * side, 0.0074, 0.0074],
            [0.556, BIT_RING.y, 0.107 * side, 0.0069, 0.0069],
            [0.559, BIT_RING.y, 0.114 * side, 0.0047, 0.0047],
            [BIT_RING.x + BIT_RING.radius, BIT_RING.y, 0.1177 * side, 0.0024, 0.0024],
          ],
          16
        ),
        iron
      )
    );
  }
}

/** Cut one saddle pattern against the horse and number cloth. The left and
 * right fittings share it, and each horse owns the copies that get batched. */
function cutSaddle() {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const left = boundPanel(-1),
    right = boundPanel(1);
  const surface = [barrel(), right, left.clone().scale(1, 1, -1)].map(geometry => new THREE.Mesh(geometry, material));
  const ray = new THREE.Raycaster();
  const hits: THREE.Intersection[] = [];
  const across = new THREE.Vector3(0, 0, -1);
  function width(x: number, y: number) {
    ray.ray.origin.set(x, y, 1);
    ray.ray.direction.copy(across);
    hits.length = 0;
    ray.intersectObjects(surface, false, hits);
    return hits.length ? hits[0].point.z : 0;
  }
  // Only the top profile and half-width are specified. The underside
  // is fitted below, using the same cross-section on both sides.
  const quarter = 6,
    sides = quarter * 4,
    weltIndex = quarter - 1;
  const seat = contour(
    [
      [-0.404, 1.882, 0, 0.035],
      [-0.37, 1.896, 0, 0.128],
      [-0.302, 1.873, 0, 0.163],
      [-0.21, 1.85, 0, 0.17],
      [-0.046, 1.839, 0, 0.165],
      [0.106, 1.86, 0, 0.175],
      [0.22, 1.9, 0, 0.185],
      [0.29, 1.874, 0, 0.11],
    ],
    sides
  );
  // Bend the seat down onto the actual number panels before cutting
  // the welt. The cantle turns up at the back, with a narrow channel
  // above the spine and weight on the panels to either side.
  const leather = seat.getAttribute("position");
  ray.ray.direction.set(0, -1, 0);
  function backHeight(x: number, z: number) {
    ray.ray.origin.set(x, 2, Math.max(z, 0.0001));
    hits.length = 0;
    ray.intersectObjects(surface, false, hits);
    return hits[0].point.y;
  }
  for (let row = 0; row < leather.count; row += sides) {
    const x = leather.getX(row);
    const cantle = 1 - THREE.MathUtils.smoothstep(x, -0.405, -0.35);
    const bed = (z: number) => {
      let back = backHeight(x, z);
      // Bridge the cut edge of the number cloth under the pommel.
      if (x > 0.126) {
        const arch = (x - 0.126) * 0.088 - 0.023 * THREE.MathUtils.smoothstep(x, 0.16, 0.231);
        back = Math.max(back, backHeight(0.126, z) + arch);
      }
      return back + 0.002 + 0.012 * cantle + 0.004 * Math.exp(-((z / 0.052) ** 2));
    };
    const centre = bed(0);
    const thickness = leather.getY(row) - centre;
    for (let j = 0; j <= quarter; j++) {
      const angle = (j * 2 * Math.PI) / sides;
      const z = leather.getZ(row + j);
      const support = j ? bed(z) : centre;
      const round = Math.cos(angle);
      const edge = 0.008 * (1 - round) ** 2;
      const height = thickness * round * (0.63 + 0.37 * round);
      for (const side of [1, -1]) {
        leather.setY(row + ((sides + side * j) % sides), support + edge + height);
        leather.setY(row + sides / 2 - side * j, support + edge);
      }
    }
  }
  computeVertexNormals(seat);
  // Raised welt around the cantle. Sample the seat itself so both sides
  // continue to agree with its rolled rear edge.
  const seatEdge: Point[] = [];
  const seatOrigin = 9.404; // Start the pattern at U=9 on the rear edge (x=-0.404).
  for (let i = weltIndex; i < leather.count; i += sides) {
    // Turn the open ends of the piping into the seat.
    const inset = i < sides || i + sides >= leather.count ? -0.009 : 0.002;
    seatEdge.push([leather.getX(i), leather.getY(i) + 0.002, leather.getZ(i) + inset]);
    // Measure across the curve, not by height. The underside now
    // crosses the elevation of the welt twice on either side.
    for (let j = 0; j < sides; j++) {
      const k = i - weltIndex + j;
      const dy = leather.getY(k) - leather.getY(i);
      const dz = Math.abs(leather.getZ(k)) - leather.getZ(i);
      const v = Math.sign(weltIndex - Math.min(j, sides - j)) * Math.hypot(dy, dz);
      seat.attributes.uv.setXY(k, seatOrigin + leather.getX(i), v);
    }
  }
  const welt = piping(seatEdge, 0.0053, 5);
  // The rounded edge is sewn from the same hide. Give it the seat's
  // coordinates so it shares its finish and the rider's moving shade.
  for (let i = 0; i < welt.attributes.uv.count; i++) {
    welt.attributes.uv.setXY(
      i,
      seatOrigin + welt.attributes.position.getX(i),
      0.006 * (welt.attributes.uv.getY(i) - 0.5)
    );
  }
  // On the inside the flap lies on the number cloth; ahead of the cloth it
  // drapes onto the shoulder. Its head is tucked beneath the saddle skirt.
  const flap = new THREE.PlaneGeometry(1, 1, 14, 10);
  const p = flap.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5,
      t = p.getY(i) + 0.5;
    const base = 1.604 + 0.039 * (2 * u - 1) ** 2 + 0.011 * u;
    const x = THREE.MathUtils.lerp(0.04 + 0.303 * u, -0.052 + 0.32 * u, t);
    // Tuck the upper edge inside the seat, below its lowest point
    // along the spine. A sheet projecting above it reads as a black slit.
    const y = THREE.MathUtils.lerp(base, 1.809 + 0.024 * u, t);
    // Ease over the exposed edge of the cloth rather than reproducing its
    // abrupt step in a piece of leather which spans both surfaces.
    const mantle = Math.max(width(x, y), width(x - 0.022, y) - 0.004, width(x, y - 0.016) - 0.012);
    const edge = Math.max(mantle + 0.009, (0.15 + 0.019 * Math.sin(Math.PI * u)) * t ** 2);
    const z = THREE.MathUtils.lerp(edge, 0.088, THREE.MathUtils.smoothstep(t, 0.76, 1));
    flap.attributes.uv.setXY(i, 8 + 0.31 * u, t * 0.23);
    p.setXYZ(i, x, y, z);
  }
  computeVertexNormals(flap);
  // The bound edge follows the cut of the skirt. Reuse the same sampled
  // edge for both sides so the thin leather reads edge-on in a pan.
  const rim: Point[] = [];
  const sample = (i: number) => rim.push([p.getX(i), p.getY(i), p.getZ(i) + 0.001]);
  for (let i = 1; i < 10; i++) sample(15 * i);
  for (let i = 0; i < 15; i++) sample(150 + i);
  for (let i = 9; i > 0; i--) sample(15 * i + 14);
  const binding = piping(rim, 0.0046, 5);

  const cloth = looseHem(mergeGeometries([left, right]));
  saddleContact(cloth, seat, flap);
  left.dispose();
  surface.forEach(piece => piece.geometry.dispose());
  material.dispose();
  return { seat, welt, flap, binding, cloth, ...racingStirrup() };
}
let saddlePattern: ReturnType<typeof cutSaddle> | undefined;

export function numberCloth() {
  return (saddlePattern ??= cutSaddle()).cloth.clone();
}

function cutForSide(pattern: THREE.BufferGeometry, side: number) {
  const copy = pattern.clone();
  if (side < 0) {
    copy.scale(1, 1, -1);
    // Mirroring reverses winding. Restore the exposed side before batching.
    const index = copy.getIndex()!.array;
    for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  }
  return copy;
}

export function fitSaddle(body: THREE.Group, mesh: MeshFactory, leather: THREE.Material, iron: THREE.Material) {
  const pattern = (saddlePattern ??= cutSaddle());
  body.add(mesh(pattern.seat.clone(), leather));
  for (const side of [-1, 1]) {
    body.add(
      mesh(cutForSide(pattern.welt, side), leather),
      mesh(cutForSide(pattern.flap, side), leather),
      mesh(cutForSide(pattern.binding, side), leather),
      mesh(cutForSide(pattern.strap, side), leather),
      mesh(cutForSide(pattern.branches, side), iron),
      mesh(cutForSide(pattern.tread, side), iron),
      mesh(cutForSide(pattern.eye, side), iron)
    );
  }
}

/** All the rigid pieces sharing a material and a joint can use one draw call.
 * Each input geometry belongs exclusively to its mesh. */
export function batchRigidMeshes(group: THREE.Object3D, preserve: Set<THREE.Object3D>) {
  const batches = new Map<THREE.Material, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>();
  for (const child of group.children) {
    if (child instanceof THREE.Group || child instanceof THREE.Bone) batchRigidMeshes(child, preserve);
    if (
      !(child instanceof THREE.Mesh) ||
      child instanceof THREE.SkinnedMesh ||
      child instanceof THREE.InstancedMesh ||
      preserve.has(child) ||
      !child.visible ||
      Array.isArray(child.material)
    )
      continue;
    const batch = batches.get(child.material) ?? [];
    batch.push(child);
    batches.set(child.material, batch);
  }
  for (const [material, batch] of batches) {
    if (batch.length < 2) continue;
    const geometry = mergeGeometries(
      batch.map(piece => {
        piece.updateMatrix();
        return piece.geometry.applyMatrix4(piece.matrix);
      })
    );
    if (!geometry) throw new Error("Incompatible racing tack geometry");
    const merged = new THREE.Mesh(geometry, material);
    merged.castShadow = batch.some(piece => piece.castShadow);
    merged.receiveShadow = true;
    for (const piece of batch) {
      group.remove(piece);
      piece.geometry.dispose();
    }
    group.add(merged);
  }
}
