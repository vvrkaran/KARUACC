// TAMIL NAMES, AUTOMATIC (owner: "Karunakaran / கருணாகரன் - tamil should be automatic"; chose "built-in automatic"):
// an English-spelt name -> Tamil letters, in the browser (no names sent anywhere): the offline AI model (AI4Bharat IndicXlit,
// web/xlit-worker.js) when the device has it, else by RULES. English spelling
// cannot say which Tamil letter is meant (n = ன / ண / ந, a = அ / ஆ ...), so the result is a SUGGESTION the person may
// correct; corrections are learnt word by word per workspace (table tamil_words, migration 098) and used first next time.
//   toTamil(name)            the Tamil spelling (learnt words first, then the rules)
//   learnFrom(en, ta)        the word pairs where the person's Tamil differs from the rules (to save with learn_tamil)
//   setLearnt(rows)          [{en, ta}] from tamil_words
import { NAMES } from "./tamilnames.js";   // the common name words (owner: "a repository of common names - words")
let learnt = new Map();
// AI SPELLINGS (owner chose "Offline AI model"): web/xlit-worker.js gives each English word its Tamil spellings, best first;
// kept here per word, so toTamil stays instant. Order: learnt words, then common business words, then the model, then the rules.
const ai = new Map();
let worker = null, wid = 0, dead = false, onStatus = null;
const waiting = new Map();
export const setAiStatus = fn => { onStatus = fn; };
function ask(words) {
  if (dead) return Promise.resolve();
  if (!worker) {
    try { worker = new Worker(new URL("./xlit-worker.js", import.meta.url)); } catch (e) { dead = true; return Promise.resolve(); }
    worker.onmessage = ({ data }) => {
      if (data.type === "status") { onStatus && onStatus(data.text); return; }
      const done = waiting.get(data.id); waiting.delete(data.id);
      if (data.out) for (const [w, c] of Object.entries(data.out)) if (c && c.length) ai.set(w, c);
      if (data.error) { dead = true; onStatus && onStatus(""); }
      done && done();
    };
    worker.onerror = () => { dead = true; for (const d of waiting.values()) d(); waiting.clear(); onStatus && onStatus(""); };
  }
  const id = ++wid;
  return new Promise(res => { waiting.set(id, res); worker.postMessage({ id, words }); });
}
const wordsOf = name => [...new Set((String(name || "").match(/[A-Za-z]+/g) || []).map(w => w.toLowerCase())
  .filter(w => w.length > 1 && !learnt.has(w) && !WORDS[w] && !ai.has(w)))];
