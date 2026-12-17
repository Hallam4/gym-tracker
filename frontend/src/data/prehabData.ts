export type SectionId = "shoulderrehab" | "shoulders" | "lowerback" | "proprioception" | "assessment";
export type ExerciseKind = "loaded" | "hold" | "reps";
export type Measure = "reps" | "seconds" | "none"; // "none" = a tick only, no amount

export interface PrehabLevel {
  level: number;         // 1-based, for display ("Level 2 of 5")
  name: string;
  kind: ExerciseKind;
  sets: number;
  prescription: string;
  tags: string[];
  weightStep?: number;   // loaded levels only
  perSide?: boolean;     // each set is done on both sides
  measure?: Measure;     // default from kind (see measureOf)
  target?: number;       // reps or seconds per set; absent = build-to level
  action: string;
  purpose: string;
  goal: string;
}

export interface PrehabExercise {
  id: string;            // stable storage key
  name: string;
  kind: ExerciseKind;    // loaded = weight + set buttons; hold/reps = set buttons only
  sets: number;          // number of set ticks; "done" when setsDone >= sets
  prescription: string;  // e.g. "2–3×8–10"
  tags: string[];        // small pills
  note?: string;         // e.g. "progression (2–3×/week)"
  weightStep?: number;   // loaded only: ± increment (default 2.5)
  unit?: "kg" | "steps"; // loaded only: what the number counts (default kg; "steps" = steps from a band's anchor)
  loadLabel?: string;    // loaded kg only: label under the load box (default "kg in hand")
  perSide?: boolean;     // each set is done on both sides
  measure?: Measure;     // default from kind (see measureOf)
  target?: number;       // reps or seconds per set
  levels?: PrehabLevel[];   // when present → progression exercise (active level overrides top-level kind/sets/etc.)
}

export interface PrehabSectionDef {
  id: SectionId;
  label: string;
  icon: string;
  group: "main" | "other";   // "main" = the clinician's block, logged set by set
  daily?: boolean;   // default true; false = shown but excluded from daily progress totals (one-off tools)
  exercises: PrehabExercise[];
}

/** What a set records: explicit measure, else hold = seconds, else reps. */
export function measureOf(ex: { kind: ExerciseKind; measure?: Measure }): Measure {
  return ex.measure ?? (ex.kind === "hold" ? "seconds" : "reps");
}

const BACK_EXT_LEVELS: PrehabLevel[] = [
  { level: 1, measure: "seconds", name: "Two-Leg Isometric Hold", kind: "hold", sets: 1, prescription: "build to 2-min hold",
    tags: ["reverse plank", "no spasms"],
    action: "Hold a straight-body reverse-plank position on the machine.",
    purpose: "Teaches the nervous system to fire the muscles safely without triggering spasms.",
    goal: "Build to a continuous 2-minute hold." },
  { level: 2, perSide: true, measure: "seconds", name: "Single-Leg Isometric Hold", kind: "hold", sets: 2, prescription: "build to 1 min/leg",
    tags: ["one leg off pad", "resist twist"],
    action: "Remove one leg from the pad, forcing the body to resist twisting.",
    purpose: "Activates the deep paraspinals and multifidus to handle diagonal forces.",
    goal: "Build to a 1-minute hold per leg." },
  { level: 3, measure: "reps", name: "Full-Range Reps", kind: "reps", sets: 3, prescription: "build to 30 reps",
    tags: ["flat-back hinge → segmented", "controlled"],
    action: "Start with a flat-back hinge, then gradually move into segmented spinal flexing and extending.",
    purpose: "Rounding at the bottom decompresses the vertebrae; coming up re-compresses them under strength.",
    goal: "Build to 30 controlled reps." },
  { level: 4, perSide: true, measure: "reps", name: "Single-Leg Reps", kind: "reps", sets: 2, prescription: "build to 20 slow reps/leg",
    tags: ["one leg", "slow"],
    action: "Perform full-range extensions using only one leg at a time.",
    purpose: "Evens out left-to-right muscular imbalance in the lower back and glutes.",
    goal: "Build to 20 slow reps per leg." },
  { level: 5, measure: "reps", name: "Loaded Extensions", kind: "loaded", sets: 3, prescription: "progressive load", weightStep: 2.5,
    tags: ["plate / barbell", "perfect form"],
    action: "Add progressive resistance by holding a weight plate or barbell.",
    purpose: "Maximises tissue resilience and bulletproofs the spine against heavy lifting or impact.",
    goal: "Scale the weight up over time while keeping perfect form." },
];

