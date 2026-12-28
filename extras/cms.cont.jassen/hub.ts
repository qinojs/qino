import { ApiError } from "@qino/qino";

import { buildDeck, canPlayAloechlen, canPlayJass, canPlayTschau, DECKS, hoseScore, isDeckId, rankOrder, scoreTrick, shuffle, sortHand } from "./decks.ts";

import type { App } from "@qino/qino";
import type { Card, DeckId, GameMode, Trump } from "./decks.ts";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const IDLE_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PLAYERS = 6;
const MAX_NAME = 24;

type Seat = {
  id: string;
  name: string;
  hand: Card[];
  tricks: number;
  points: number;
  lives: number;
  isBot: boolean;
  lastSeen: number;
};

type PileCard = {
  card: Card;
  playerId: string;
  playerName: string;
  x: number;
  y: number;
  rot: number;
};

type LastTrick = {
  winnerId: string;
  winnerName: string;
  points: number;
  cards: Card[];
};

type Listener = (view: ReturnType<typeof tableView>) => void;

type Table = {
  code: string;
  nodeId: number;
  name: string;
  deck: DeckId;
  mode: GameMode;
  dealCount: number;
  trump: Trump;
  direction: 1 | -1;
  pendingDraw: number;
  wishSuit: string;
  winnerId: string | null;
  banner: string;
  comboCount: number;
  lastPlayerId: string | null;
  passedIds: string[];
  finishOrder: string[];
  prevFinishOrder: string[];
  knockerId: string | null;
  location: { lat: number; lon: number; updated: number } | null;
  players: Seat[];
  drawPile: Card[];
  pile: PileCard[];
  lastTrick: LastTrick | null;
  turn: number;
  round: number;
  trickComplete: boolean;
  version: number;
  updated: number;
  listeners: Map<string, Set<Listener>>;
};

const hubs = new WeakMap<App, JassHub>();

/** Per-App hub so tenants never share tables. */
export function hub(app: App): JassHub {
  return hubs.getOrInsertComputed(app, () => new JassHub());
}

/** Haversine distance in meters between two WGS84 coordinates. */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6371000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function cleanName(name: unknown, fallback: string): string {
  return String(name ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_NAME) || fallback;
}

function validCoords(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
  const la = Number(lat), lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
  if (la < -90 || la > 90 || lo < -180 || lo > 180) return null;
  return { lat: la, lon: lo };
}

function makeCode(existing: Map<string, Table>): string {
  const bytes = new Uint8Array(4);
  for (let attempt = 0; attempt < 32; attempt++) {
    crypto.getRandomValues(bytes);
    let code = "";
    for (let i = 0; i < 4; i++) code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
    if (!existing.has(code)) return code;
  }
  return String(Date.now()).slice(-6);
}

function newSeat(id: string, name: string, isBot = false): Seat {
  return { id, name, hand: [], tricks: 0, points: 0, lives: 3, isBot, lastSeen: Date.now() };
}

function pushBot({ players }: Table) {
  players.push(newSeat(`bot_${crypto.randomUUID().slice(0, 8)}`, `Bot ${players.filter((p) => p.isBot).length + 1}`, true));
}

/** The player's seat; throws unless they sit at the table. */
function seatIndex(table: Table, playerId: string): number {
  const index = table.players.findIndex((p) => p.id === playerId);
  if (index < 0) throw new ApiError(403, "Not seated at this table");
  return index;
}

function jitter(seed: number) {
  const n = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return n - Math.floor(n);
}

/** A card laid straight on the pile. */
const laid = (card: Card, seat: Seat): PileCard => ({ card, playerId: seat.id, playerName: seat.name, x: 0, y: 0, rot: 0 });

/** A card as tossed on the pile: a bit off center and turned. */
function thrown(card: Card, seat: Seat, seed: number): PileCard {
  return {
    ...laid(card, seat),
    x: (jitter(seed) - 0.5) * 0.22,
    y: (jitter(seed + 1) - 0.5) * 0.16,
    rot: (jitter(seed + 2) - 0.5) * 0.32,
  };
}

function isRoundFinished(table: Table): boolean {
  if (table.round === 0) return true;
  if (table.winnerId) return true;
  return table.mode === "jass" && !table.pile.length && table.players.every((p) => !p.hand.length);
}

const isTrickComplete = (table: Table) =>
  table.players.length > 0 && table.players.every((p) => table.pile.some((e) => e.playerId === p.id));

function replacePlayerId(table: Table, fromId: string, toId: string, toName: string) {
  if (table.lastPlayerId === fromId) table.lastPlayerId = toId;
  if (table.knockerId === fromId) table.knockerId = toId;
  if (table.winnerId === fromId) table.winnerId = toId;
  table.passedIds = table.passedIds.map((id) => (id === fromId ? toId : id));
  table.finishOrder = table.finishOrder.map((id) => (id === fromId ? toId : id));
  table.prevFinishOrder = table.prevFinishOrder.map((id) => (id === fromId ? toId : id));
  for (const entry of table.pile) {
    if (entry.playerId === fromId) {
      entry.playerId = toId;
      entry.playerName = toName;
    }
  }
}

function aloechlenRank(order: string[], id: string, total: number): string {
  const idx = order.indexOf(id);
  if (idx < 0) return "";
  if (idx === 0) return "Präsident";
  if (idx === total - 1) return "A-loch";
  if (total >= 4 && idx === 1) return "Vize";
  if (total >= 4 && idx === total - 2) return "Vize-A";
  return `Platz ${idx + 1}`;
}

