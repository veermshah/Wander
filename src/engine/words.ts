/**
 * What a kind of thing is called out loud, by the object network's own numbering of Objects365.
 * The iPhone app has the same list in Words.swift. Kinds left out are never said: wild animals, food on plates, jewelry.
 */

/** 2 can be in the way or hurt, 1 is furniture and appliances to know a room by, 0 is worth saying only when asked. */
export type Matters = 0 | 1 | 2;

const LIST: Record<Matters, [number, string][]> = {
  2: [
    [1, "person"], [3, "chair"], [25, "bench"], [48, "stool"], [51, "couch"], [10, "desk"], [99, "table"], [168, "coffee table"], [169, "side table"],
    [122, "nightstand"], [47, "bicycle"], [59, "motorcycle"], [130, "scooter"], [131, "stroller"], [184, "tricycle"], [193, "wheelchair"], [125, "cart"],
    [216, "carriage"], [93, "dog"], [140, "cat"], [173, "ladder"], [67, "traffic cone"], [270, "broom"], [336, "mop"], [203, "extension cord"], [146, "skateboard"],
    [313, "hoverboard"], [158, "shovel"], [253, "hurdle"], [92, "tripod"], [332, "treadmill"], [323, "dumbbell"], [349, "barbell"], [121, "suitcase"],
    [21, "storage box"], [49, "bucket"], [45, "trash can"], [53, "basket"],
  ],
  1: [
    [13, "cabinet"], [76, "bed"], [134, "refrigerator"], [135, "oven"], [150, "stove"], [269, "stove"], [164, "microwave"], [311, "dishwasher"], [82, "sink"],
    [77, "faucet"], [154, "toilet"], [326, "urinal"], [192, "bathtub"], [302, "shower head"], [221, "washing machine"], [38, "TV"], [74, "laptop"], [160, "computer"],
    [223, "printer"], [219, "projector"], [80, "mirror"], [17, "picture"], [102, "whiteboard"], [95, "clock"], [7, "lamp"], [111, "fan"], [84, "air conditioner"],
    [176, "radiator"], [143, "piano"], [26, "potted plant"], [187, "fire extinguisher"], [61, "rug"], [54, "drum"], [60, "guitar"], [190, "pool table"],
  ],
  0: [
    [39, "backpack"], [14, "bag"], [195, "briefcase"], [239, "wallet"], [2, "shoes"], [4, "shoes"], [23, "shoes"], [30, "boots"], [46, "slippers"], [52, "sandals"],
    [58, "shoes"], [11, "cup"], [9, "bottle"], [16, "plate"], [27, "bowl"], [36, "wine glass"], [96, "pot"], [123, "teapot"], [210, "kettle"], [141, "jug"], [31, "vase"],
    [89, "fork"], [85, "knife"], [94, "spoon"], [62, "phone"], [244, "tablet"], [133, "remote"], [107, "keyboard"], [116, "mouse"], [126, "headphones"],
    [208, "earphones"], [124, "telephone"], [276, "router"], [42, "speaker"], [64, "camera"], [329, "hair dryer"], [317, "calculator"], [8, "glasses"], [5, "hat"],
    [40, "umbrella"], [252, "keys"], [19, "book"], [170, "scissors"], [43, "watch"], [209, "mask"], [20, "gloves"], [55, "pen"], [206, "folder"], [29, "pillow"],
    [70, "towel"], [71, "stuffed toy"], [24, "flowers"], [72, "candle"], [101, "hanger"], [161, "toilet paper"], [226, "tissues"], [106, "toiletries"],
    [227, "toothbrush"], [294, "soap"], [162, "cleaning products"], [81, "power outlet"], [303, "globe"], [214, "coffee machine"], [278, "toaster"], [236, "blender"],
    [315, "rice cooker"], [167, "cutting board"], [178, "ball"], [119, "ball"], [157, "ball"], [240, "ball"], [207, "football"],
  ],
};

export const WORDS = new Map(([2, 1, 0] as Matters[]).flatMap((matters) => LIST[matters].map(([kind, name]) => [kind, { name, matters }] as const)));

/** What hangs on a wall or lies on the floor is not what someone would walk into. */
export const FLAT = new Set(["picture", "mirror", "clock", "TV", "rug", "whiteboard", "power outlet"]);