// Pack & pull ladders restructured 14 Jul 2026 (evening) to mirror the LBA shoulder
// protocol video (F27vP8dTNxw) at the user's instruction: floor → overhead statics →
// dynamic; warm-up section deliberately omitted. One level at a time, ≥4–6 wks/level.
const SHOULDER_PACK_LEVELS: PrehabLevel[] = [
  { level: 1, name: "Plank Pack Hold", kind: "hold", sets: 2, prescription: "build to 30s+ holds",
    tags: ["push-up plank", "scap pushes", "regress to wall/incline if needed"],
    action: "Hold a push-up plank and add slow scap pushes — sink between the shoulder blades, then push the floor away. Start with hands on a wall or bench if the floor is too much.",
    purpose: "Teaches the shoulder to accept load pressed into the joint — serratus and deep stabilisers in the safest, horizontal position.",
    goal: "Comfortable 30s+ holds with controlled scap pushes." },
  { level: 2, name: "Overhead Pack Hold", kind: "hold", sets: 2, prescription: "build to 30s",
    tags: ["downward dog → pike → handstand", "anti-shrug", "push the floor away"],
    action: "Take the same hold more vertical: downward dog, then a feet-elevated pike with head through the arms, working toward handstand holds — pushing away from the ground throughout.",
    purpose: "Builds overhead packing tolerance; the video's benchmark 30-second hold is what restored pressing without deep capsule fatigue.",
    goal: "A 30-second overhead hold." },
  { level: 3, name: "Dynamic Pack (Bear Crawls)", kind: "reps", sets: 2, prescription: "crawls fwd + back",
    tags: ["vary speed", "backward loads shoulders more", "optional plate"],
    action: "Bear crawls forward and backward, from slow and gentle up to quicker, springier steps; add a plate on the back once easy.",
    purpose: "Adds movement and unpredictability so the joint learns to stabilise reactively under changing load.",
    goal: "Smooth crawls both directions at varying speeds." },
];

const PULL_LEVELS: PrehabLevel[] = [
  { level: 1, name: "Horizontal Pull (TRX Row Hold)", kind: "hold", sets: 3, prescription: "row in + hold",
    tags: ["inverted hang", "C-scoop", "retract + hold"],
    action: "Hang under a TRX or low bar, let the joint stretch, then row in and hold with the shoulder blades retracted in a C-scoop.",
    purpose: "Trains the joint against distraction in the horizontal plane first — the least provocative pull position.",
    goal: "Controlled row-in holds with a clean C-scoop." },
  { level: 2, name: "Hang + Gentle Swings", kind: "hold", sets: 3, prescription: "build toward arms-to-ears",
    tags: ["feet may assist", "small side-to-side swings"],
    action: "Dead hang — feet on the floor taking some weight at first — settling toward arms beside the ears, then add small, gentle side-to-side swings.",
    purpose: "Vertical distraction, introduced statically and then with light movement.",
    goal: "A relaxed full hang with gentle swings." },
  { level: 3, name: "Dynamic Pull (Monkey Bars)", kind: "reps", sets: 2, prescription: "traverses · 1-arm hang 5–10s",
    tags: ["unpredictable directions", "smooth transfers"],
    action: "Traverse monkey bars hand over hand, varying rhythm and direction; build single-arm hang tolerance toward 5–10 seconds.",
    purpose: "The most exposing pull — dynamic, unpredictable distraction with rotation through the ball and socket.",
    goal: "A full traverse run and a 5–10s single-arm hang." },
];

