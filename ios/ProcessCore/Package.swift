// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ProcessCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "ProcessCore", targets: ["ProcessCore"])],
    targets: [
        .target(name: "ProcessCore"),
        .testTarget(name: "ProcessCoreTests", dependencies: ["ProcessCore"])
    ]
)
