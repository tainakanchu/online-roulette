import "i18next";

declare module "i18next" {
  interface CustomTypeOptions {
    // 訳文のキーは型付けしていないので、変数の渡し忘れの検査は使わない（t(key, params?) をそのまま書く）
    strictInterpolationChecks: false;
    // index.ts の init と同じ設定にする
    returnEmptyString: true;
  }
}
