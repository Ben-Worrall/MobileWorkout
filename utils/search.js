// Forgiving exercise search: ignores case, punctuation and word order, matches parts of words ("bicep" finds every
// biceps exercise, "inc db" finds "Incline DB Curl"), understands common gym shorthand and plurals, and ranks the
// best name matches first.

const ALIASES = {
  db: 'dumbbell', dumbell: 'dumbbell', dumbells: 'dumbbell', bb: 'barbell', kb: 'kettlebell', bw: 'bodyweight',
  ez: 'ez', ohp: 'overhead press', rdl: 'romanian deadlift', sldl: 'stiff leg deadlift',
  bicep: 'biceps', bi: 'biceps', bis: 'biceps', tricep: 'triceps', tri: 'triceps', tris: 'triceps',
  quad: 'legs', quads: 'legs', quadriceps: 'legs', hamstring: 'legs', hamstrings: 'legs', hammies: 'legs', ham: 'legs',
  glute: 'glutes', butt: 'glutes', calf: 'calves', delt: 'shoulders', delts: 'shoulders', shoulder: 'shoulders',
  pec: 'chest', pecs: 'chest', lat: 'back', lats: 'back', ab: 'core', abs: 'core', trap: 'traps', forearm: 'forearms',
  cardio: 'cardio',
};

export function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

// Crude stemmer, applied to both sides so "curls" ~ "curl", "presses" ~ "press", "raises" ~ "raise".
function stem(w) {
  if (w.length > 4 && w.endsWith('es') && /(ss|sh|ch|x)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function words(s) {
  return normalize(s).split(' ').filter(Boolean);
}

// Each query token becomes a list of alternatives; a token matches if ANY alternative matches. An alternative is a
// list of words that must ALL match (so "ohp" needs both "overhead" and "press").
function queryTokens(q) {
  return words(q).map(t => {
    const alts = [[t]];
    if (stem(t) !== t) alts.push([stem(t)]);
    if (ALIASES[t]) alts.push(words(ALIASES[t]));
    return alts;
  });
}

function prepare(ex) {
  if (ex.__search) return ex.__search;
  const nameWords = words(ex.name);
  const otherWords = [...words(ex.muscle), ...words(ex.equipment), ...words(ex.category)];
  const prep = {
    name: normalize(ex.name),
    nameCompact: normalize(ex.name).replace(/ /g, ''),
    nameWords,
    nameStems: nameWords.map(stem),
    otherWords,
    otherStems: otherWords.map(stem),
  };
  try { Object.defineProperty(ex, '__search', { value: prep, enumerable: false }); } catch {}
  return prep;
}

// Score of one alternative against a word list: 3 exact word, 2 word starts with it, 1 inside a word, 0 none.
function wordScore(alt, list, stems) {
  let best = 0;
  const altStem = stem(alt);
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (w === alt || stems[i] === altStem) return 3;
    if (w.startsWith(alt) || stems[i].startsWith(altStem)) best = Math.max(best, 2);
    else if (alt.length >= 3 && w.includes(alt)) best = Math.max(best, 1);
  }
  return best;
}

// Returns a score > 0 when the exercise matches the query, 0 when it does not.
export function scoreExercise(ex, query) {
  const tokens = queryTokens(query);
  if (!tokens.length) return 1;
  const p = prepare(ex);
  const qNorm = normalize(query);
  let total = 0;
  for (const alts of tokens) {
    let best = 0;
    for (const phrase of alts) {
      let sum = 0;
      for (const a of phrase) {
        const sc = Math.max(wordScore(a, p.nameWords, p.nameStems) * 2, wordScore(a, p.otherWords, p.otherStems));
        if (!sc) { sum = 0; break; }
        sum += sc;
      }
      best = Math.max(best, phrase.length > 1 ? Math.round(sum / phrase.length) : sum);
      if (best === 6) break;
    }
    if (!best) {
      // "benchpress" / "legpress": typed without spaces.
      if (qNorm.replace(/ /g, '').length >= 4 && p.nameCompact.includes(qNorm.replace(/ /g, ''))) return 20;
      return 0;
    }
    total += best;
  }
  if (p.name === qNorm) total += 50;
  else if (p.name.startsWith(qNorm)) total += 20;
  else if (p.name.includes(qNorm)) total += 10;
  return total;
}

// Filters and ranks. With an empty query the list is returned unchanged.
export function searchExercises(list, query) {
  if (!normalize(query)) return list;
  const scored = [];
  for (const ex of list) {
    const sc = scoreExercise(ex, query);
    if (sc > 0) scored.push([sc, ex]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
  return scored.map(x => x[1]);
}