function tableView(table: Table, playerId: string) {
  const myIndex = table.players.findIndex((p) => p.id === playerId);
  const me = table.players[myIndex];
  return {
    code: table.code,
    name: table.name,
    deck: table.deck,
    mode: table.mode,
    dealCount: table.dealCount,
    trump: table.trump,
    direction: table.direction,
    pendingDraw: table.pendingDraw,
    wishSuit: table.wishSuit,
    winnerId: table.winnerId,
    banner: table.banner,
    comboCount: table.comboCount,
    knockerId: table.knockerId,
    finishOrder: [...table.finishOrder],
    hasLocation: !!table.location,
    round: table.round,
    turn: table.turn,
    turnPlayerId: table.players[table.turn]?.id ?? null,
    trickComplete: table.trickComplete,
    drawCount: table.drawPile.length,
    pile: [...table.pile],
    topCard: table.pile.at(-1) ?? null,
    lastTrick: table.lastTrick,
    version: table.version,
    me: me ? {
      id: me.id,
      name: me.name,
      seat: myIndex,
      hand: [...me.hand],
      hoseScore: table.mode === "hoseabe" ? hoseScore(me.hand) : 0,
    } : null,
    players: table.players.map((p, seat) => ({
      id: p.id,
      name: p.name,
      seat,
      cardCount: p.hand.length,
      tricks: p.tricks,
      points: p.points,
      lives: p.lives,
      rankLabel: table.mode === "aloechlen" ? aloechlenRank(table.finishOrder, p.id, table.players.length) : "",
      isBot: p.isBot,
    })),
  };
}

export class JassHub {
  #tables = new Map<string, Table>();

