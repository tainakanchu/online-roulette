import { expect, it, vi } from "vitest";
import { loadNewsModels } from "../newsStudio";
import { RaceScene } from "../RaceScene";

vi.mock("../newsStudio", () => ({ NewsStudio: vi.fn(), StudioRoom: vi.fn(), loadNewsModels: vi.fn() }));

it("スタジオのコードが届く前に画面を閉じたら、モデルも 3D テクスチャも頼まない", async () => {
  const scene = Object.assign(Object.create(RaceScene.prototype), { disposed: false, studioLoading: null });
  const loading = scene.prepareNews();
  scene.disposed = true;
  expect(await loading).toBeNull();
  expect(loadNewsModels).not.toHaveBeenCalled();
});
