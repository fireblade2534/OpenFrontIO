import {
  Difficulty,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { NationStructureBehavior } from "@openfront/engine/execution/nation/NationStructureBehavior";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { nationSamSiteLimit } from "@openfront/engine/game/NationSamLimits";
import { createGame, L } from "./core/pathfinding/_fixtures";

function setup(type = PlayerType.Nation) {
  const game = createGame(
    { width: 100, height: 100, grid: Array(10000).fill(L) },
    { difficulty: Difficulty.Impossible },
  );
  const player = game.addPlayer(new PlayerInfo("Test", type, null, "test_id"));
  game.map().forEachTile((tile) => player.conquer(tile));
  player.addGold(115_400_000_000n);
  game.endSpawnPhase();
  return { game, player };
}

it.each([
  [PlayerType.Nation, UnitType.SAMLauncher, 100],
  [PlayerType.Human, UnitType.SAMLauncher, 109],
  [PlayerType.Nation, UnitType.City, 109],
] as const)(
  "applies the ceiling to nation SAMs only (%s, %s)",
  (type, unitType, expected) => {
    const { game, player } = setup(type);
    const unit = player.buildUnit(unitType, game.ref(10, 10), {});
    for (let i = 1; i < 99; i++) unit.increaseLevel();
    game.addExecution(new UpgradeStructureExecution(player, unit.id(), 10));
    game.executeNextTick();
    expect(unit.level()).toBe(expected);
    expect(player.canUpgradeUnit(unit)).toBe(expected !== 100);
  },
);

it("limits sites and upgrades instead of building a fifth launcher", () => {
  const { game, player } = setup();
  const ai = new NationStructureBehavior(new PseudoRandom(7), game, player);
  const sam = UnitType.SAMLauncher;
  for (const x of [10, 30, 50, 70]) player.buildUnit(sam, game.ref(x, 10), {});
  player.buildUnit(UnitType.City, game.ref(10, 40), {});
  expect(nationSamSiteLimit(60000)).toBe(9);
  expect(ai["levelsDue"](sam, 2002, true)).toBe(16);
  expect(ai["maybeSpawnStructure"](sam)).toBe(true);
  expect(ai["buildCoveringSam"]()).toBe(false);
  game.executeNextTick();
  expect(player.units(sam)).toHaveLength(4);
  expect(player.unitsOwned(sam)).toBeGreaterThan(4);
});