// fetch the model's spellings for the words of these names (nothing to wait for when all are known); false = no model here
export async function aiReady(names) {
  const need = [...new Set([].concat(names).flatMap(wordsOf))];
  for (let i = 0; i < need.length; i += 40) await ask(need.slice(i, i + 40));
  return !dead;
}
export const aiOn = () => !dead;
// other whole-name spellings from the model's 2nd / 3rd choices (for the choice chips under the Tamil box)
export function tamilChoices(name) {
  const out = [toTamil(name)];
  for (let k = 1; k < 4; k++) {
    let any = false;
    const t = String(name || "").split(/(\s+|[.,&()\/-])/).map(p => {
      if (!/^[A-Za-z]+$/.test(p)) return p;
      const lw = p.toLowerCase(), c = !learnt.has(lw) && !WORDS[lw] && ai.get(lw);
      if (c && c[k]) { any = true; return c[k]; }
      return word(p);
    }).join("").replace(/\s+/g, " ").trim();
    if (any && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 3);
}
export const setLearnt = rows => { learnt = new Map((rows || []).map(r => [String(r.en).toLowerCase(), r.ta])); };
export const learntSize = () => learnt.size;

// common English words in business names: their usual Tamil spelling
const WORDS = {
  traders: "டிரேடர்ஸ்", trader: "டிரேடர்", enterprises: "என்டர்பிரைசஸ்", enterprise: "என்டர்பிரைஸ்", properties: "பிராப்பர்டீஸ்",
  plastics: "பிளாஸ்டிக்ஸ்", textiles: "டெக்ஸ்டைல்ஸ்", stores: "ஸ்டோர்ஸ்", store: "ஸ்டோர்", agency: "ஏஜென்சி", agencies: "ஏஜென்சீஸ்",
  industries: "இண்டஸ்ட்ரீஸ்", company: "கம்பெனி", co: "கோ", and: "அண்ட்", sons: "சன்ஸ்", motors: "மோட்டார்ஸ்", auto: "ஆட்டோ",
  electricals: "எலக்ட்ரிகல்ஸ்", hardwares: "ஹார்டுவேர்ஸ்", hardware: "ஹார்டுவேர்", farms: "ஃபார்ம்ஸ்", foods: "ஃபுட்ஸ்", hotel: "ஹோட்டல்",
  medicals: "மெடிக்கல்ஸ்", construction: "கன்ஸ்ட்ரக்ஷன்", constructions: "கன்ஸ்ட்ரக்ஷன்ஸ்", finance: "ஃபைனான்ஸ்", trust: "டிரஸ்ட்",
  pvt: "பிரைவேட்", ltd: "லிமிடெட்", private: "பிரைவேட்", limited: "லிமிடெட்", line: "லைன்", main: "மெயின்", road: "ரோடு", street: "தெரு",
  nagar: "நகர்", sri: "ஸ்ரீ", shri: "ஸ்ரீ", sree: "ஸ்ரீ" };
// a single letter (an initial): as it is said
const INITIAL = { a: "ஏ", b: "பி", c: "சி", d: "டி", e: "ஈ", f: "எஃப்", g: "ஜி", h: "ஹெச்", i: "ஐ", j: "ஜே", k: "கே", l: "எல்", m: "எம்",
  n: "என்", o: "ஓ", p: "பி", q: "க்யூ", r: "ஆர்", s: "எஸ்", t: "டி", u: "யூ", v: "வி", w: "டபிள்யூ", x: "எக்ஸ்", y: "ஒய்", z: "இசட்" };

// vowels: [standalone, sign after a consonant]; longest first
const VOW = [["aa", "ஆ", "ா"], ["ai", "ஐ", "ை"], ["ay", "ஐ", "ை"], ["au", "ஔ", "ௌ"], ["ee", "ஈ", "ீ"], ["ii", "ஈ", "ீ"], ["ea", "ஈ", "ீ"],
  ["oo", "ஊ", "ூ"], ["uu", "ஊ", "ூ"], ["ae", "ஏ", "ே"], ["oa", "ஓ", "ோ"], ["a", "அ", ""], ["i", "இ", "ி"], ["u", "உ", "ு"],
  ["e", "எ", "ெ"], ["o", "ஒ", "ொ"], ["y", "இ", "ி"]];
// consonants (with the pulli added when no vowel follows); longest first; n, t, d, s are decided by position below
const CON = [["ksh", "க்ஷ"], ["zh", "ழ"], ["sh", "ஷ"], ["ch", "ச"], ["th", "த"], ["dh", "த"], ["ph", "ப"], ["bh", "ப"], ["gh", "க"], ["kh", "க"],
  ["jh", "ஜ"], ["k", "க"], ["g", "க"], ["c", "க"], ["q", "க"], ["j", "ஜ"], ["p", "ப"], ["b", "ப"], ["m", "ம"], ["y", "ய"], ["r", "ர"], ["l", "ல"],
  ["v", "வ"], ["w", "வ"], ["h", "ஹ"], ["f", "ஃப"], ["z", "ஜ"], ["x", "க்ஸ"], ["s", "ச"], ["t", "ட"], ["d", "ட"], ["n", "ன"]];
const PULLI = "்";

// e / o followed by ONE consonant and then a vowel or the end of the word is long (ே / ோ); before two consonants short (Selvam)
const DIG = ["sh", "th", "ch", "zh", "dh", "ph", "bh", "kh", "gh", "jh"];
function longEO(lw, i) {
  if (i >= lw.length || /[aeiouy]/.test(lw[i])) return false;
  const n = DIG.includes(lw.slice(i, i + 2)) ? 2 : 1;
  return i + n === lw.length || /[aeiou]/.test(lw[i + n]);
}

// TYPED IN THE TAMIL BOX (owner, 31/12/2026: "If I type "tek" it is showing டேக். I need டெக். What to type ?"): as the
// common Tamil phone keyboards, the case says the length: e = ெ / எ (short), E = ே / ஏ (long), o = ொ / ஒ, O = ோ / ஓ;
// no guessing (the automatic Tamil name from the English name keeps the name rules: Ramesh ரமேஷ்)
function word(w, typed) {
  const lw = w.toLowerCase();
  if (learnt.has(lw) && !typed) return learnt.get(lw);
  if (NAMES[lw] && !typed) return NAMES[lw];
  if (WORDS[lw] && !typed) return WORDS[lw];
  if (/^[a-z]$/.test(lw)) return INITIAL[lw];
  if (ai.has(lw) && !typed) return ai.get(lw)[0];
  if (!/^[a-z]+$/.test(lw)) return w;                       // figures, signs, Tamil already: as they are
  let out = "", i = 0;
  const at = (s, k) => lw.startsWith(s, k);
  while (i < lw.length) {
    // "ng" before a vowel = ங்க (Ranga ரங்கா), else ங் ; "nj" = ஞ்ச ; "nth" / "nd" / "nt" (n before t / d) = ந் / ண்
    let cons = null, len = 0;
    if (at("ng", i)) { cons = "ங"; len = 2; if (/[aeiouy]/.test(lw[i + 2] || "")) { out += "ங" + PULLI; cons = "க"; } }
    else if (at("nj", i)) { out += "ஞ" + PULLI; cons = "ச"; len = 2; }
    else if (lw[i] === "n" && at("th", i + 1)) { cons = "ந"; len = 1; }
    else if (lw[i] === "n" && lw[i + 1] === "d") { cons = "ந"; len = 1; }        // nd = ந்த (Anand, Sundari)
    else if (lw[i] === "n" && lw[i + 1] === "t") { cons = "ண"; len = 1; }
    else if (lw[i] === "n" && i === 0) { cons = "ந"; len = 1; }
    else if (at("rr", i)) { out += "ற" + PULLI; cons = "ற"; len = 2; }
    else if (lw[i] === "d" && lw[i + 1] !== "h" && (i === 0 || lw[i - 1] === "n")) { cons = "த"; len = 1; }
    else if (lw[i] === "t" && lw[i + 1] === "r") { cons = "த"; len = 1; }        // tr = த்ர (Chitra சித்ரா)
    else if (lw[i] === "t" && lw[i + 1] !== "h" && i === 0) { cons = "ட"; len = 1; }
    else if (lw[i] === "h" && i > 0 && /[aeiou]/.test(lw[i - 1]) && /[aeiou]/.test(lw[i + 1] || "")) { cons = "க"; len = 1; }   // Mohan மோகன், Rahul
    else if (at("ay", i) && i + 2 === lw.length && i > 0) { out += "ய" + PULLI; i += 2; continue; }   // Vijay விஜய்
    else if (at("sri", i) || at("shri", i)) { out += "ஸ்ரீ"; i += at("sri", i) ? 3 : 4; continue; }
    else { const c = CON.find(([e]) => at(e, i)); if (c) { cons = c[1]; len = c[0].length; } }
    if (cons) {
      i += len;
      // a doubled consonant: the first one with a pulli (Kannan கண்ணன், Selvam has none)
      if (at("ay", i) && i + 2 === lw.length) { out += cons + "ய" + PULLI; i += 2; continue; }   // Vijay விஜய்
      // "ay" / "y" before a vowel: the y is the next consonant (Jaya ஜயா, Priya)
      const v = VOW.find(([e]) => at(e, i) && !((e === "y" || e === "ay") && /[aeiou]/.test(lw[i + e.length] || "")));
      if (v) {
        let sign = v[2]; const vAt = i; i += v[0].length;
        if (typed && (v[0] === "e" || v[0] === "o")) { out += cons + (w[vAt] === "E" ? "ே" : w[vAt] === "O" ? "ோ" : sign); continue; }
        if (v[0] === "a" && i === lw.length && lw.length > 2) sign = "ா";   // a name ending in a: long (Geetha கீதா, Radha ராதா)
        if (v[0] === "o" && i === lw.length) sign = "ோ";                      // a name ending in o: long (Ilango)
        if ((v[0] === "e" || v[0] === "o") && longEO(lw, i)) sign = v[0] === "e" ? "ே" : "ோ";   // Devi தேவி, Ramesh ரமேஷ், Gopal கோபால்
        out += cons + sign;
      } else out += cons + PULLI;
      continue;
    }
    const v = VOW.find(([e]) => at(e, i));
    if (v) { out += typed && w[i] === "E" && v[0] === "e" ? "ஏ" : typed && w[i] === "O" && v[0] === "o" ? "ஓ" : v[1]; i += v[0].length; continue; }
    out += lw[i]; i++;
  }
  return out;
}

// GUESS WHILE TYPING (owner, 31/12/2026: "Develop 1+3"): typed in a Tamil box, small letters follow the name rules and the
// word list (vetrivel வெற்றிவேல்); a word with a capital E / O among small letters is EXACT (E / O long, e / o short:
// tEk டேக்); tamilAlt gives the other spelling for a one-tap change after Space
const exactTyped = p => /[EO]/.test(p) && /[a-z]/.test(p);
export function toTamil(name, typed) {
  return String(name || "").split(/(\s+|[.,&()\/-])/).map(p => (/^[A-Za-z]+$/.test(p) ? word(p, !!typed && exactTyped(p)) : p)).join("").replace(/\s+/g, " ").trim();
}
export function tamilAlt(en) {
  const w = String(en || ""); if (!/^[A-Za-z]+$/.test(w) || w.length < 2) return null;
  const a = toTamil(w, true), b = exactTyped(w) ? word(w.toLowerCase(), false) : word(w.toLowerCase(), true);
  return b && b !== a ? b : null;
}

// the words the person spelt differently from the rules: [{en, ta}] (same number of words only)
export function learnFrom(en, ta) {
  const a = String(en || "").split(/[\s.,&()\/-]+/).filter(Boolean), b = String(ta || "").split(/[\s.,&()\/-]+/).filter(Boolean);
  if (!a.length || a.length !== b.length) return [];
  const out = [];
  a.forEach((w, k) => { if (/^[A-Za-z]{2,}$/.test(w) && b[k] !== word(w) && /[\u0B80-\u0BFF]/.test(b[k])) out.push({ en: w.toLowerCase(), ta: b[k] }); });
  return out;
}
