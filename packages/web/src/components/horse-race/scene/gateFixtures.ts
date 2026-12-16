import * as THREE from "three";
import { axleHeight, axleOffset } from "./gateWheel";

type Point = [number, number, number];
type Mount = (name: string, geometry: THREE.BufferGeometry, x: number, y: number, z: number) => void;
export const NUMBER_PLATE = { forward: 0.135, y: 3.73, width: 0.465, height: 0.62 };
export const GATE_HEADER = { forward: 0.101, y: 4.57, height: 0.619 };

/** The folded edges turn back under the channels. Keep the lettering on
 * the broad face, with a shallow bow between the mounting points so the
 * sky reflection changes across the metal as the camera moves. */
export function gateEnamel(width: number, height: number, bays: number) {
  const sign = new THREE.PlaneGeometry(width, height, Math.max(1, bays * 4), 4).rotateY(Math.PI / 2);
  const position = sign.getAttribute("position");
  const uv = sign.getAttribute("uv");
  const inset = 0.037;
  for (let i = 0; i < position.count; i++) {
    const row = Math.round(uv.getY(i) * 4);
    const edge = row === 0 || row === 4;
    const bay = uv.getX(i) * bays;
    const bow = 0.005 * Math.sin(Math.PI * bay) * Math.sin(1.9 * bay + 0.63);
    if (row === 1 || row === 3) {
      position.setY(i, (row - 2) * (height / 2 - inset));
      uv.setY(i, 0.5 + position.getY(i) / height);
    }
    position.setX(i, edge ? -0.012 : bow);
  }
  sign.computeVertexNormals();
  return sign;
}

/** Fixed fittings join the same three painted/rubber batches as the GLB.
 * All runs end at a terminal or clamp instead of hanging in the stalls. */
