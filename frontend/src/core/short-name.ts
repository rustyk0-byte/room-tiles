// MIRRORED: custom_components/room_tiles/shortnames.py (suggest, fits,
// width_px, capitalise, rules_for, abbreviations) and fontwidths.py - a
// change here must be made there too, and the other way round. Both are
// checked against the same cases: tests/vectors/boards.json (written by
// tests/test_board_vectors.py, read by core/boards.test.ts).
// Who uses each side: Home Assistant - the integration (Python); the app's
// Google Home - this file (host/google-doc.ts). (Apple Home: this file too,
// once it comes.)
//
// Short names: what tiles and map markers show (at most 15 characters, and
// no wider than a 5x2 panel tile). suggest() makes a first one from a full
// name; anything it had to shorten is flagged for the user to review. The
// language rules are the integration's own files (shortening/<lang>.json).

import de from "../../../custom_components/room_tiles/shortening/de.json";
import en from "../../../custom_components/room_tiles/shortening/en.json";
import es from "../../../custom_components/room_tiles/shortening/es.json";
import fr from "../../../custom_components/room_tiles/shortening/fr.json";
import it from "../../../custom_components/room_tiles/shortening/it.json";
import nl from "../../../custom_components/room_tiles/shortening/nl.json";
import pt from "../../../custom_components/room_tiles/shortening/pt.json";

export const MAX_SHORT_NAME = 15; // (const.py)
// A 5x2 panel tile: 198 px wide, 12 px padding each side, name in Roboto 22 px.
export const TILE_NAME_PX = 174;
export const TILE_NAME_FONT_PX = 22;

// Roboto Regular advance widths (1/1000 em) - fontwidths.py ROBOTO_400 (the
// vectors test checks the two tables are the same)
export const ROBOTO_400: Record<string, number> = {" ": 248, "!": 258, '"': 320, "#": 616, $: 562, "%": 732, "&": 622, "'": 175, "(": 342, ")": 348, "*": 431, "+": 567, ",": 197, "-": 276, ".": 264, "/": 413, "0": 562, "1": 562, "2": 562, "3": 562, "4": 562, "5": 562, "6": 562, "7": 562, "8": 562, "9": 562, ":": 242, ";": 211, "<": 508, "=": 549, ">": 523, "?": 473, "@": 898, A: 652, B: 623, C: 651, D: 656, E: 568, F: 553, G: 681, H: 713, I: 272, J: 552, K: 627, L: 539, M: 873, N: 713, O: 688, P: 631, Q: 688, R: 616, S: 594, T: 597, U: 648, V: 637, W: 887, X: 627, Y: 601, Z: 599, "[": 265, "\\": 411, "]": 265, "^": 418, _: 451, "`": 309, a: 544, b: 562, c: 523, d: 564, e: 530, f: 348, g: 562, h: 551, i: 243, j: 239, k: 507, l: 243, m: 877, n: 552, o: 570, p: 562, q: 568, r: 339, s: 516, t: 327, u: 551, v: 484, w: 751, x: 496, y: 473, z: 496, "{": 338, "|": 244, "}": 338, "~": 680, "’": 200, "‘": 200, é: 530, è: 530, à: 544, ü: 551, ö: 570, ä: 544, ñ: 552, "°": 374, "…": 669};
export const DEFAULT_WIDTH = 508;

/** One language's rules for suggesting (shortnames.py Rules). */
export interface Rules {
  abbreviations: [string, string][];
  dropVowels: boolean;
  vowels: string;
  case: string;
  lower: Set<string>;
}

interface RulesFile {
  abbreviations?: unknown[][];
  drop_vowels?: boolean;
  vowels?: string;
  case?: string;
  lower?: unknown[];
}

function rulesOf(doc: RulesFile): Rules {
  return {
    abbreviations: (doc.abbreviations ?? []).map(([a, b]) => [String(a), String(b)]),
    dropVowels: Boolean(doc.drop_vowels ?? false),
    vowels: String(doc.vowels || "aeiou"),
    case: String(doc.case || "words"),
    lower: new Set((doc.lower ?? []).map(String)),
  };
}

const GENERIC: Rules = rulesOf({});
export const RULES: Record<string, Rules> = Object.fromEntries(
  Object.entries({ de, en, es, fr, it, nl, pt } as Record<string, RulesFile>).map(([k, v]) => [k, rulesOf(v)]),
);
const ENGLISH = RULES.en;

export function rulesFor(lang: string): Rules {
  return RULES[(lang || "en").split("-")[0].toLowerCase()] ?? GENERIC;
}

