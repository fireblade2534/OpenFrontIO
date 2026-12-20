import { GameType } from "@openfront/engine-api/game/GameTypes";
import {
  ErrorUpdate,
  GameUpdateType,
  WinUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import { MapFiles } from "@openfront/engine-api/game/MapFiles";
import {
  AllPlayersStats,
  GameStartInfo,
  Turn,
  Winner,
} from "@openfront/engine-api/Schemas";
import { recordEndStats } from "./game/GameImpl";
import { humanStatsSnapshot } from "./game/HumanStats";
import { createGameRunner } from "./GameRunner";

export interface ReplayedWinner {
  // undefined when the turns run out before anyone wins, or the match was
  // cancelled (a winnerless Win update).
  winner: Winner;
  allPlayersStats: AllPlayersStats;
  // Kept separate so winner-vote comparisons still use the original tick.
  finalStats?: AllPlayersStats;
  // The tick the simulation declared the result on; null if it never did.
  tick: number | null;
}

/**
 * Re-runs a game from its start info, turn log and map files and reports the
 * first result the simulation reaches — the same Win update every in-sync client
 * votes on. The server's own check on a disputed winner vote; it runs in a
 * subprocess (src/server/WinnerReplayChild.ts), the one place the server
 * loads the engine.
 */
export async function replayWinner(
  gameStart: GameStartInfo,
  turns: Turn[],
  map: MapFiles,
): Promise<ReplayedWinner> {
  let win: WinUpdate | null = null;
  let result: ReplayedWinner | undefined;
  let error: ErrorUpdate | null = null;
  const runner = await createGameRunner(gameStart, undefined, map, (gu) => {
    if ("errMsg" in gu) {
      error = gu;
      return;
    }
    win ??= gu.updates[GameUpdateType.Win][0] ?? null;
  });
  for (const turn of turns) {
    runner.addTurn(turn);
    if (!runner.executeNextTick()) {
      const err = error as ErrorUpdate | null;
      throw new Error(
        `replay failed at turn ${turn.turnNumber}: ${err?.errMsg}\n${err?.stack}`,
      );
    }
    if (win !== null && !result) {
      const w = win as WinUpdate;
      result = {
        winner: w.winner,
        allPlayersStats: w.allPlayersStats,
        tick: runner.game.ticks(),
      };
      if (
        gameStart.config.gameType !== GameType.Private ||
        !w.winner ||
        turn === turns[turns.length - 1]
      )
        return result;
      // The engine updates its stats in place while play continues.
      result.allPlayersStats = humanStatsSnapshot(runner.game).stats;
    }
  }
  if (result) {
    // Include players who were alive at victory but lost their land later.
    recordEndStats(runner.game, runner.game.allPlayers());
    return { ...result, finalStats: runner.game.stats().stats() };
  }
  return {
    winner: undefined,
    allPlayersStats: runner.game.stats().stats(),
    tick: null,
  };
}
