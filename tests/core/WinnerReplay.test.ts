import {
  GameMapSize,
  RankedType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  WinUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import { GameStartInfo, Turn } from "@openfront/engine-api/Schemas";
import { createGameRunner } from "@openfront/engine/GameRunner";
import { replayWinner } from "@openfront/engine/WinnerReplay";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";
import { describe, expect, it } from "vitest";
import { scriptedGameStart, TestDataMapLoader } from "../util/ScriptedGame";

const [P1, P2] = ["HUMAN001", "HUMAN002"];

// A ranked 1v1 on plains: both players spawn, then `quitter` drops after the
// spawn phase, which hands the other the win on the next win check.
function gameStart(): GameStartInfo {
  const start = scriptedGameStart({
    gameMapSize: GameMapSize.Normal,
    rankedType: RankedType.OneVOne,
    nations: "disabled",
    bots: 0,
    doomsdayClock: { enabled: false, speed: "veryfast" },
  });
  return { ...start, players: start.players.slice(0, 2) };
}

// The plains files, as the host would read and pass them in.
const mapFiles = () =>
  loadMapFiles(
    new TestDataMapLoader("plains"),
    gameStart().config.gameMap,
    GameMapSize.Normal,
  );

// Plays the game live, the way a client would, and returns its turn log and
// the Win update the live game produced.
async function playLive(
  quitter: string,
): Promise<{ turns: Turn[]; win: WinUpdate }> {
  let win: WinUpdate | null = null;
  const runner = await createGameRunner(
    gameStart(),
    undefined,
    await mapFiles(),
    (gu) => {
      if ("errMsg" in gu) throw new Error(gu.errMsg);
      win ??= gu.updates[GameUpdateType.Win][0] ?? null;
    },
  );
  const game = runner.game;
  const turns: Turn[] = [];
  let quit = false;
  for (let tick = 0; win === null; tick++) {
    if (tick > 2000) throw new Error("live game never produced a winner");
    const turn: Turn = { turnNumber: tick, intents: [] };
    if (tick === 5) {
      turn.intents.push(
        { type: "spawn", tile: game.ref(20, 20), clientID: P1 },
        { type: "spawn", tile: game.ref(80, 80), clientID: P2 },
      );
    }
    if (!quit && !game.inSpawnPhase()) {
      turn.intents.push({
        type: "mark_disconnected",
        isDisconnected: true,
        clientID: quitter,
      });
      quit = true;
    }
    turns.push(turn);
    runner.addTurn(turn);
    runner.executeNextTick();
  }
  return { turns, win };
}

describe("replayWinner", () => {
  it("reaches the same result as the live game", async () => {
    const { turns, win } = await playLive(P2);
    expect(win.winner).toEqual(["player", P1]);

    const replayed = await replayWinner(gameStart(), turns, await mapFiles());

    expect(replayed.winner).toEqual(win.winner);
    expect(replayed.allPlayersStats).toEqual(win.allPlayersStats);
    expect(replayed.tick).toBe(turns.length);
  });

  it("keeps the original result while counting a nuke launched after victory", async () => {
    const { turns, win } = await playLive(P2);
    const winTick = turns.length;
    const start = gameStart();
    start.config.instantBuild = true;
    for (let i = 0; i < 650; i++) {
      const turn: Turn = { turnNumber: turns.length, intents: [] };
      if (i === 1 || i === 450) {
        turn.intents.push({
          type: "build_unit",
          clientID: P1,
          unit: i === 1 ? UnitType.MissileSilo : UnitType.AtomBomb,
          tile: i === 1 ? 2020 : 8080,
        });
      }
      turns.push(turn);
    }
    const final = await replayWinner(start, turns, await mapFiles());
    expect(final.allPlayersStats[P1]?.bombs).toBeUndefined();
    expect(final.winner).toEqual(win.winner);
    expect(final.tick).toBe(winTick);
    expect(final.finalStats?.[P1]?.gold?.[0]).toBeGreaterThan(
      final.allPlayersStats[P1]?.gold?.[0] ?? 0n,
    );
    expect(final.finalStats?.[P2]?.finalTiles).toBeLessThan(
      final.allPlayersStats[P2]?.finalTiles ?? 0n,
    );
    expect(final.finalStats?.[P1]?.units?.silo?.[0]).toBe(1n);
    expect(final.finalStats?.[P1]?.bombs?.abomb).toEqual([1n, 1n]);
  });

  it("follows the turn log, not anyone's claim", async () => {
    const { turns } = await playLive(P1);
    const replayed = await replayWinner(gameStart(), turns, await mapFiles());
    expect(replayed.winner).toEqual(["player", P2]);
  });

  it("reports no winner when the turns end before anyone wins", async () => {
    const { turns } = await playLive(P2);
    const replayed = await replayWinner(
      gameStart(),
      turns.slice(0, -20),
      await mapFiles(),
    );
    expect(replayed.winner).toBeUndefined();
    expect(replayed.tick).toBeNull();
    expect(Object.keys(replayed.allPlayersStats).sort()).toEqual([P1, P2]);
  });
});
