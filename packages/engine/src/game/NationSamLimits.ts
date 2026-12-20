// High-income games can grow city levels indefinitely. Limit launchers
// by territory instead, allowing overlap and a small core defense.
export const NATION_SAM_MAX_LEVEL = 100;

export function nationSamSiteLimit(tiles: number): number {
  return Math.max(4, Math.ceil(tiles / 6750));
}