// One-off shoulder rotation self-assessment (GIRD / total-arc check). Lives in a
// non-daily "Assessment" section so it never counts toward the daily progress %.
const SHOULDER_ROTATION_ASSESSMENT_LEVELS: PrehabLevel[] = [
  { level: 1, measure: "none", name: "Measure IR (both sides)", kind: "hold", sets: 1, prescription: "L vs R",
    tags: ["supine 90° abduction", "elbow 90°", "stop when shoulder lifts", "baseline 22 Jul L/R 35/30"],
    action: "Lie on your back, arm out to 90°, elbow bent 90° (forearm to the ceiling = 0°), a rolled towel under the upper arm. Rotate the hand forward/down toward your feet. Stop the moment the front of the shoulder lifts off — that's the joint's true end. Read the forearm angle with a phone level app (zero it at vertical). Do the good (left) side first, then the right.",
    purpose: "Internal rotation is the safe direction and the primary GIRD signal — a big right-vs-left IR gap points to posterior-capsule tightness.",
    goal: "Record left and right IR. A gap under ~15° = no meaningful GIRD." },
  { level: 2, measure: "none", name: "Measure ER / total arc", kind: "hold", sets: 1, prescription: "L vs R · stop at apprehension",
    tags: ["apprehension direction", "go slow", "don't force", "baseline 22 Jul L/R 67/44"],
    action: "From vertical, rotate the hand back/down toward the floor above your head — the apprehension direction. Go slowly and STOP at the first apprehension, pinch or pain; note that angle and that it was an apprehension stop. Skip entirely if it feels risky. Total arc = IR + ER for each side.",
    purpose: "Separates a soft-tissue IR deficit from a bony one, and shows how much the right guards the unstable position.",
    goal: "Record left and right ER (or the apprehension angle) and compare total arcs." },
  { level: 3, measure: "none", name: "Read the result", kind: "hold", sets: 1, prescription: "decide the action",
    tags: ["IR gap <15° = no GIRD", "reduced arc = soft-tissue", "ER loss = guarding, not a stretch target"],
    action: "IR gap under ~15° → no GIRD, no IR stretch. IR gap ≥15° with a reduced total arc → soft-tissue tightness → trial modified sleeper / cross-body. IR gap ≥15° but total arc preserved (big ER gain) → bony/adaptive → leave it. Reduced ER + reduced total arc with symmetric IR (the 22 Jul pattern) = apprehension guarding of the unstable shoulder — a finding, NOT a stretch target; never stretch into ER here.",
    purpose: "Turns the numbers into a yes/no on whether stretching earns a place in prehab.",
    goal: "Decide: add an IR stretch, or leave prehab as-is and take the numbers to the specialist." },
];

