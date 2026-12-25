// @types/three describes the meshopt decoder, but not the simplifier next to it.
declare module "three/examples/jsm/libs/meshopt_simplifier.module.js" {
  export * from "meshoptimizer/simplifier";
}
