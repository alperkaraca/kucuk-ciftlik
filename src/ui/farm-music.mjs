// Küçük Çiftlik — Original Pastoral Musical Compositions & 4-Season Arrangements (KF-UX.2)
// Pure musical data & lookup helpers. Zero DOM, AudioContext, Date.now(), or Math.random().
//
// Original Main Theme ("Küçük Çiftlik Ana Teması"):
// Built around a serene 5-note rising-and-settling pastoral motif (0, +4, +7, +2, +4 semitones
// in major; transposed and reharmonized into 4 distinct 128-step developments of 56–77 seconds each).

export const MAIN_MOTIF_INTERVALS = Object.freeze([0, 4, 7, 2, 4, 0]);

export function midiToFreq(midi) {
  if (typeof midi !== "number" || !Number.isFinite(midi)) return 0;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Compact note helper: n(midi, durSteps, velocity)
function n(m, d = 2, v = 0.65) {
  return Object.freeze({ m, d, v });
}

// Build a 128-step track from sparse [stepIndex, midi, durSteps, velocity] tuples.
function buildTrack(length, events) {
  const arr = new Array(length).fill(null);
  for (let i = 0; i < events.length; i++) {
    const [step, m, d, v] = events[i];
    if (step >= 0 && step < length) {
      arr[step] = n(m, d, v);
    }
  }
  return Object.freeze(arr);
}

// Build a 128-step chord/pad track from sparse [stepIndex, [midis...], durSteps, velocity] tuples.
function buildChordTrack(length, events) {
  const arr = new Array(length).fill(null);
  for (let i = 0; i < events.length; i++) {
    const [step, midis, d, v] = events[i];
    if (step >= 0 && step < length) {
      arr[step] = Object.freeze({ midis: Object.freeze([...midis]), d, v });
    }
  }
  return Object.freeze(arr);
}

// ============================================================================
// 1. SPRING ("Bahar Uyanışı") — F Major, 128 steps @ 460 ms (~58.9 s)
// Hopeful felt piano melody, delicate acoustic plucked strings, warm bass & gentle pad.
// ============================================================================
const SPRING_STEPS = 128;
const SPRING = Object.freeze({
  key: "spring",
  title: "Bahar Uyanışı",
  stepMs: 460,
  length: SPRING_STEPS,
  filterHz: 2150,
  leadVoice: "piano",
  harmonyVoice: "strings",
  bassVoice: "bass",
  padVoice: "pad",
  melody: buildTrack(SPRING_STEPS, [
    // Section A (0-31): Main theme statement in F Major (F4=65, A4=69, C5=72, G4=67)
    [0, 65, 2, 0.70], [2, 69, 2, 0.74], [4, 72, 3, 0.78], [7, 67, 1, 0.62],
    [8, 69, 3, 0.72], [12, 65, 3, 0.64],
    [16, 67, 2, 0.68], [18, 69, 2, 0.72], [20, 74, 3, 0.76], [23, 72, 1, 0.66],
    [24, 69, 4, 0.70], [28, 67, 3, 0.60],
    // Section A' (32-63): Lifted answer with warm upper sparkle
    [32, 65, 2, 0.72], [34, 69, 2, 0.76], [36, 72, 2, 0.80], [38, 74, 2, 0.76],
    [40, 77, 4, 0.82], [44, 76, 2, 0.72], [46, 72, 2, 0.68],
    [48, 74, 3, 0.74], [51, 72, 1, 0.64], [52, 69, 2, 0.70], [54, 67, 2, 0.66],
    [56, 65, 5, 0.72],
    // Section B (64-95): Sunlit meadow bridge (Dm7 -> Bbmaj7 -> Csus4 -> F)
    [64, 74, 2, 0.70], [66, 72, 2, 0.68], [68, 69, 3, 0.72], [71, 67, 1, 0.60],
    [72, 70, 3, 0.74], [76, 69, 2, 0.66], [78, 65, 2, 0.62],
    [80, 67, 2, 0.68], [82, 70, 2, 0.72], [84, 72, 3, 0.76], [87, 74, 1, 0.70],
    [88, 72, 4, 0.74], [92, 69, 3, 0.62],
    // Section C (96-127): Quiet pastoral return & breathing coda
    [96, 65, 2, 0.66], [98, 69, 2, 0.70], [100, 72, 3, 0.74], [103, 67, 1, 0.58],
    [104, 69, 4, 0.68], [110, 67, 2, 0.56],
    [112, 65, 4, 0.66], [118, 72, 3, 0.54], [122, 69, 4, 0.50]
  ]),
  harmony: buildTrack(SPRING_STEPS, [
    [1, 60, 2, 0.34], [5, 65, 2, 0.36], [9, 64, 2, 0.34], [13, 60, 2, 0.32],
    [17, 62, 2, 0.34], [21, 65, 2, 0.36], [25, 64, 2, 0.34], [29, 60, 2, 0.30],
    [33, 60, 2, 0.36], [37, 65, 2, 0.38], [41, 69, 2, 0.38], [45, 67, 2, 0.36],
    [49, 65, 2, 0.36], [53, 62, 2, 0.34], [57, 60, 3, 0.34],
    [65, 65, 2, 0.36], [69, 62, 2, 0.34], [73, 62, 2, 0.36], [77, 65, 2, 0.34],
    [81, 64, 2, 0.36], [85, 67, 2, 0.38], [89, 64, 3, 0.34],
    [97, 60, 2, 0.32], [101, 65, 2, 0.34], [105, 64, 3, 0.30], [113, 60, 4, 0.30]
  ]),
  bass: buildTrack(SPRING_STEPS, [
    [0, 53, 4, 0.54], [4, 48, 4, 0.48], [8, 52, 4, 0.52], [12, 48, 4, 0.46],
    [16, 50, 4, 0.52], [20, 46, 4, 0.50], [24, 48, 4, 0.52], [28, 48, 4, 0.44],
    [32, 53, 4, 0.54], [36, 48, 4, 0.48], [40, 50, 4, 0.52], [44, 52, 4, 0.48],
    [48, 46, 4, 0.52], [52, 48, 4, 0.50], [56, 53, 6, 0.52],
    [64, 50, 4, 0.52], [68, 45, 4, 0.46], [72, 46, 4, 0.52], [76, 53, 4, 0.48],
    [80, 43, 4, 0.50], [84, 48, 4, 0.52], [88, 48, 6, 0.46],
    [96, 53, 4, 0.50], [100, 48, 4, 0.44], [104, 52, 4, 0.46], [112, 53, 8, 0.48]
  ]),
  pad: buildChordTrack(SPRING_STEPS, [
    [0, [53, 60, 64], 8, 0.22],
    [16, [50, 57, 62], 8, 0.22],
    [32, [53, 60, 65], 8, 0.24],
    [48, [46, 53, 58], 8, 0.22],
    [64, [50, 57, 60], 8, 0.24],
    [80, [48, 55, 60], 8, 0.22],
    [96, [53, 60, 64], 12, 0.20],
    [112, [53, 60, 65], 12, 0.18]
  ])
});

// ============================================================================
// 2. SUMMER ("Sıcak Yaz İkindisi") — G Major, 128 steps @ 440 ms (~56.3 s)
// Warm acoustic guitar melody & fingerpicking, sunlit wood accents, relaxed groove.
// ============================================================================
const SUMMER_STEPS = 128;
const SUMMER = Object.freeze({
  key: "summer",
  title: "Sıcak Yaz İkindisi",
  stepMs: 440,
  length: SUMMER_STEPS,
  filterHz: 2350,
  leadVoice: "guitar",
  harmonyVoice: "wood",
  bassVoice: "bass",
  padVoice: "pad",
  melody: buildTrack(SUMMER_STEPS, [
    // Section A (0-31): Relaxed main theme in G Major (G4=67, B4=71, D5=74, A4=69)
    [0, 67, 2, 0.72], [2, 71, 2, 0.76], [4, 74, 3, 0.80], [7, 69, 1, 0.64],
    [8, 71, 3, 0.74], [11, 67, 2, 0.66], [14, 69, 2, 0.62],
    [16, 71, 2, 0.74], [18, 74, 2, 0.78], [20, 76, 3, 0.80], [23, 74, 1, 0.68],
    [24, 71, 4, 0.72], [28, 69, 3, 0.62],
    // Section A' (32-63): Sunlit syncopated guitar phrase
    [32, 67, 2, 0.74], [34, 71, 2, 0.78], [36, 74, 2, 0.80], [38, 76, 2, 0.78],
    [40, 79, 4, 0.82], [44, 76, 2, 0.72], [46, 74, 2, 0.70],
    [48, 72, 2, 0.74], [50, 74, 2, 0.76], [52, 71, 2, 0.72], [54, 69, 2, 0.68],
    [56, 67, 5, 0.74],
    // Section B (64-95): Breezy porch bridge (Em7 -> Cmaj7 -> Am7 -> D7sus4)
    [64, 76, 2, 0.72], [66, 74, 2, 0.70], [68, 71, 3, 0.74], [71, 69, 1, 0.62],
    [72, 72, 3, 0.76], [75, 71, 2, 0.68], [78, 67, 2, 0.64],
    [80, 69, 2, 0.70], [82, 72, 2, 0.74], [84, 74, 3, 0.78], [87, 76, 1, 0.72],
    [88, 74, 4, 0.74], [92, 71, 3, 0.64],
    // Section C (96-127): Warm afternoon settle
    [96, 67, 2, 0.68], [98, 71, 2, 0.72], [100, 74, 3, 0.74], [103, 69, 1, 0.60],
    [104, 71, 4, 0.70], [110, 69, 2, 0.58],
    [112, 67, 5, 0.68], [119, 74, 3, 0.56], [123, 71, 4, 0.50]
  ]),
  harmony: buildTrack(SUMMER_STEPS, [
    [1, 62, 1, 0.36], [3, 67, 1, 0.34], [6, 64, 2, 0.36], [10, 62, 2, 0.34], [13, 67, 2, 0.32],
    [17, 64, 1, 0.36], [19, 67, 1, 0.36], [22, 66, 2, 0.34], [26, 62, 2, 0.34],
    [33, 62, 1, 0.38], [35, 67, 1, 0.36], [39, 71, 2, 0.38], [43, 67, 2, 0.36],
    [49, 64, 2, 0.36], [53, 62, 2, 0.34], [58, 67, 3, 0.34],
    [65, 67, 2, 0.36], [69, 64, 2, 0.34], [73, 64, 2, 0.36], [77, 67, 2, 0.34],
    [81, 64, 2, 0.36], [85, 69, 2, 0.38], [90, 66, 3, 0.34],
    [97, 62, 2, 0.34], [101, 67, 2, 0.34], [106, 64, 3, 0.30], [114, 62, 4, 0.28]
  ]),
  bass: buildTrack(SUMMER_STEPS, [
    [0, 55, 3, 0.54], [4, 50, 3, 0.48], [8, 54, 3, 0.50], [12, 50, 3, 0.46],
    [16, 52, 3, 0.52], [20, 48, 3, 0.50], [24, 50, 4, 0.52], [28, 50, 3, 0.44],
    [32, 55, 3, 0.54], [36, 50, 3, 0.48], [40, 52, 3, 0.52], [44, 54, 3, 0.48],
    [48, 48, 4, 0.52], [52, 50, 4, 0.50], [56, 55, 6, 0.52],
    [64, 52, 4, 0.52], [68, 47, 4, 0.46], [72, 48, 4, 0.52], [76, 55, 4, 0.48],
    [80, 45, 4, 0.50], [84, 50, 4, 0.52], [88, 50, 6, 0.46],
    [96, 55, 4, 0.50], [100, 50, 4, 0.44], [104, 52, 4, 0.46], [112, 55, 8, 0.48]
  ]),
  pad: buildChordTrack(SUMMER_STEPS, [
    [0, [55, 62, 66], 8, 0.20],
    [16, [52, 59, 64], 8, 0.20],
    [32, [55, 62, 67], 8, 0.22],
    [48, [48, 55, 60], 8, 0.20],
    [64, [52, 59, 62], 8, 0.22],
    [80, [50, 57, 62], 8, 0.20],
    [96, [55, 62, 66], 12, 0.18],
    [112, [55, 62, 67], 12, 0.16]
  ])
});

// ============================================================================
// 3. AUTUMN ("Altın Yapraklar") — D Minor / F Major, 128 steps @ 520 ms (~66.6 s)
// Mellow wooden flute melody, soft acoustic guitar, warm cello bass, nostalgic mood.
// ============================================================================
const AUTUMN_STEPS = 128;
const AUTUMN = Object.freeze({
  key: "autumn",
  title: "Altın Yapraklar",
  stepMs: 520,
  length: AUTUMN_STEPS,
  filterHz: 1850,
  leadVoice: "flute",
  harmonyVoice: "guitar",
  bassVoice: "cello",
  padVoice: "pad",
  melody: buildTrack(AUTUMN_STEPS, [
    // Section A (0-31): Nostalgic minor reflection of the main motif (D4=62, F4=65, A4=69, E4=64)
    [0, 62, 3, 0.66], [3, 65, 2, 0.70], [5, 69, 3, 0.74], [8, 64, 2, 0.60],
    [10, 65, 4, 0.68], [15, 62, 1, 0.56],
    [16, 64, 2, 0.64], [18, 65, 2, 0.68], [20, 70, 4, 0.72], [24, 69, 3, 0.66],
    [28, 67, 3, 0.58],
    // Section A' (32-63): Warm relative-major sunlight break (Fmaj7 -> Bbmaj7 -> C)
    [32, 65, 2, 0.68], [34, 69, 2, 0.72], [36, 72, 3, 0.76], [39, 70, 1, 0.64],
    [40, 69, 4, 0.72], [44, 67, 2, 0.64], [46, 65, 2, 0.60],
    [48, 67, 3, 0.68], [51, 69, 1, 0.64], [52, 65, 2, 0.66], [54, 64, 2, 0.60],
    [56, 62, 6, 0.66],
    // Section B (64-95): Harvest twilight bridge (Gm7 -> Dm7 -> Bbmaj7 -> A7sus4)
    [64, 70, 3, 0.68], [67, 69, 2, 0.64], [69, 67, 3, 0.66],
    [72, 69, 4, 0.70], [77, 65, 3, 0.62],
    [80, 67, 2, 0.66], [82, 69, 2, 0.70], [84, 70, 3, 0.72], [87, 69, 1, 0.64],
    [88, 67, 4, 0.66], [92, 64, 3, 0.58],
    // Section C (96-127): Falling leaves quiet outro
    [96, 62, 3, 0.62], [99, 65, 2, 0.64], [101, 69, 3, 0.68], [104, 64, 2, 0.56],
    [106, 65, 4, 0.62], [112, 62, 6, 0.60], [120, 69, 4, 0.46]
  ]),
  harmony: buildTrack(AUTUMN_STEPS, [
    [2, 57, 2, 0.34], [6, 62, 2, 0.34], [10, 60, 2, 0.32], [14, 57, 2, 0.30],
    [18, 58, 2, 0.34], [22, 62, 2, 0.34], [26, 60, 2, 0.32],
    [34, 60, 2, 0.36], [38, 65, 2, 0.36], [42, 62, 2, 0.34], [46, 60, 2, 0.32],
    [50, 58, 2, 0.34], [54, 57, 2, 0.32], [58, 57, 4, 0.30],
    [66, 62, 2, 0.34], [70, 58, 2, 0.32], [74, 60, 2, 0.34], [78, 57, 2, 0.32],
    [82, 58, 2, 0.34], [86, 62, 2, 0.34], [90, 61, 3, 0.32],
    [98, 57, 3, 0.30], [104, 60, 3, 0.28], [114, 57, 4, 0.26]
  ]),
  bass: buildTrack(AUTUMN_STEPS, [
    [0, 50, 6, 0.54], [8, 48, 6, 0.48], [16, 46, 6, 0.52], [24, 45, 6, 0.48],
    [32, 53, 6, 0.52], [40, 46, 6, 0.50], [48, 48, 6, 0.50], [56, 50, 6, 0.52],
    [64, 43, 6, 0.52], [72, 50, 6, 0.50], [80, 46, 6, 0.50], [88, 45, 6, 0.48],
    [96, 50, 8, 0.48], [106, 48, 6, 0.44], [112, 50, 10, 0.46]
  ]),
  pad: buildChordTrack(AUTUMN_STEPS, [
    [0, [50, 57, 60], 10, 0.22],
    [16, [46, 53, 57], 10, 0.22],
    [32, [53, 60, 64], 10, 0.22],
    [48, [48, 55, 58], 10, 0.20],
    [64, [43, 50, 55], 10, 0.22],
    [80, [46, 53, 57], 10, 0.20],
    [96, [50, 57, 60], 14, 0.20],
    [112, [50, 57, 62], 14, 0.18]
  ])
});

// ============================================================================
// 4. WINTER ("Kar Altında Dinginlik") — C Major / A Minor 9, 128 steps @ 600 ms (~76.8 s)
// Sparse celesta & felt piano notes, spacious silences, serene glass-warm harmonics.
// ============================================================================
const WINTER_STEPS = 128;
const WINTER = Object.freeze({
  key: "winter",
  title: "Kar Altında Dinginlik",
  stepMs: 600,
  length: WINTER_STEPS,
  filterHz: 2500,
  leadVoice: "celesta",
  harmonyVoice: "piano",
  bassVoice: "bass",
  padVoice: "pad",
  melody: buildTrack(WINTER_STEPS, [
    // Section A (0-31): Sparse crystalline echo of the main motif (C5=72, E5=76, G5=79, D5=74)
    [0, 72, 4, 0.56], [4, 76, 3, 0.60], [8, 79, 5, 0.62], [14, 74, 2, 0.50],
    [16, 76, 5, 0.58], [24, 72, 5, 0.52],
    // Section A' (32-63): Gentle snowfall descent
    [32, 74, 3, 0.56], [36, 76, 3, 0.58], [40, 81, 5, 0.60], [46, 79, 2, 0.52],
    [48, 76, 4, 0.56], [54, 74, 3, 0.50], [58, 72, 5, 0.52],
    // Section B (64-95): Quiet hearth harmony (Am9 -> Fmaj7#11 -> G6)
    [64, 79, 4, 0.54], [70, 76, 3, 0.52], [74, 74, 4, 0.54],
    [80, 72, 4, 0.56], [86, 76, 3, 0.52], [90, 74, 4, 0.50],
    // Section C (96-127): Wide serene breathing coda
    [96, 72, 4, 0.52], [102, 76, 4, 0.54], [108, 79, 6, 0.54],
    [116, 74, 4, 0.46], [120, 72, 7, 0.44]
  ]),
  harmony: buildTrack(WINTER_STEPS, [
    [2, 64, 4, 0.30], [10, 67, 4, 0.30], [18, 64, 4, 0.28], [26, 62, 4, 0.26],
    [34, 65, 4, 0.30], [42, 69, 4, 0.30], [50, 64, 4, 0.28], [58, 60, 5, 0.26],
    [66, 64, 4, 0.28], [76, 65, 4, 0.28], [84, 67, 4, 0.28], [92, 62, 4, 0.26],
    [98, 64, 5, 0.26], [110, 67, 5, 0.26], [120, 64, 6, 0.24]
  ]),
  bass: buildTrack(WINTER_STEPS, [
    [0, 48, 8, 0.44], [16, 45, 8, 0.42], [32, 41, 8, 0.44], [48, 43, 8, 0.42],
    [64, 45, 8, 0.42], [76, 41, 8, 0.42], [88, 43, 8, 0.40],
    [96, 48, 12, 0.42], [112, 48, 12, 0.38]
  ]),
  pad: buildChordTrack(WINTER_STEPS, [
    [0, [48, 55, 62, 64], 14, 0.20],
    [16, [45, 52, 59, 60], 14, 0.20],
    [32, [41, 48, 55, 57], 14, 0.20],
    [48, [43, 50, 55, 59], 14, 0.18],
    [64, [45, 52, 59, 64], 12, 0.18],
    [80, [41, 48, 55, 64], 14, 0.18],
    [96, [48, 55, 62, 64], 16, 0.18],
    [114, [48, 55, 60], 12, 0.16]
  ])
});

export const SEASONS_MUSIC = Object.freeze({
  spring: SPRING,
  summer: SUMMER,
  autumn: AUTUMN,
  winter: WINTER
});

export function getSeasonArrangement(seasonKey) {
  return Object.prototype.hasOwnProperty.call(SEASONS_MUSIC, seasonKey)
    ? SEASONS_MUSIC[seasonKey]
    : SEASONS_MUSIC.spring;
}

export function getArrangementDurationSec(seasonKey) {
  const arr = getSeasonArrangement(seasonKey);
  return (arr.length * arr.stepMs) / 1000;
}

export function getStepEvents(arrangement, stepIndex) {
  if (!arrangement || !arrangement.length) {
    return { melody: null, harmony: null, bass: null, pad: null };
  }
  const idx = ((stepIndex % arrangement.length) + arrangement.length) % arrangement.length;
  return {
    melody: arrangement.melody[idx] || null,
    harmony: arrangement.harmony[idx] || null,
    bass: arrangement.bass[idx] || null,
    pad: arrangement.pad[idx] || null
  };
}