export const PREHAB_SECTIONS: PrehabSectionDef[] = [
  {
    id: "shoulderrehab",
    group: "main",
    label: "Shoulder Rehab",
    icon: "🩺",
    daily: false, // Adham's clinician block: 2–3×/wk. daily:false keeps it out of the 3 sheet section-columns, but it DOES count toward the overall total/% (see countsTowardTotal, user decision 17 Aug 2026)
    // Dumbbells loaded with 1.25 kg plates, one each end → the real step is 2.5 kg (user, 7 Dec 2026).
    // Banded IR is a band: its number is steps from the anchor, not kg.
    exercises: [
      { id: "sr-prone-ha", measure: "reps", target: 10, name: "Prone Horizontal Abduction", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["prone", "arms out → arch overhead", "blades back+down"], note: "Adham · PhysiApp hjixuzwx · 2–3×/wk · add weight to progress", weightStep: 2.5 },
      { id: "sr-prone-l", measure: "reps", target: 10, name: "Prone L Raise (weighted ball)", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["lower trap", "elbows to 90°", "palms face in"], weightStep: 2.5 },
      { id: "sr-prone-t", measure: "reps", target: 10, name: "Prone T Raise (weighted ball)", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["mid trap", "palms forward", "squeeze blades"], weightStep: 2.5 },
      { id: "sr-supine-rotation", perSide: true, measure: "reps", target: 10, name: "Supine IR/ER @90°", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["arm at 90°", "blades on floor", "control the weight"], weightStep: 2.5 },
      { id: "sr-side-lying-er", perSide: true, measure: "reps", target: 10, name: "Side-Lying ER", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["good side down", "elbow tucked", "blades back+down"], weightStep: 2.5 },
      { id: "sr-scaption", perSide: true, measure: "reps", target: 10, name: "Scaption", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["scapular plane", "no shrug", "control down"], weightStep: 2.5 },
      { id: "sr-banded-ir-90", perSide: true, measure: "reps", target: 10, name: "Banded IR @90°", kind: "loaded", sets: 3, prescription: "10 reps · 1s hold", tags: ["band tied behind you", "elbow at 90°", "blades back+down"], weightStep: 1, unit: "steps" },
    ],
  },
  {
    id: "shoulders",
    group: "other",
    label: "Shoulders",
    icon: "🦾",
    exercises: [
      {
        id: "closed-chain-progression",
        name: "Pack",
        kind: SHOULDER_PACK_LEVELS[0].kind,
        sets: SHOULDER_PACK_LEVELS[0].sets,
        prescription: SHOULDER_PACK_LEVELS[0].prescription,
        tags: SHOULDER_PACK_LEVELS[0].tags,
        note: "≥4–6 wks/level · stop on apprehension",
        levels: SHOULDER_PACK_LEVELS,
      },
      {
        id: "pull-ladder",
        name: "Pull",
        kind: PULL_LEVELS[0].kind,
        sets: PULL_LEVELS[0].sets,
        prescription: PULL_LEVELS[0].prescription,
        tags: PULL_LEVELS[0].tags,
        note: "≥4–6 wks/level",
        levels: PULL_LEVELS,
      },
    ],
  },
  {
    id: "lowerback",
    group: "other",
    label: "Lower Back",
    icon: "🔻",
    exercises: [
      {
        id: "back-ext-progression",
        name: "Back Extension",
        kind: BACK_EXT_LEVELS[0].kind,            // mirror Level 1 (default/fallback)
        sets: BACK_EXT_LEVELS[0].sets,
        prescription: BACK_EXT_LEVELS[0].prescription,
        tags: BACK_EXT_LEVELS[0].tags,
        note: "≥6 weeks per level",
        levels: BACK_EXT_LEVELS,
      },
      {
        id: "outer-hip-drop-set",
        perSide: true, measure: "seconds", target: 90,
        name: "Outer Hip Drop Set",
        kind: "loaded",
        sets: 2,
        prescription: "2 sets, 3×30s stages",
        tags: ["short-range squeeze", "IR → abduct+rotate → abduct", "then stretch"],
        note: "squeeze-then-stretch, 2×/week · add ankle wt to progress",
        weightStep: 0.5,
        loadLabel: "kg on ankle",
      },
      {
        id: "split-squat-hold",
        perSide: true, measure: "seconds", target: 60,
        name: "Split-Squat Hold",
        kind: "hold",
        sets: 2,
        prescription: "1 min/side",
        tags: ["hip-flexor mobility", "back leg straight", "front heel down"],
        note: "2×/week",
      },
      {
        id: "deep-squat-hold",
        measure: "seconds", target: 60,
        name: "Deep-Squat Hold",
        kind: "hold",
        sets: 2,
        prescription: "2×1 min",
        tags: ["groin/adductors", "heels elevated", "tall torso, no butt-wink"],
        note: "2×/week · lower heel elevation over time",
      },
    ],
  },
  {
    id: "proprioception",
    group: "other",
    label: "Proprioception",
    icon: "🧍",
    exercises: [
      { id: "single-leg-stand", perSide: true, measure: "seconds", target: 30, name: "Single-Leg Stand (current level)", kind: "hold", sets: 1, prescription: "30–60s each", tags: ["eyes open → closed → cushion → +head turns"] },
    ],
  },
  {
    id: "assessment",
    group: "other",
    label: "Assessment",
    icon: "📏",
    daily: false,   // one-off tool — shown but excluded from the daily progress count
    exercises: [
      {
        id: "shoulder-rotation-assessment",
        name: "Shoulder Rotation Check",
        kind: SHOULDER_ROTATION_ASSESSMENT_LEVELS[0].kind,
        sets: SHOULDER_ROTATION_ASSESSMENT_LEVELS[0].sets,
        prescription: SHOULDER_ROTATION_ASSESSMENT_LEVELS[0].prescription,
        tags: SHOULDER_ROTATION_ASSESSMENT_LEVELS[0].tags,
        note: "one-off · not daily",
        levels: SHOULDER_ROTATION_ASSESSMENT_LEVELS,
      },
    ],
  },
];
