import { packedBuffers, packSkin, sculptAuthoredSkins } from "./horseSkinSculpt";

sculptAuthoredSkins()
  .then(skins => {
    const packed = skins.map(packSkin);
    self.postMessage(packed, { transfer: packed.flatMap(packedBuffers) });
  })
  // Told the reason, the page sculpts by itself.
  .catch(error => self.postMessage(String(error)));
