/** Shared card game rule helpers used by both server (decks.ts/hub.ts) and browser (pub/table.js). */

export const RANK_ORDER = {
  "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9, "10": 10, J: 11, Q: 12, K: 13, A: 14,
};

const BASE_POINTS = { A: 11, K: 4, Q: 3, J: 2, "10": 10 };

export function rankOrder(rank) {
  return RANK_ORDER[rank] ?? 0;
}

/** Jass card point value under the active trump mode. */
export function cardPoints(card, trump) {
  if (trump === "obe") return card.rank === "8" ? 8 : BASE_POINTS[card.rank] ?? 0;
  if (trump === "unde") return card.rank === "6" ? 11 : card.rank === "A" ? 0 : card.rank === "8" ? 8 : BASE_POINTS[card.rank] ?? 0;
  if (trump && card.suit === trump) {
    if (card.rank === "J") return 20; // Puur / Buur
    if (card.rank === "9") return 14; // Nell
  }
  return BASE_POINTS[card.rank] ?? 0;
}

function trumpStrength(card) {
  if (card.rank === "J") return 200; // Puur
  if (card.rank === "9") return 199; // Nell
  return 100 + rankOrder(card.rank);
}

/** Rank strength within a trick for Jass comparison (higher wins). */
export function trickStrength(card, leadSuit, trump) {
  const base = rankOrder(card.rank);
  if (trump === "unde") return card.suit === leadSuit ? 100 - base : 0;
  if (trump === "obe" || !trump) return card.suit === leadSuit ? base : 0;
  if (card.suit === trump) return trumpStrength(card);
  return card.suit === leadSuit ? base : 0;
}

/** Returns the winning entry index and total points for a Jass trick. */
export function scoreTrick(entries, trump, lastTrick = false) {
  if (!entries.length) return { winnerIndex: -1, points: 0 };
  const leadSuit = entries[0].card.suit;
  let winnerIndex = 0;
  let best = -1;
  let points = lastTrick ? 5 : 0;
  for (let i = 0; i < entries.length; i++) {
    points += cardPoints(entries[i].card, trump);
    const strength = trickStrength(entries[i].card, leadSuit, trump);
    if (strength > best) {
      best = strength;
      winnerIndex = i;
    }
  }
  return { winnerIndex, points };
}

/** Whether `card` from `hand` is legal to play in Swiss Jass given the current trick `pile` and `trump`. */
export function canPlayJass(hand, card, pile, trump) {
  if (!hand.some((c) => c.id === card.id)) return false;
  if (!pile.length) return true;
  const leadSuit = pile[0].card.suit;
  const isSuitTrump = !!trump && trump !== "obe" && trump !== "unde";
  const hasLead = hand.some((c) => c.suit === leadSuit);

  if (!isSuitTrump) return !hasLead || card.suit === leadSuit;

  // Trump led: must follow trump unless the only trump in hand is the Puur (J).
  if (leadSuit === trump) {
    if (card.suit === trump) return true;
    const trumps = hand.filter((c) => c.suit === trump);
    return trumps.length === 0 || (trumps.length === 1 && trumps[0].rank === "J");
  }

  // Non-trump led: playing trump is allowed unless it undertrumps while non-trump cards remain.
  if (card.suit === trump) {
    let highestTrump = -1;
    for (const entry of pile) {
      if (entry.card.suit === trump) {
        const s = trumpStrength(entry.card);
        if (s > highestTrump) highestTrump = s;
      }
    }
    if (highestTrump < 0 || trumpStrength(card) > highestTrump) return true;
    return hand.every((c) => c.suit === trump);
  }

  return !hasLead || card.suit === leadSuit;
}

/** Whether a card is legal to play in Tschau Sepp on top of `top` (respecting active wish suit and +2 chains). */
export function canPlayTschau(card, top, activeSuit, pendingDraw) {
  if (pendingDraw > 0) return card.rank === "7";
  if (!top) return true;
  if (card.rank === "J") return true;
  return card.suit === (activeSuit || top.suit) || card.rank === top.rank;
}

/** Hose abe (Schwimmen / 31) hand score: 33 for 3 Aces, 30.5 for 3 of a kind, else best suit sum. */
export function hoseScore(hand) {
  if (!hand.length) return 0;
  if (hand.length === 3 && hand[0].rank === hand[1].rank && hand[1].rank === hand[2].rank) {
    return hand[0].rank === "A" ? 33 : 30.5;
  }
  const bySuit = new Map();
  for (const c of hand) {
    const val = c.rank === "A" ? 11 : (c.rank === "K" || c.rank === "Q" || c.rank === "J" || c.rank === "10") ? 10 : Number(c.rank) || 0;
    bySuit.set(c.suit, (bySuit.get(c.suit) ?? 0) + val);
  }
  return Math.max(0, ...bySuit.values());
}

/** Whether `card` (and matching duplicates in `hand`) can lead or beat `(topRank, comboCount)` in A-löchlen. */
export function canPlayAloechlen(hand, card, topRank, comboCount) {
  const sameCount = hand.filter((c) => c.rank === card.rank).length;
  if (!sameCount) return false;
  if (!topRank || comboCount <= 0) return true;
  return rankOrder(card.rank) > rankOrder(topRank) && sameCount >= comboCount;
}
