import type * as THREE from "three";
import type { TrackPoint } from "../../../utils/trackPath";
import { ROOF, STANDS } from "./standCanopy";

/** Signed distance in half-widths from the centreline, and the height
 * of the rail in world space. The tangent approximation is local to
 * each horse, including on a bend and during a passing manoeuvre. */
export function reflectionTrackPlane(out: THREE.Vector4, p: TrackPoint, lateral: number, halfWidth: number) {
  const x = -p.dirZ / halfWidth,
    z = p.dirX / halfWidth;
  return out.set(x, z, lateral / halfWidth - x * p.x - z * p.z, p.y + 1.04);
}

// The same landmarks move across the goggles and both eyes. Integrate
// narrow highlights over their projected width so they fade at a distance.
export const COURSE_REFLECTION = /* glsl */ `
  uniform vec4 uTrack;

  float reflectedTube(float rayY, float height, float radius, float invRange, float pixel) {
    float gap = abs(rayY + height * invRange);
    float width = radius * invRange;
    return (1.0 - smoothstep(max(0.0, width - pixel), width + pixel, gap)) * min(1.0, width / pixel);
  }

  float trackRail(vec3 site, vec3 ray, float footprint) {
    float across = dot(ray.xz, uTrack.xy);
    float lateral = dot(site.xz, uTrack.xy) + uTrack.z;
    float distanceToSide = max(0.025, 1.0 - sign(across) * lateral);
    return reflectedTube(ray.y, site.y - uTrack.w, 0.06, abs(across) / distanceToSide, 0.003 + 0.54 * footprint);
  }

  // Project onto the actual home straight frontage in homogeneous
  // coordinates. Rays parallel to the facade need no special case.
  struct StandLight { float mask; float glass; float tier; };
  StandLight standLight(vec3 site, vec3 ray, float footprint) {
    site -= vec3(${((STANDS.start + STANDS.end) / 2).toFixed(3)}, 0.0, ${STANDS.front.toFixed(3)});
    float toward = max(0.0, -ray.z);
    vec2 facade = site.xy * toward + site.z * ray.xy;
    float span = ${ROOF.span.toFixed(3)} * toward;
    float top = ${(ROOF.height + ROOF.lip.y).toFixed(3)} * toward;
    float blur = 0.25 + 0.48 * footprint * max(1.0, site.z);
    float mask = smoothstep(0.02, 0.09, toward) * step(0.0, site.z)
      * smoothstep(-blur, blur, min(span - abs(facade.x), min(top - facade.y, facade.y)));
    float mullion = 0.5 + 0.5 * sin(facade.x / max(0.04, toward));
    float glass = smoothstep(0.1, 0.6, mullion) * (1.0 - smoothstep(0.75, 3.5, blur));
    float tier = 1.0 - smoothstep(0.0, 1.2 * toward + blur, abs(facade.y - 0.62 * top));
    return StandLight(mask, glass, tier);
  }
`;
