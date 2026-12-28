/** Card deck definitions and Swiss Jass trick/scoring rules. */

import {
  canPlayAloechlen as canPlayAloechlenRule,
  canPlayJass as canPlayJassRule,
  canPlayTschau as canPlayTschauRule,
  cardPoints as cardPointsRule,
  hoseScore as hoseScoreRule,
  rankOrder as rankOrderRule,
  scoreTrick as scoreTrickRule,
} from "./pub/rules.js";

export type DeckId = "swiss36" | "french36" | "french52" | "german32";
export type GameMode = "jass" | "tschau" | "aloechlen" | "hoseabe" | "free";
export type Trump = "" | "obe" | "unde" | string;

export type Suit = { id: string; name: string; symbol: string; color: string };
export type Rank = { id: string; label: string; short: string; order: number };
export type Card = { id: string; suit: string; rank: string };

const SWISS_SUITS: readonly Suit[] = [
  { id: "schellen", name: "Schellen", symbol: "S", color: "#d4940a" },
  { id: "schilten", name: "Schilten", symbol: "W", color: "#1d4ed8" },
  { id: "rosen", name: "Rosen", symbol: "R", color: "#c81e1e" },
  { id: "eicheln", name: "Eicheln", symbol: "E", color: "#15803d" },
];

const FRENCH_SUITS: readonly Suit[] = [
  { id: "hearts", name: "Herz", symbol: "♥", color: "#c81e1e" },
  { id: "diamonds", name: "Karo", symbol: "♦", color: "#c81e1e" },
  { id: "spades", name: "Pik", symbol: "♠", color: "#18181b" },
  { id: "clubs", name: "Kreuz", symbol: "♣", color: "#18181b" },
];

const GERMAN_SUITS: readonly Suit[] = [
  { id: "eichel", name: "Eichel", symbol: "♣", color: "#6b4226" },
  { id: "laub", name: "Laub", symbol: "♠", color: "#15803d" },
  { id: "herz", name: "Herz", symbol: "♥", color: "#c81e1e" },
  { id: "schellen", name: "Schellen", symbol: "♦", color: "#d4940a" },
];

const JASS_RANKS: readonly Rank[] = [
  { id: "6", label: "6", short: "6", order: 6 },
  { id: "7", label: "7", short: "7", order: 7 },
  { id: "8", label: "8", short: "8", order: 8 },
  { id: "9", label: "9", short: "9", order: 9 },
  { id: "10", label: "Banner", short: "10", order: 10 },
  { id: "J", label: "Under", short: "U", order: 11 },
  { id: "Q", label: "Ober", short: "O", order: 12 },
  { id: "K", label: "König", short: "K", order: 13 },
  { id: "A", label: "Ass", short: "A", order: 14 },
];

const FRENCH36_RANKS: readonly Rank[] = [
  { id: "6", label: "6", short: "6", order: 6 },
  { id: "7", label: "7", short: "7", order: 7 },
  { id: "8", label: "8", short: "8", order: 8 },
  { id: "9", label: "9", short: "9", order: 9 },
  { id: "10", label: "10", short: "10", order: 10 },
  { id: "J", label: "Bube", short: "J", order: 11 },
  { id: "Q", label: "Dame", short: "Q", order: 12 },
  { id: "K", label: "König", short: "K", order: 13 },
  { id: "A", label: "Ass", short: "A", order: 14 },
];

const FRENCH52_RANKS: readonly Rank[] = [
  { id: "2", label: "2", short: "2", order: 2 },
  { id: "3", label: "3", short: "3", order: 3 },
  { id: "4", label: "4", short: "4", order: 4 },
  { id: "5", label: "5", short: "5", order: 5 },
  ...FRENCH36_RANKS,
];

const GERMAN32_RANKS: readonly Rank[] = JASS_RANKS.slice(1); // 7 to Ass

export const DECKS: Record<DeckId, { id: DeckId; name: string; suits: readonly Suit[]; ranks: readonly Rank[] }> = {
  swiss36: { id: "swiss36", name: "Schweizer Jasskarten (36)", suits: SWISS_SUITS, ranks: JASS_RANKS },
  french36: { id: "french36", name: "Französische Jasskarten (36)", suits: FRENCH_SUITS, ranks: FRENCH36_RANKS },
  french52: { id: "french52", name: "Französisches Blatt (52)", suits: FRENCH_SUITS, ranks: FRENCH52_RANKS },
  german32: { id: "german32", name: "Deutsches Blatt / Skat (32)", suits: GERMAN_SUITS, ranks: GERMAN32_RANKS },
};

export const DECK_IDS = Object.keys(DECKS) as DeckId[];

export function isDeckId(v: unknown): v is DeckId {
  return typeof v === "string" && Object.hasOwn(DECKS, v);
}

export function buildDeck(deckId: DeckId): Card[] {
  const deck = DECKS[deckId];
  const cards: Card[] = [];
  for (const suit of deck.suits) {
    for (const rank of deck.ranks) {
      cards.push({ id: `${suit.id}:${rank.id}`, suit: suit.id, rank: rank.id });
    }
  }
  return cards;
}

/** Cryptographically unbiased Fisher-Yates shuffle. */
export function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  const rand = new Uint32Array(out.length);
  crypto.getRandomValues(rand);
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand[i] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Jass card point value under the active trump mode. */
export function cardPoints(card: Card, trump: Trump): number {
  return cardPointsRule(card, trump);
}

/** Returns the winning entry index and total points for a Jass trick. */
export function scoreTrick(entries: readonly { card: Card; playerId: string }[], trump: Trump, lastTrick = false): { winnerIndex: number; points: number } {
  return scoreTrickRule(entries, trump, lastTrick);
}

/** Whether `card` from `hand` is legal to play in Swiss Jass given the current trick `pile` and `trump`. */
export function canPlayJass(hand: readonly Card[], card: Card, pile: readonly { card: Card }[], trump: Trump): boolean {
  return canPlayJassRule(hand, card, pile, trump);
}

/** Sort cards nicely by suit and rank for a player's hand. */
export function sortHand(hand: readonly Card[], deckId: DeckId): Card[] {
  const suits = DECKS[deckId].suits;
  const suitIdx = new Map(suits.map((s, i) => [s.id, i]));
  return hand.toSorted((a, b) =>
    ((suitIdx.get(a.suit) ?? 0) - (suitIdx.get(b.suit) ?? 0)) || (rankOrder(a.rank) - rankOrder(b.rank)));
}

/** Whether a card is legal to play in Tschau Sepp on top of `top` (respecting active wish suit and +2 chains). */
export function canPlayTschau(card: Card, top: Card | undefined, activeSuit: string, pendingDraw: number): boolean {
  return canPlayTschauRule(card, top, activeSuit, pendingDraw);
}

export function rankOrder(rank: string): number {
  return rankOrderRule(rank);
}

/** Hose abe (Schwimmen / 31) hand score: 33 for 3 Aces, 30.5 for 3 of a kind, else best suit sum. */
export function hoseScore(hand: readonly Card[]): number {
  return hoseScoreRule(hand);
}

/** Whether `card` (and matching duplicates in `hand`) can lead or beat `(topRank, comboCount)` in A-löchlen. */
export function canPlayAloechlen(hand: readonly Card[], card: Card, topRank: string | null, comboCount: number): boolean {
  return canPlayAloechlenRule(hand, card, topRank, comboCount);
}