  #prune() {
    const cutoff = Date.now() - IDLE_TTL_MS;
    for (const [code, table] of this.#tables) {
      if (table.updated < cutoff && table.listeners.size === 0) this.#tables.delete(code);
    }
  }

  #get(code: string): Table {
    const key = String(code ?? "").trim().toUpperCase();
    const table = this.#tables.get(key);
    if (!table) throw new ApiError(404, "Table not found");
    return table;
  }

  subscribe(code: string, playerId: string, fn: Listener): () => void {
    const table = this.#get(code);
    const set = table.listeners.getOrInsertComputed(playerId, () => new Set());
    set.add(fn);
    fn(tableView(table, playerId));
    return () => {
      set.delete(fn);
      if (!set.size) table.listeners.delete(playerId);
    };
  }

  nearby(nodeId: number, opts: { lat?: number; lon?: number; radius?: number } = {}) {
    this.#prune();
    const coords = validCoords(opts.lat, opts.lon);
    if (!coords) return []; // without client coordinates we never expose location-pinned tables
    const radius = Math.min(Math.max(Number(opts.radius) || 2000, 100), 50000);
    const results: {
      code: string;
      name: string;
      deck: DeckId;
      mode: GameMode;
      players: number;
      distance: number;
    }[] = [];

    for (const table of this.#tables.values()) {
      if (table.nodeId === nodeId && table.location) {
        const dist = distanceMeters(coords.lat, coords.lon, table.location.lat, table.location.lon);
        if (dist <= radius) {
          results.push({
            code: table.code,
            name: table.name,
            deck: table.deck,
            mode: table.mode,
            players: table.players.length,
            distance: dist,
          });
        }
      }
    }

    return results.sort((a, b) => a.distance - b.distance);
  }

  create(
    nodeId: number,
    player: { id: string; name?: string },
    opts: { name?: string; deck?: DeckId; mode?: GameMode; lat?: number; lon?: number } = {},
  ) {
    this.#prune();
    const code = makeCode(this.#tables);
    const deck = isDeckId(opts.deck) ? opts.deck : "swiss36";
    const mode = opts.mode ?? "jass";
    const coords = validCoords(opts.lat, opts.lon);
    const now = Date.now();
    const table: Table = {
      code,
      nodeId,
      name: cleanName(opts.name, "Jasstisch"),
      deck,
      mode,
      dealCount: mode === "jass" ? 9 : 7,
      trump: "",
      direction: 1,
      pendingDraw: 0,
      wishSuit: "",
      winnerId: null,
      banner: "",
      comboCount: 0,
      lastPlayerId: null,
      passedIds: [],
      finishOrder: [],
      prevFinishOrder: [],
      knockerId: null,
      location: coords ? { ...coords, updated: now } : null,
      players: [newSeat(player.id, cleanName(player.name, "Spieler 1"))],
      drawPile: [],
      pile: [],
      lastTrick: null,
      turn: 0,
      round: 0,
      trickComplete: false,
      version: 1,
      updated: now,
      listeners: new Map(),
    };
    this.#tables.set(code, table);
    return tableView(table, player.id);
  }

  join(code: string, player: { id: string; name?: string }, opts: { lat?: number; lon?: number } = {}) {
    const table = this.#get(code);
    const now = Date.now();
    const existing = table.players.find((p) => p.id === player.id);
    if (existing) {
      if (player.name) existing.name = cleanName(player.name, existing.name);
      existing.lastSeen = now;
    } else {
      const botIndex = table.players.findIndex((p) => p.isBot);
      const activeRound = !isRoundFinished(table) && table.mode !== "free";
      if (activeRound) {
        if (botIndex < 0) throw new ApiError(409, "Runde läuft — bitte nächste Runde abwarten");
        const bot = table.players[botIndex];
        const nextName = cleanName(player.name, `Spieler ${botIndex + 1}`);
        const oldId = bot.id;
        bot.id = player.id;
        bot.name = nextName;
        bot.isBot = false;
        bot.lastSeen = now;
        replacePlayerId(table, oldId, player.id, nextName);
      } else if (botIndex >= 0 && table.round === 0) {
        table.players[botIndex] = newSeat(player.id, cleanName(player.name, `Spieler ${botIndex + 1}`));
      } else {
        if (table.players.length >= MAX_PLAYERS) throw new ApiError(409, "Table is full");
        table.players.push(newSeat(player.id, cleanName(player.name, `Spieler ${table.players.length + 1}`)));
      }
    }
    const coords = validCoords(opts.lat, opts.lon);
    if (coords && !table.location) table.location = { ...coords, updated: now };
    return emit(table, player.id);
  }

  leave(code: string, playerId: string) {
    const table = this.#get(code);
    const idx = table.players.findIndex((p) => p.id === playerId);
    if (idx < 0) return { ok: true };
    table.players.splice(idx, 1);
    if (idx < table.turn) table.turn--;
    if (table.turn >= table.players.length) table.turn = 0;
    if (!table.players.some((p) => !p.isBot)) {
      this.#tables.delete(table.code);
      return { ok: true };
    }
    if (!isRoundFinished(table)) {
      if (table.mode === "jass") {
        if (table.players.length <= 1) {
          table.pile = [];
          table.trickComplete = false;
        } else if (isTrickComplete(table)) {
          table.trickComplete = true;
        }
      } else if (table.mode === "hoseabe") {
        if (table.knockerId === playerId) table.knockerId = null;
        const active = table.players.filter((p) => p.lives >= 0);
        if (active.length <= 1) {
          finishHoseRound(table);
        } else if (table.players[table.turn]?.lives < 0) {
          table.turn = nextActiveSeat(table, table.turn, (p) => p.lives >= 0);
        }
      } else if (table.mode === "aloechlen") {
        table.passedIds = table.passedIds.filter((id) => id !== playerId);
        table.finishOrder = table.finishOrder.filter((id) => id !== playerId);
        if (table.lastPlayerId === playerId) table.lastPlayerId = null;
        const remaining = table.players.filter((p) => p.hand.length);
        if (remaining.length <= 1) {
          if (remaining.length === 1 && !table.finishOrder.includes(remaining[0].id)) {
            table.finishOrder.push(remaining[0].id);
          }
          table.prevFinishOrder = [...table.finishOrder];
          table.winnerId = table.finishOrder[0] ?? table.players[0].id;
          const winSeat = table.players.find((p) => p.id === table.winnerId);
          if (winSeat) {
            winSeat.points++;
            table.banner = `Präsident: ${winSeat.name}!`;
          }
        } else {
          const allPassed = table.pile.length > 0 && table.players.every((p) =>
            !p.hand.length || p.id === table.lastPlayerId || table.passedIds.includes(p.id)
          );
          if (allPassed) {
            table.pile = [];
            table.comboCount = 0;
            table.passedIds = [];
            const leaderIdx = table.players.findIndex((p) => p.id === table.lastPlayerId && p.hand.length);
            table.turn = leaderIdx >= 0 ? leaderIdx : nextActiveSeat(table, table.turn, (p) => !!p.hand.length);
          } else if (!table.players[table.turn]?.hand.length || table.passedIds.includes(table.players[table.turn].id)) {
            table.turn = nextActiveSeat(table, table.turn, (p) => !!p.hand.length && !table.passedIds.includes(p.id));
          }
        }
      } else if (table.mode === "tschau" && table.players.length === 1) {
        table.winnerId = table.players[0].id;
        table.players[0].points++;
        table.banner = `Sepp! ${table.players[0].name} gewinnt!`;
      }
      if (!isRoundFinished(table) && !table.trickComplete) advanceBots(table);
    }
    emit(table, playerId);
    return { ok: true };
  }

  state(code: string, playerId: string) {
    return tableView(this.#get(code), playerId);
  }

  rename(code: string, playerId: string, name: string) {
    const table = this.#get(code);
    const seat = table.players[seatIndex(table, playerId)];
    seat.name = cleanName(name, seat.name);
    return emit(table, playerId);
  }

  shareLocation(code: string, playerId: string, lat: number, lon: number) {
    const table = this.#get(code);
    seatIndex(table, playerId);
    const coords = validCoords(lat, lon);
    if (!coords) throw new ApiError(400, "Invalid coordinates");
    table.location = { ...coords, updated: Date.now() };
    return emit(table, playerId);
  }

  addBot(code: string, playerId: string) {
    const table = this.#get(code);
    seatIndex(table, playerId);
    if (table.players.length >= MAX_PLAYERS) throw new ApiError(409, "Table is full");
    pushBot(table);
    return emit(table, playerId);
  }

  removeBots(code: string, playerId: string) {
    const table = this.#get(code);
    seatIndex(table, playerId);
    const current = table.players[table.turn];
    table.players = table.players.filter((p) => !p.isBot);
    table.turn = Math.max(0, table.players.indexOf(current));
    return emit(table, playerId);
  }

  /** Fill up seats with bots (4 in Jass/A-löchlen, 3 in Tschau Sepp/Hose abe, 2 in free mode) and deal immediately. */
  quickStart(code: string, playerId: string) {
    const table = this.#get(code);
    seatIndex(table, playerId);
    const target = table.mode === "jass" || table.mode === "aloechlen" ? 4 : table.mode === "free" ? 2 : 3;
    while (table.players.length < target) pushBot(table);
    return this.deal(code, playerId);
  }

  configure(
    code: string,
    playerId: string,
    opts: { deck?: DeckId; mode?: GameMode; trump?: Trump; dealCount?: number; name?: string },
  ) {
    const table = this.#get(code);
    seatIndex(table, playerId);
    if (opts.deck !== undefined) {
      if (!isDeckId(opts.deck)) throw new ApiError(400, "Unknown deck");
      table.deck = opts.deck;
      table.trump = "";
      table.wishSuit = "";
    }
    if (opts.mode) {
      table.mode = opts.mode;
      if (opts.dealCount === undefined) table.dealCount = opts.mode === "jass" ? 9 : 7;
    }
    if (opts.dealCount !== undefined) {
      const n = Math.round(Number(opts.dealCount));
      if (Number.isFinite(n) && n >= 1 && n <= 18) table.dealCount = n;
    }
    if (opts.name !== undefined) table.name = cleanName(opts.name, table.name);
    if (opts.trump !== undefined && (opts.trump === "" || opts.trump === "obe" || opts.trump === "unde" || DECKS[table.deck].suits.some((s) => s.id === opts.trump))) {
      table.trump = opts.trump;
    }
    return emit(table, playerId);
  }

  deal(code: string, playerId: string, opts: { dealCount?: number; trump?: Trump } = {}) {
    const table = this.#get(code);
    seatIndex(table, playerId);

    const cards = shuffle(buildDeck(table.deck));
    const count = table.players.length;
    table.drawPile = [];
    table.pile = [];
    table.lastTrick = null;
    table.trickComplete = false;
    table.direction = 1;
    table.pendingDraw = 0;
    table.wishSuit = "";
    table.winnerId = null;
    table.banner = "";
    table.comboCount = 0;
    table.lastPlayerId = null;
    table.passedIds = [];
    table.finishOrder = [];
    table.knockerId = null;
    table.round++;

    if (table.mode === "hoseabe") {
      if (table.round === 1 || table.players.filter((p) => p.lives >= 0).length <= 1) {
        for (const p of table.players) p.lives = 3;
      }
      for (const p of table.players) {
        p.hand = p.lives >= 0 ? sortHand(cards.splice(0, 3), table.deck) : [];
        p.tricks = 0;
      }
      for (let i = 0; i < 3 && cards.length; i++) {
        table.pile.push({ card: cards.pop()!, playerId: "", playerName: "Mitte", x: 0, y: 0, rot: 0 });
      }
      table.drawPile = cards;
      let start = (table.round - 1) % count;
      for (let i = 0; i < count; i++) {
        const idx = (start + i) % count;
        if (table.players[idx].lives >= 0) { start = idx; break; }
      }
      table.turn = start;
      let instantWinner: Seat | undefined;
      for (let i = 0; i < count; i++) {
        const p = table.players[(start + i) % count];
        if (p.lives >= 0 && hoseScore(p.hand) >= 31) { instantWinner = p; break; }
      }
      if (instantWinner) finishHoseRound(table, instantWinner.id);
      else advanceBots(table);
      return emit(table, playerId);
    }

    const requested = opts.dealCount ? Math.round(Number(opts.dealCount)) : table.dealCount;
    if (table.mode === "aloechlen") {
      for (const p of table.players) { p.hand = []; p.tricks = 0; }
      cards.forEach((card, i) => table.players[i % count].hand.push(card));
      for (const p of table.players) p.hand = sortHand(p.hand, table.deck);
      table.drawPile = [];
    } else {
      const reserve = table.mode === "tschau" ? Math.min(cards.length - count, Math.max(4, count)) : 0;
      const maxPerPlayer = Math.max(1, Math.floor((cards.length - reserve) / count));
      const perPlayer = table.mode === "jass"
        ? Math.min(9, maxPerPlayer)
        : Math.max(1, Math.min(requested || 7, maxPerPlayer));
      for (const p of table.players) {
        p.hand = sortHand(cards.splice(0, perPlayer), table.deck);
        p.tricks = 0;
      }
      table.drawPile = table.mode === "jass" ? [] : cards;
    }
    table.turn = (table.round - 1) % count;

    // A-löchlen: automatic card swap between Präsident (best) and A-loch (worst) from previous round
    if (table.mode === "aloechlen" && table.prevFinishOrder.length >= 2) {
      const pres = table.players.find((p) => p.id === table.prevFinishOrder[0]);
      const last = table.players.find((p) => p.id === table.prevFinishOrder.at(-1));
      if (pres && last && pres.id !== last.id) {
        swapRankCards(pres, last, count >= 4 ? 2 : 1, table.deck);
        if (count >= 4) {
          const vice = table.players.find((p) => p.id === table.prevFinishOrder[1]);
          const viceLast = table.players.find((p) => p.id === table.prevFinishOrder.at(-2));
          if (vice && viceLast && vice.id !== viceLast.id) swapRankCards(vice, viceLast, 1, table.deck);
        }
        table.banner = "Kartentausch: Präsident / A-loch";
      }
    }

    if (opts.trump !== undefined) table.trump = opts.trump;

    // Flip one starter card onto the discard pile for Tschau Sepp and free table mode.
    if ((table.mode === "tschau" || table.mode === "free") && table.drawPile.length) {
      const starter = table.drawPile.pop()!;
      table.pile.push({ card: starter, playerId: "", playerName: "Stapel", x: 0, y: 0, rot: -0.04 });
    }

    advanceBots(table);
    return emit(table, playerId);
  }

  play(code: string, playerId: string, cardId: string, opts: { wishSuit?: string } = {}) {
    const table = this.#get(code);
    const seatIdx = seatIndex(table, playerId);
    const seat = table.players[seatIdx];

    if ((table.mode === "tschau" || table.mode === "aloechlen" || table.mode === "hoseabe") && table.winnerId) {
      throw new ApiError(400, "Runde beendet — bitte neu geben");
    }
    if (table.mode === "hoseabe") {
      throw new ApiError(400, "Bei Hose abe eine Handkarte mit der Mitte tauschen");
    }

    const cardIdx = seat.hand.findIndex((c) => c.id === cardId);

    // If a previous Jass trick is still sitting complete on the table, only auto-collect if this player won it.
    if (table.mode === "jass" && table.trickComplete) {
      const { winnerIndex } = scoreTrick(table.pile, table.trump, table.players.every((p) => !p.hand.length));
      if (table.pile[winnerIndex]?.playerId !== seat.id) {
        throw new ApiError(400, "Stich zuerst aufnehmen");
      }
      if (cardIdx < 0) throw new ApiError(400, "Card not in hand");
      collectTrick(table);
    }

    if (cardIdx < 0) throw new ApiError(400, "Card not in hand");

    if (table.mode === "tschau") {
      if (table.players[table.turn]?.id !== seat.id) throw new ApiError(400, "Du bist nicht dran");
      const candidate = seat.hand[cardIdx];
      if (!canPlayTschau(candidate, table.pile.at(-1)?.card, table.wishSuit, table.pendingDraw)) {
        throw new ApiError(400, table.pendingDraw > 0 ? "Nur 7 oder Karten ziehen!" : "Passt nicht — andere Karte oder ziehen");
      }
      seat.hand.splice(cardIdx, 1);
      applyTschauPlay(table, seatIdx, seat, candidate, opts.wishSuit);
      if (!table.winnerId) advanceBots(table);
      return emit(table, playerId);
    }

    if (table.mode === "aloechlen") {
      if (table.players[table.turn]?.id !== seat.id) throw new ApiError(400, "Du bist nicht dran");
      const candidate = seat.hand[cardIdx];
      const topRank = table.pile.at(-1)?.card.rank ?? null;
      if (!canPlayAloechlen(seat.hand, candidate, topRank, table.comboCount)) {
        throw new ApiError(400, "Zu tief oder zu wenige gleiche Karten");
      }
      applyAloechlenPlay(table, seatIdx, seat, candidate);
      if (!table.winnerId) advanceBots(table);
      return emit(table, playerId);
    }

    if (table.mode === "jass") {
      if (table.players[table.turn]?.id !== seat.id) throw new ApiError(400, "Du bist nicht dran");
      if (!canPlayJass(seat.hand, seat.hand[cardIdx], table.pile, table.trump)) {
        throw new ApiError(400, "Farbe bekennen oder nicht untertrumpfen");
      }
    }

    const [card] = seat.hand.splice(cardIdx, 1);
    table.pile.push(thrown(card, seat, table.version + table.pile.length * 7 + seatIdx * 13));

    if (table.mode === "jass" && isTrickComplete(table)) {
      table.trickComplete = true;
    } else {
      table.turn = (seatIdx + 1) % table.players.length;
      advanceBots(table);
    }

    return emit(table, playerId);
  }

  pass(code: string, playerId: string) {
    const table = this.#get(code);
    const seatIdx = seatIndex(table, playerId);
    const seat = table.players[seatIdx];
    if (table.winnerId) throw new ApiError(400, "Runde beendet — bitte neu geben");
    if (table.players[table.turn]?.id !== seat.id) throw new ApiError(400, "Du bist nicht dran");

    if (table.mode === "aloechlen") {
      if (!table.pile.length) throw new ApiError(400, "Du musst anspielen");
      applyAloechlenPass(table, seatIdx, seat);
      if (!table.winnerId) advanceBots(table);
      return emit(table, playerId);
    }

    if (table.mode === "hoseabe") {
      if (seat.lives < 0) throw new ApiError(400, "Du bist ausgeschieden");
      if (!table.knockerId) {
        table.knockerId = seat.id;
        table.banner = `${seat.name} klopft — letzte Runde!`;
      }
      if (nextHoseTurn(table, seatIdx)) advanceBots(table);
      return emit(table, playerId);
    }

    throw new ApiError(400, "Passen ist in diesem Modus nicht aktiv");
  }

  swap(code: string, playerId: string, cardId: string, tableIndex: number) {
    const table = this.#get(code);
    if (table.mode !== "hoseabe") throw new ApiError(400, "Tauschen nur bei Hose abe");
    const seatIdx = seatIndex(table, playerId);
    const seat = table.players[seatIdx];
    if (table.winnerId) throw new ApiError(400, "Runde beendet — bitte neu geben");
    if (seat.lives < 0) throw new ApiError(400, "Du bist ausgeschieden");
    if (table.players[table.turn]?.id !== seat.id) throw new ApiError(400, "Du bist nicht dran");

    if (tableIndex === -1) {
      const oldHand = seat.hand;
      seat.hand = sortHand(table.pile.map((e) => e.card), table.deck);
      table.pile = oldHand.map((card) => laid(card, seat));
      table.banner = `${seat.name} tauscht alle 3`;
    } else {
      if (!table.pile[tableIndex]) throw new ApiError(400, "Invalid table card");
      const handIdx = seat.hand.findIndex((c) => c.id === cardId);
      if (handIdx < 0) throw new ApiError(400, "Card not in hand");
      const picked = table.pile[tableIndex].card;
      const given = seat.hand[handIdx];
      seat.hand[handIdx] = picked;
      seat.hand = sortHand(seat.hand, table.deck);
      table.pile[tableIndex] = laid(given, seat);
      table.banner = `${seat.name} tauscht`;
    }

    if (hoseScore(seat.hand) >= 31) {
      finishHoseRound(table, seat.id);
    } else if (nextHoseTurn(table, seatIdx)) advanceBots(table);
    return emit(table, playerId);
  }

  draw(code: string, playerId: string) {
    const table = this.#get(code);
    const seatIdx = seatIndex(table, playerId);
    const seat = table.players[seatIdx];

    if (table.mode === "tschau") {
      if (table.winnerId) throw new ApiError(400, "Runde beendet — bitte neu geben");
      if (table.players[table.turn]?.id !== seat.id) throw new ApiError(400, "Du bist nicht dran");
      applyTschauDraw(table, seatIdx, seat);
      if (!table.winnerId) advanceBots(table);
      return emit(table, playerId);
    }

    if (table.mode !== "free") throw new ApiError(400, "Ziehen ist in diesem Modus nicht aktiv");
    const card = drawOne(table);
    if (!card) throw new ApiError(400, "Draw pile is empty");
    seat.hand = sortHand([...seat.hand, card], table.deck);
    return emit(table, playerId);
  }

  takePile(code: string, playerId: string) {
    const table = this.#get(code);
    const seat = table.players[seatIndex(table, playerId)];
    if (!table.pile.length) return tableView(table, playerId);

    if (table.mode === "jass") {
      if (!table.trickComplete) return tableView(table, playerId);
      collectTrick(table);
      advanceBots(table);
    } else if (table.mode === "free") {
      seat.hand = sortHand([...seat.hand, ...table.pile.map((p) => p.card)], table.deck);
      table.pile = [];
    } else {
      throw new ApiError(400, "Stapel nehmen ist in diesem Modus nicht aktiv");
    }
    return emit(table, playerId);
  }

  clearPile(code: string, playerId: string) {
    const table = this.#get(code);
    seatIndex(table, playerId);
    if (table.mode !== "free") throw new ApiError(400, "Stapel leeren nur im freien Modus");
    table.pile = [];
    table.trickComplete = false;
    return emit(table, playerId);
  }
}

/** Tell all listeners; returns the player's own view. */
function emit(table: Table, playerId: string) {
  table.version++;
  table.updated = Date.now();
  for (const [id, listeners] of table.listeners) {
    const view = tableView(table, id);
    for (const fn of listeners) fn(view);
  }
  return tableView(table, playerId);
}

function swapRankCards(winner: Seat, loser: Seat, count: number, deckId: DeckId) {
  if (winner.hand.length < count || loser.hand.length < count) return;
  const byRankAsc = (a: Card, b: Card) => rankOrder(a.rank) - rankOrder(b.rank);
  const giveToLoser = winner.hand.toSorted(byRankAsc).slice(0, count);
  const giveToWinner = loser.hand.toSorted(byRankAsc).slice(-count);
  winner.hand = sortHand([...winner.hand.filter((c) => !giveToLoser.includes(c)), ...giveToWinner], deckId);
  loser.hand = sortHand([...loser.hand.filter((c) => !giveToWinner.includes(c)), ...giveToLoser], deckId);
}

function stepTurn(table: Table, seatIdx: number, steps = 1) {
  const n = table.players.length;
  if (!n) return 0;
  return ((seatIdx + steps * table.direction) % n + n) % n;
}

function drawOne(table: Table): Card | null {
  if (!table.drawPile.length) {
    if (table.pile.length < 2) return null;
    const top = table.pile.pop()!;
    table.drawPile = shuffle(table.pile.map((e) => e.card));
    table.pile = [top];
  }
  return table.drawPile.pop() ?? null;
}

function applyTschauDraw(table: Table, seatIdx: number, seat: Seat) {
  const count = Math.max(1, table.pendingDraw);
  const drawn: Card[] = [];
  for (let i = 0; i < count; i++) {
    const c = drawOne(table);
    if (!c) break;
    drawn.push(c);
  }
  table.pendingDraw = 0;
  if (drawn.length) {
    seat.hand = sortHand([...seat.hand, ...drawn], table.deck);
    table.banner = drawn.length > 1 ? `${seat.name} zieht ${drawn.length}` : seat.isBot ? `${seat.name} zieht` : "";
    table.turn = stepTurn(table, seatIdx, 1);
    return;
  }
  // Draw pile & discard pile exhausted: check for deadlock where no player can play any card.
  const top = table.pile.at(-1)?.card;
  const anyPlayable = table.players.some((p) => p.hand.some((c) => canPlayTschau(c, top, table.wishSuit, 0)));
  if (!anyPlayable) {
    const winner = table.players.toSorted((a, b) => a.hand.length - b.hand.length)[0];
    if (winner) {
      table.winnerId = winner.id;
      winner.points++;
      table.banner = `Stapel leer — ${winner.name} gewinnt!`;
    }
    return;
  }
  table.banner = `${seat.name} passt (Stapel leer)`;
  table.turn = stepTurn(table, seatIdx, 1);
}

function applyTschauPlay(table: Table, seatIdx: number, seat: Seat, card: Card, wishSuit?: string) {
  table.pile.push(thrown(card, seat, table.version + table.pile.length * 7 + seatIdx * 13));

  table.wishSuit = "";
  let step = 1;
  if (card.rank === "7") {
    table.pendingDraw += 2;
    table.banner = `+${table.pendingDraw}!`;
  } else if (card.rank === "8") {
    table.banner = "Aussetzen!";
    step = 2;
  } else if (card.rank === "10") {
    table.direction = table.direction === 1 ? -1 : 1;
    table.banner = "Richtungswechsel!";
    step = table.players.length === 2 ? 0 : 1;
  } else if (card.rank === "A") {
    table.banner = "Ass — nochmal!";
    step = 0;
  } else if (card.rank === "J") {
    const suits = DECKS[table.deck].suits;
    const suit = suits.find((s) => s.id === wishSuit) ?? suits.find((s) => s.id === card.suit);
    table.wishSuit = suit?.id ?? card.suit;
    table.banner = `Wunsch: ${suit?.name ?? table.wishSuit}`;
  } else {
    table.banner = "";
  }

  if (seat.hand.length === 1) table.banner = `Tschau! (${seat.name})`;
  if (!seat.hand.length) {
    table.winnerId = seat.id;
    seat.points++;
    table.banner = `Sepp! ${seat.name} gewinnt!`;
  } else {
    table.turn = stepTurn(table, seatIdx, step);
  }
}

function nextActiveSeat(table: Table, fromIdx: number, pred: (s: Seat) => boolean): number {
  const n = table.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (fromIdx + i) % n;
    if (pred(table.players[idx])) return idx;
  }
  return fromIdx;
}

