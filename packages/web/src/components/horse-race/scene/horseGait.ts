// Express the gallop in horse-local metres and radians. The rider, limbs and
// live tail follow the same body pose that a cut into a replay reconstructs.
export const gallopCadence = (speedFraction: number, seed: number) =>
  (1.55 + 0.81 * speedFraction) * (0.977 + (seed % 7) * 0.007);

export const gallopElevation = (phase: number, speedFraction: number) =>
  -0.055 + Math.sin(phase - 1.00) * 0.087 * speedFraction;

export const gallopPitch = (phase: number, speedFraction: number) =>
  Math.sin(phase + 0.24) * 0.079 * speedFraction;