export function gateFixtures(add: Mount) {
  function strip(center: Point, size: Point, material = "GateWhite") {
    add(material, new THREE.BoxGeometry(...size), ...center);
  }
  function hose(center: Point, route: Point[], radius: number) {
    const path = new THREE.CatmullRomCurve3(route.map(p => new THREE.Vector3(...p)));
    add("GateRubber", new THREE.TubeGeometry(path, 10, radius, 5), ...center);
  }
  return {
    header(x: number, top: number, bottom: number, bays: number) {
      if (!bays) return;
      const { forward, y, height } = GATE_HEADER;
      const upper = y + height / 2,
        lower = y - height / 2;
      const span = top - bottom,
        middle = (top + bottom) / 2;
      // The GLB backing ends at x + 75 mm. The upper channel projects
      // over the enamel and the lower channel rests on the white truss.
      strip([x + 0.044, upper + 0.028, middle], [0.266, 0.052, span + 0.076], "GateGreen");
      strip([x + 0.169, upper + 0.001, middle], [0.022, 0.049, span + 0.078], "GateGreen");
      strip([x + 0.108, upper - 0.009, middle], [0.12, 0.028, span], "GateRubber");
      strip([x + 0.024, lower - 0.009, middle], [0.223, 0.049, span + 0.069], "GateGreen");
      strip([x + 0.125, lower + 0.012, middle], [0.034, 0.021, span + 0.071]);
      for (const end of [top, bottom]) {
        strip([x + 0.018, y, end], [0.199, height + 0.011, 0.059], "GateGreen");
      }
      for (let i = 0; i <= bays; i++) {
        const z = top - (span * i) / bays;
        // The lower clips tie the header to the partition uprights.
        strip([x + 0.104, lower - 0.042, z], [0.084, 0.157, 0.124], "GateGreen");
        for (const h of [lower - 0.059, upper - 0.048]) {
          const reach = h < y ? 0.146 : forward;
          add(
            "GateWhite",
            new THREE.CylinderGeometry(0.015, 0.019, 0.026, 6).rotateZ(-Math.PI / 2),
            x + reach + 0.006,
            h,
            z
          );
        }
      }
    },
    numberCase(x: number, z: number, pitch: number) {
      // Recess the backing well behind the enamel. Only the two folded
      // sides meet its face: a flush backing z-fights in the long shot.
      const { forward, y, width, height } = NUMBER_PLATE;
      strip([x + 0.064, y, z], [0.074, height + 0.012, width + 0.015], "GateGreen");
      strip([x + forward - 0.03, y, z], [0.014, height + 0.013, width + 0.028], "GateRubber");
      const top = y + height / 2;
      strip([x + 0.125, top + 0.026, z], [0.25, 0.044, 0.556], "GateGreen");
      strip([x + 0.247, top + 0.009, z], [0.017, 0.052, 0.56]);
      strip([x + 0.114, y - height / 2 - 0.012, z], [0.071, 0.022, 0.515]);
      for (const side of [-1, 1]) {
        strip([x + 0.124, y, z + side * 0.239], [0.044, height, 0.019], "GateRubber");
        strip([x + 0.121, y, z + side * 0.252], [0.068, height + 0.009, 0.018]);
        strip([x + 0.16, top - 0.031, z + side * 0.268], [0.166, 0.07, 0.018], "GateGreen");
        strip([x + 0.05, 4.103, z + side * 0.154], [0.071, 0.13, 0.063]);
      }
      // White galvanized channel and a protected loom inside the truss.
      strip([x + 0.087, 3.608, z], [0.035, 0.073, pitch - 0.09]);
      strip([x + 0.087, 4.204, z], [0.071, 0.052, pitch - 0.022]);
      const span = pitch * 0.5 - 0.265;
      hose(
        [x, 0, z + 0.255],
        [
          [0.117, 3.83, 0],
          [0.135, 3.79, 0.3 * span],
          [0.124, 3.88, 0.6 * span],
          [0.105, 3.989, 0.83 * span],
          [0.087, 4.016, span],
        ],
        0.015
      );
    },
    lamp(x: number, z: number) {
      // Feed each lamp around the side of the rain hood, clear of the
      // lens and the moving leaves below. The post hides the return.
      hose(
        [x, 0, z],
        [
          [0.065, 3.23, 0.1],
          [0.074, 3.26, 0.155],
          [0.066, 3.4, 0.157],
          [0.047, 3.49, 0.116],
          [0.041, 3.58, 0.044],
        ],
        0.013
      );
      strip([x + 0.085, 3.844, z], [0.048, 0.31, 0.165], "GateGreen");
      // One end of the loom is clamped to the post, the other has a
      // strain relief where it enters the lamp. Keep the lens clear.
      strip([x + 0.113, 3.824, z], [0.022, 0.066, 0.183]);
      strip([x + 0.129, 3.824, z], [0.017, 0.083, 0.048], "GateGreen");
      strip([x + 0.069, 3.23, z + 0.12], [0.066, 0.067, 0.051], "GateRubber");
      for (const side of [-1, 1]) {
        strip([x + 0.141, 3.346, z + side * 0.117], [0.209, 0.055, 0.014]);
      }
    },
    jack(x: number, edge: number, side: number) {
      const z = edge + side * 0.24;
      strip([x + 0.16, 3.89, z], [0.031, 0.36, 0.22]);
      strip([x + 0.18, 3.902, z], [0.017, 0.296, 0.167], "GateGreen");
      // Recessed latch on the access cover, clear of the lift piston.
      strip([x + 0.192, 3.923, z], [0.016, 0.064, 0.114], "GateRubber");
      strip([x + 0.208, 3.947, z], [0.034, 0.022, 0.126]);
      strip([x + 0.202, 3.764, z], [0.04, 0.023, 0.151]);
      for (const y of [1.09, 1.595, 2.305]) {
        add("GateWhite", new THREE.CylinderGeometry(0.084, 0.084, 0.057, 10), x + 0.128, y, z);
      }
      // Hydraulic hose from the lift cylinder to the lower coupling.
      hose(
        [x, 0, z],
        [
          [0.13, 2.25, side * 0.06],
          [0.15, 2.22, side * 0.151],
          [0.15, 1.95, side * 0.198],
          [0.128, 1.37, side * 0.181],
          [0.092, 1.005, side * 0.108],
        ],
        0.023
      );
      strip([x + 0.126, 1.97, z + side * 0.15], [0.083, 0.053, 0.162]);
      // Six studs are already present on the GLB hub. Seat the nuts on
      // those studs, keeping the disc and axle visible between them.
      const axle = edge + side * axleOffset;
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3;
        add(
          "GateWhite",
          new THREE.CylinderGeometry(0.022, 0.022, 0.026, 6).rotateX(Math.PI / 2),
          x + 0.18 * Math.cos(angle),
          axleHeight + 0.18 * Math.sin(angle),
          axle + side * 0.195
        );
      }
      add(
        "GateRubber",
        new THREE.CylinderGeometry(0.123, 0.123, 0.032, 16).rotateX(Math.PI / 2),
        x,
        axleHeight,
        axle + side * 0.183
      );
      add(
        "GateWhite",
        new THREE.CylinderGeometry(0.066, 0.078, 0.025, 12).rotateX((side * Math.PI) / 2),
        x,
        axleHeight,
        axle + side * 0.249
      );
    },
    runningBoard(edge: number, side: number) {
      // Outboard sill between the wheels. The rear crew step remains at
      // its surveyed height and the exit side of the gates stays clear.
      const z = edge + side * 0.512;
      strip([0, 0.41, z], [3.17, 0.067, 0.406], "GateGreen");
      strip([0, 0.422, z + side * 0.205], [3.17, 0.073, 0.027]);
      for (let i = 0; i < 4; i++) {
        strip([0, 0.454, z + side * (0.096 * i - 0.144)], [3.15, 0.028, 0.053]);
      }
      for (const x of [-1.4, -0.46, 0.46, 1.4]) {
        strip([x, 0.339, z - side * 0.065], [0.068, 0.075, 0.493], "GateGreen");
      }
    },
  };
}