function applyAloechlenPlay(table: Table, seatIdx: number, seat: Seat, candidate: Card) {
  const matching = seat.hand.filter((c) => c.rank === candidate.rank);
  const count = table.comboCount > 0 ? table.comboCount : matching.length;
  const played = matching.slice(0, count);
  const playedIds = new Set(played.map((c) => c.id));
  seat.hand = seat.hand.filter((c) => !playedIds.has(c.id));

  table.pile = played.map((card, i) => {
    const seed = table.version + i * 9 + seatIdx * 13;
    return {
      card,
      playerId: seat.id,
      playerName: seat.name,
      x: (i - (played.length - 1) / 2) * 0.28 + (jitter(seed) - 0.5) * 0.08,
      y: (jitter(seed + 1) - 0.5) * 0.08,
      rot: (jitter(seed + 2) - 0.5) * 0.16,
    };
  });
  table.comboCount = played.length;
  table.lastPlayerId = seat.id;
  table.passedIds = [];
  table.banner = played.length > 1 ? `${played.length}× ${candidate.rank}` : "";

  if (!seat.hand.length && !table.finishOrder.includes(seat.id)) {
    table.finishOrder.push(seat.id);
  }
  const remaining = table.players.filter((p) => p.hand.length);
  if (remaining.length <= 1) {
    if (remaining.length === 1 && !table.finishOrder.includes(remaining[0].id)) {
      table.finishOrder.push(remaining[0].id);
    }
    table.prevFinishOrder = [...table.finishOrder];
    table.winnerId = table.finishOrder[0] ?? seat.id;
    const winSeat = table.players.find((p) => p.id === table.winnerId);
    if (winSeat) {
      winSeat.points++;
      table.banner = `Präsident: ${winSeat.name}!`;
    }
    return;
  }
  table.turn = nextActiveSeat(table, seatIdx, (p) => !!p.hand.length);
}

