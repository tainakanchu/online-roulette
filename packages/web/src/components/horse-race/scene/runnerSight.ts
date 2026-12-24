import { Frustum, Matrix4, Vector3, type Camera } from "three";
import { LIP_PENUMBRA, standShadeMargin, SUN_DIRECTION } from "./standCanopy";

// From the flying tail to a raised fist, a mounted runner stays within 2.5 m
// of a point 1.4 m above its root in every gait. The half metre on top covers
// the filter of the shadow map as well.
export const RUNNER_HEIGHT = 1.4;
export const RUNNER_RADIUS = 3;
// The low sun carries the shadow of the cap 7 m along its rays on level
// ground, and up to 8.8 m where the bank falls away outside the second turn.
export const SHADOW_REACH = 10;

const middle = new Vector3();

/**
 * In the shade of the stand a runner cannot throw a shadow. The roof has already stopped every ray that it could
 * block, down to the ground behind it. That covers the field at the finish of a race on turf.
 */
export function isSheltered(root: Vector3) {
  middle.copy(root).y += RUNNER_HEIGHT;
  // Along the rays, the disc that the runner covers stretches by the sine of the height of the sun.
  return standShadeMargin(middle) > RUNNER_RADIUS / SUN_DIRECTION.y + LIP_PENUMBRA;
}

/** Which runners matter to the cameras of one frame. Errs on the side of drawing. */
export class RunnerSight {
  private everyone = false;
  private readonly views: Frustum[] = [];
  private count = 0;
  private readonly matrix = new Matrix4();
  private readonly near = new Vector3();
  private readonly far = new Vector3();

  /** Start a frame, with the whole field in sight if `everyone` is wanted. */
  begin(everyone = false) {
    this.everyone = everyone;
    this.count = 0;
  }

  /** Add a camera which has made its last move of the frame. */
  watch(camera: Camera) {
    camera.updateMatrixWorld();
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const view = (this.views[this.count++] ??= new Frustum());
    view.setFromProjectionMatrix(this.matrix);
  }

  /** The horse or its rider may be in the picture. */
  sees(root: Vector3) {
    return this.reaches(root, 0);
  }

  /** The horse or the shadow it throws may be in the picture. */
  seesShadow(root: Vector3) {
    return this.reaches(root, SHADOW_REACH);
  }

  // Sweep the sphere away from the sun. A capsule is out of the picture for
  // certain when both of its ends lie behind the same side of the frustum.
  private reaches(root: Vector3, sweep: number) {
    if (this.everyone) return true;
    const { near, far } = this;
    near.copy(root);
    near.y += RUNNER_HEIGHT;
    far.copy(near).addScaledVector(SUN_DIRECTION, -sweep);
    for (let i = 0; i < this.count; i++) {
      const outside = this.views[i].planes.some(
        side => Math.max(side.distanceToPoint(near), side.distanceToPoint(far)) < -RUNNER_RADIUS
      );
      if (!outside) return true;
    }
    return false;
  }
}
