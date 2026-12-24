import Foundation

/// What a kind of thing is called out loud, and how much it matters to someone walking.
public struct Word: Sendable, Equatable {
    public enum Matters: Int, Sendable, Comparable {
        /// Useful to know about when asked, or when looking around.
        case little
        /// Worth saying as it comes up: furniture, appliances, things to find a room by.
        case some
        /// In the way, or able to hurt: say it first.
        case much
        public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
    }
    public var name: String
    public var group: String
    public var matters: Matters

    /// By the network's own numbering of Objects365. Kinds left out are never said: animals of the savanna, food on plates, jewellery.
    public static let all: [Int: Word] = {
        var out: [Int: Word] = [:]
        func add(_ m: Matters, _ list: [(Int, String)], _ group: String? = nil) { for (i, n) in list { out[i] = Word(name: n, group: group ?? n, matters: m) } }
        add(.much, [(1, "person")])
        add(.much, [(3, "chair"), (25, "bench"), (48, "stool"), (51, "couch")], "seat")
        add(.much, [(10, "desk"), (99, "table"), (168, "coffee table"), (169, "side table"), (122, "nightstand")], "table")
        add(.much, [(47, "bicycle"), (59, "motorcycle"), (130, "scooter"), (131, "stroller"), (184, "tricycle"), (193, "wheelchair"), (125, "cart"), (216, "carriage")], "wheels")
        add(.much, [(93, "dog"), (140, "cat")], "pet")
        add(.much, [(173, "ladder"), (67, "traffic cone"), (270, "broom"), (336, "mop"), (203, "extension cord"), (146, "skateboard"), (313, "hoverboard"), (158, "shovel"), (253, "hurdle"), (92, "tripod")])
        add(.much, [(332, "treadmill"), (323, "dumbbell"), (349, "barbell")], "exercise")
        add(.much, [(121, "suitcase"), (21, "storage box"), (49, "bucket"), (45, "trash can"), (53, "basket")], "container")
        add(.some, [(13, "cabinet")])
        add(.some, [(76, "bed"), (134, "refrigerator"), (135, "oven"), (150, "stove"), (269, "stove"), (164, "microwave"), (311, "dishwasher"), (82, "sink"), (77, "faucet"), (154, "toilet"), (326, "urinal"), (192, "bathtub"), (302, "shower head"), (221, "washing machine")])
        add(.some, [(38, "TV"), (74, "laptop"), (160, "computer"), (223, "printer"), (219, "projector")], "screen")
        add(.some, [(80, "mirror"), (17, "picture"), (102, "whiteboard"), (95, "clock"), (7, "lamp"), (111, "fan"), (84, "air conditioner"), (176, "radiator"), (143, "piano"), (26, "potted plant"), (187, "fire extinguisher"), (61, "rug"), (54, "drum"), (60, "guitar"), (190, "pool table")])
        add(.little, [(39, "backpack"), (14, "bag"), (195, "briefcase"), (239, "wallet")], "bag")
        add(.little, [(2, "shoes"), (4, "shoes"), (23, "shoes"), (30, "boots"), (46, "slippers"), (52, "sandals"), (58, "shoes")], "shoes")
        add(.little, [(11, "cup"), (9, "bottle"), (16, "plate"), (27, "bowl"), (36, "wine glass"), (96, "pot"), (123, "teapot"), (210, "kettle"), (141, "jug"), (31, "vase"), (89, "fork"), (85, "knife"), (94, "spoon")], "tableware")
        add(.little, [(62, "phone"), (244, "tablet"), (133, "remote"), (107, "keyboard"), (116, "mouse"), (126, "headphones"), (208, "earphones"), (124, "telephone"), (276, "router"), (42, "speaker"), (64, "camera"), (329, "hair dryer"), (317, "calculator")], "gadget")
        add(.little, [(8, "glasses"), (5, "hat"), (40, "umbrella"), (252, "keys"), (19, "book"), (170, "scissors"), (43, "watch"), (209, "mask"), (20, "gloves"), (55, "pen"), (206, "folder")])
        add(.little, [(29, "pillow"), (70, "towel"), (71, "stuffed toy"), (24, "flowers"), (72, "candle"), (101, "hanger"), (161, "toilet paper"), (226, "tissues"), (106, "toiletries"), (227, "toothbrush"), (294, "soap"), (162, "cleaning products"), (81, "power outlet"), (303, "globe")])
        add(.little, [(214, "coffee machine"), (278, "toaster"), (236, "blender"), (315, "rice cooker"), (167, "cutting board")], "counter")
        add(.little, [(178, "ball"), (119, "ball"), (157, "ball"), (240, "ball"), (207, "football")], "ball")
        return out
    }()
}

/// Distances the way people say them.
public enum Say {
    public static func feet(_ metres: Float) -> String {
        let f = metres * 3.281
        if f < 1.5 { return "1 foot" }
        return "\(Int(f.rounded())) feet"
    }
    public static func steps(_ metres: Float, stride: Float) -> String {
        let n = max(1, Int((metres / stride).rounded()))
        return n == 1 ? "1 step" : "\(n) steps"
    }
    /// "ahead", "slightly left", "on your right". Radians, positive to the right.
    public static func side(_ off: Float) -> String {
        let a = abs(off), s = off > 0 ? "right" : "left"
        return a < 0.2 ? "ahead" : a < 0.6 ? "ahead, slightly \(s)" : a < 2.4 ? "on your \(s)" : "behind you"
    }
    public static func turn(_ off: Float) -> String {
        let a = abs(off), s = off > 0 ? "right" : "left"
        return a < 0.6 ? "Turn slightly \(s)" : a < 2 ? "Turn \(s)" : a < 2.6 ? "Turn sharp \(s)" : "Turn around"
    }
    public static func a(_ name: String) -> String {
        if ["shoes", "stairs", "glasses", "headphones", "earphones", "slippers", "sandals", "boots", "keys", "flowers", "scissors", "tissues", "gloves", "toiletries", "cleaning products", "toilet paper", "soap"].contains(name) { return name }
        return ("aeiou".contains(name.lowercased().prefix(1)) ? "an " : "a ") + name
    }
}