function applyAloechlenPass(table: Table, seatIdx: number, seat: Seat) {
  if (!table.passedIds.includes(seat.id)) table.passedIds.push(seat.id);
  const allPassed = table.players.every((p) => !p.hand.length || p.id === table.lastPlayerId || table.passedIds.includes(p.id));
  if (allPassed) {
    table.pile = [];
    table.comboCount = 0;
    table.passedIds = [];
    table.banner = "Stapel abgeräumt";
    const leaderIdx = table.players.findIndex((p) => p.id === table.lastPlayerId && p.hand.length);
    table.turn = leaderIdx >= 0 ? leaderIdx : nextActiveSeat(table, seatIdx, (p) => !!p.hand.length);
  } else {
    // Prefer next active non-passed player
    table.turn = nextActiveSeat(table, seatIdx, (p) => !!p.hand.length && !table.passedIds.includes(p.id));
  }
}

function finishHoseRound(table: Table, instantWinnerId?: string) {
  const active = table.players.filter((p) => p.lives >= 0);
  if (!active.length) return;
  if (instantWinnerId) {
    for (const p of active) if (p.id !== instantWinnerId) p.lives--;
    const winner = active.find((p) => p.id === instantWinnerId);
    table.winnerId = instantWinnerId;
    if (winner) {
      winner.points++;
      table.banner = `${hoseScore(winner.hand)}! ${winner.name} gewinnt!`;
    }
    return;
  }
  const scored = active.map((p) => ({ p, score: hoseScore(p.hand) }));
  const minScore = Math.min(...scored.map((s) => s.score));
  const maxScore = Math.max(...scored.map((s) => s.score));
  const losers: string[] = [];
  for (const item of scored) {
    if (item.score === minScore) {
      item.p.lives--;
      losers.push(item.p.name);
    }
  }
  const survivors = table.players.filter((p) => p.lives >= 0);
  const winner = (survivors.length === 1 ? survivors[0] : scored.find((s) => s.score === maxScore)?.p) ?? active[0];
  table.winnerId = winner.id;
  winner.points++;
  table.banner = survivors.length <= 1
    ? `${winner.name} gewinnt das Spiel!`
    : `${losers.join(", ")} verliert Leben (${minScore} P.)`;
}