const chars = (s: string): string[] => [...s]; // by code point, like Python's str
const HAS_UPPER = /\p{Lu}/u;

/** The suggestion's capitals (Rules.case / Rules.lower). */
export function capitalise(text: string, kase = "words", lower: Set<string> = new Set()): string {
  const words = text.split(" ");
  // a word with a capital already (TV, iPad, McDonald) stays as typed
  const up = (w: string): string => (!w || HAS_UPPER.test(w) ? w : chars(w)[0].toUpperCase() + chars(w).slice(1).join(""));
  if (kase === "first") return words.length ? [up(words[0]), ...words.slice(1)].join(" ") : text;
  return words.map((w, i) => (i && lower.has(w) ? w : up(w))).join(" ");
}

/** A letter's width in the panel font; an accented letter as its base letter. */
function charWidth(c: string): number {
  if (c in ROBOTO_400) return ROBOTO_400[c];
  return ROBOTO_400[c.normalize("NFD")[0]] ?? DEFAULT_WIDTH;
}

export function widthPx(text: string, fontPx = TILE_NAME_FONT_PX): number {
  let sum = 0;
  for (const c of text) sum += charWidth(c);
  return (sum * fontPx) / 1000;
}

/** Short enough to be a short name: the character limit, and wide letters
 *  (capitals, W, M) don't push it past a 5x2 tile. */
export function fits(text: string): boolean {
  return chars(text).length <= MAX_SHORT_NAME && widthPx(text) <= TILE_NAME_PX;
}

/** 'Garage' -> 'Grg'; short words (4 letters or fewer) and results under 3 letters stay. */
function noVowels(word: string, vowels: string): string {
  const cs = chars(word);
  if (cs.length <= 4) return word;
  const out = cs[0] + cs.slice(1).filter((c) => !vowels.includes(c.toLowerCase())).join("");
  return chars(out).length >= 3 ? out : word;
}

/** The language's own abbreviations, then English's (its own entry wins). */
export function abbreviations(rules: Rules): [string, string][] {
  if (rules === ENGLISH) return rules.abbreviations;
  const own = new Set(rules.abbreviations.map(([long]) => long.toLowerCase()));
  return [...rules.abbreviations, ...ENGLISH.abbreviations.filter(([long]) => !own.has(long.toLowerCase()))];
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Python's \b (Unicode words): a "word" letter is a letter, digit or _
const W = "[\\p{L}\\p{N}_]";

const isWord = (c: string): boolean => new RegExp(W, "u").test(c);
/** Python's `\b{long}\b` (re.IGNORECASE): a boundary is where a word
 *  letter meets a non-word one - so it depends on long's own first and last letters. */
function wordRe(long: string): RegExp {
  const cs = chars(long);
  const before = isWord(cs[0]) ? `(?<!${W})` : `(?<=${W})`;
  const after = isWord(cs[cs.length - 1]) ? `(?!${W})` : `(?=${W})`;
  return new RegExp(before + escape(long) + after, "giu");
}

/** [short name, needs review]: shortnames.py suggest - see there for the steps. */
export function suggest(name: string, lang = "en"): [string, boolean] {
  const rules = rulesFor(lang);
  // capitals first (a case change alone needs no review), then shortening
  const spaced = name.split(/\s+/).filter(Boolean).join(" ");
  const full = capitalise(spaced, rules.case, rules.lower);
  if (fits(full)) return [full, false];
  let s = full;
  for (const [long, short] of abbreviations(rules)) {
    if (fits(s)) break;
    s = s.replace(wordRe(long), () => short);
  }
  const dropWords = (text: string): string[] => {
    const words = text.split(" ");
    while (words.length > 1 && !fits(words.join(" "))) words.pop();
    return words;
  };
  // without vowel dropping: whole words go from the end
  const plain = dropWords(s);
  let best = plain;
  if (rules.dropVowels && !fits(s)) {
    const words = s.split(" ");
    const longest = words.map((_, k) => k).sort((a, b) => chars(words[b]).length - chars(words[a]).length);
    for (const i of longest) {
      if (fits(words.join(" "))) break;
      words[i] = noVowels(words[i], rules.vowels);
    }
    const vowelled = dropWords(words.join(" "));
    // vowels dropped only pay off when they keep more words
    if (vowelled.length > plain.length) best = vowelled;
  }
  let out = best.join(" ");
  while (out && !fits(out)) out = chars(out).slice(0, -1).join(""); // one very long word
  return [out.trimEnd() || chars(full).slice(0, MAX_SHORT_NAME).join(""), true];
}
