// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "powersync-pull",
    platforms: [.macOS(.v13)],
    dependencies: [.package(url: "https://github.com/powersync-ja/powersync-swift", exact: "1.17.2")],
    targets: [.executableTarget(name: "powersync-pull", dependencies: [.product(name: "PowerSync", package: "powersync-swift")])]
)
