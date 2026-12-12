/** Unit-mass damped spring. Small substeps keep the integration stable at broadcast frame rates. */
export class HairSpring {
  value = 0;
  private velocity = 0;

  advance(target: number, frequency: number, dt: number, reset: boolean) {
    if (reset) {
      this.value = target;
      this.velocity = 0;
      return this.value;
    }
    const steps = Math.ceil(dt * 120);
    if (steps <= 0) return this.value;
    const h = dt / steps;
    const stiffness = frequency * frequency;
    const damping = 2 * 0.68 * frequency;
    for (let i = 0; i < steps; i++) {
      this.velocity += ((target - this.value) * stiffness - damping * this.velocity) * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}