/** On to the next one still in; where that is the one who knocked, the round ends and it is false. */
function nextHoseTurn(table: Table, seatIdx: number): boolean {
  const nextIdx = nextActiveSeat(table, seatIdx, (p) => p.lives >= 0);
  if (table.knockerId && table.players[nextIdx]?.id === table.knockerId) {
    finishHoseRound(table);
    return false;
  }
  table.turn = nextIdx;
  return true;
}

function collectTrick(table: Table) {
  if (!table.pile.length) return;
  const isLast = table.players.every((p) => !p.hand.length);
  const { winnerIndex, points } = scoreTrick(table.pile, table.trump, isLast);
  const winnerEntry = table.pile[winnerIndex];
  const winner = table.players.find((p) => p.id === winnerEntry.playerId);
  if (winner) {
    winner.tricks++;
    winner.points += points;
    table.turn = table.players.indexOf(winner);
    table.lastTrick = {
      winnerId: winner.id,
      winnerName: winner.name,
      points,
      cards: table.pile.map((p) => p.card),
    };
  } else if (table.players.length) {
    table.turn = Math.min(table.turn, table.players.length - 1);
  }
  table.pile = [];
  table.trickComplete = false;
}

function advanceBots(table: Table) {
  if (table.mode === "aloechlen") {
    let guard = 0;
    while (guard++ < 200 && !table.winnerId) {
      const seatIdx = table.turn;
      const current = table.players[seatIdx];
      if (!current?.isBot || !current.hand.length) break;
      const topRank = table.pile.at(-1)?.card.rank ?? null;
      const playable = current.hand.filter((c) => canPlayAloechlen(current.hand, c, topRank, table.comboCount));
      if (playable.length) {
        // Bots play lowest valid card
        const chosen = playable.toSorted((a, b) => rankOrder(a.rank) - rankOrder(b.rank))[0];
        applyAloechlenPlay(table, seatIdx, current, chosen);
      } else if (table.pile.length) {
        applyAloechlenPass(table, seatIdx, current);
      } else {
        break;
      }
    }
    return;
  }

  if (table.mode === "hoseabe") {
    let guard = 0;
    while (guard++ < 100 && !table.winnerId) {
      const seatIdx = table.turn;
      const current = table.players[seatIdx];
      if (!current?.isBot || current.lives < 0) break;
      const baseScore = hoseScore(current.hand);
      if (baseScore >= 31) {
        finishHoseRound(table, current.id);
        break;
      }
      let bestMove: { handIdx: number; tableIdx: number; score: number } | null = null;
      for (let hi = 0; hi < current.hand.length; hi++) {
        const testHand = [...current.hand];
        for (let ti = 0; ti < table.pile.length; ti++) {
          testHand[hi] = table.pile[ti].card;
          const sc = hoseScore(testHand);
          if (sc > (bestMove?.score ?? baseScore)) bestMove = { handIdx: hi, tableIdx: ti, score: sc };
        }
      }
      const allScore = hoseScore(table.pile.map((e) => e.card));
      if (allScore > (bestMove?.score ?? baseScore)) {
        const oldHand = current.hand;
        current.hand = sortHand(table.pile.map((e) => e.card), table.deck);
        table.pile = oldHand.map((card) => laid(card, current));
        table.banner = `${current.name} tauscht alle 3`;
        if (allScore >= 31) {
          finishHoseRound(table, current.id);
          break;
        }
      } else if (bestMove) {
        const given = current.hand[bestMove.handIdx];
        current.hand[bestMove.handIdx] = table.pile[bestMove.tableIdx].card;
        current.hand = sortHand(current.hand, table.deck);
        table.pile[bestMove.tableIdx] = laid(given, current);
        table.banner = `${current.name} tauscht`;
        if (bestMove.score >= 31) {
          finishHoseRound(table, current.id);
          break;
        }
      } else if (!table.knockerId && (baseScore >= 24 || guard > 20)) {
        table.knockerId = current.id;
        table.banner = `${current.name} klopft — letzte Runde!`;
      } else if (table.knockerId) {
        table.banner = `${current.name} passt`;
      } else if (table.pile.length && current.hand.length) {
        // Swap weakest card with first center card to keep game moving
        const given = current.hand[0];
        current.hand[0] = table.pile[0].card;
        current.hand = sortHand(current.hand, table.deck);
        table.pile[0] = laid(given, current);
        table.banner = `${current.name} tauscht`;
      }
      if (!nextHoseTurn(table, seatIdx)) break;
    }
    return;
  }

  if (table.mode === "tschau") {
    let guard = 0;
    while (guard++ < 100 && !table.winnerId) {
      const seatIdx = table.turn;
      const current = table.players[seatIdx];
      if (!current?.isBot || !current.hand.length) break;
      const top = table.pile.at(-1)?.card;
      const playable = current.hand.filter((c) => canPlayTschau(c, top, table.wishSuit, table.pendingDraw));
      if (playable.length) {
        const chosen = playable.find((c) => c.rank !== "J") ?? playable[0];
        const idx = current.hand.indexOf(chosen);
        current.hand.splice(idx, 1);
        // Pick most common suit remaining in hand when bot plays a Under/Bube
        let wish = chosen.suit;
        if (chosen.rank === "J" && current.hand.length) {
          const counts = new Map<string, number>();
          for (const c of current.hand) counts.set(c.suit, (counts.get(c.suit) ?? 0) + 1);
          wish = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? chosen.suit;
        }
        applyTschauPlay(table, seatIdx, current, chosen, wish);
      } else {
        applyTschauDraw(table, seatIdx, current);
      }
    }
    return;
  }

  // Let consecutive bots play automatically so solo or 2-3 player Jass rounds flow smoothly.
  let guard = 0;
  while (guard++ < MAX_PLAYERS && !table.trickComplete) {
    const current = table.players[table.turn];
    if (!current?.isBot || !current.hand.length) break;
    const legal = table.mode === "jass"
      ? current.hand.filter((c) => canPlayJass(current.hand, c, table.pile, table.trump))
      : current.hand;
    const leadSuit = table.pile[0]?.card.suit;
    const chosen = (leadSuit && legal.find((c) => c.suit === leadSuit)) || legal[0];
    if (!chosen) break;
    const idx = current.hand.indexOf(chosen);
    current.hand.splice(idx, 1);
    table.pile.push(thrown(chosen, current, table.version + table.pile.length * 11 + guard * 5));
    if (table.mode === "jass" && isTrickComplete(table)) {
      table.trickComplete = true;
      break;
    }
    table.turn = (table.turn + 1) % table.players.length;
  }
}
