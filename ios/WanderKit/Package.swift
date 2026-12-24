// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "WanderKit",
    platforms: [.iOS("26.0"), .macOS("15.0")],
    products: [.library(name: "WanderKit", targets: ["WanderKit"])],
    targets: [
        .target(name: "WanderKit"),
        // Walks a recorded scan through a built home on the Mac and says how well the phone would have known where it was.
        .executableTarget(name: "Replay", dependencies: ["WanderKit"]),
        .testTarget(name: "WanderKitTests", dependencies: ["WanderKit"], resources: [.copy("Fixtures")]),
    ]
)
