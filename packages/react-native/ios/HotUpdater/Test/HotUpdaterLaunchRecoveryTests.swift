#if canImport(Testing)
import Foundation
import Testing

@testable import HotUpdaterCore

/// Crash recovery per instance: each instance's marker, crash history, and
/// rollback are its own, and an event of one runtime never verifies or charges
/// another.
struct HotUpdaterLaunchRecoveryTests {
    private static let main = "main"
    private static let widget = "widget"

    @Test
    func mainKeepsItsMarkerPathAndANamedInstanceUsesItsOwnStore() throws {
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)

        #expect(HotUpdaterCrashMarker.url(for: .main, documentsPath: "/app/Documents").path
            == "/app/Documents/bundle-store/recovery-crash-marker.json")
        #expect(HotUpdaterCrashMarker.url(for: widget, documentsPath: "/app/Documents").path
            == "/app/Documents/hot-updater-instances/widget/bundle-store/recovery-crash-marker.json")
    }

    // MARK: - Per-instance markers

    @Test(arguments: ["main", "widget"])
    func aCrashMarkerRollsBackOnlyItsOwnInstance(charged: String) throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        process.coordinator.chargeFatal(owner: charged)

        for name in [Self.main, Self.widget] {
            #expect(FileManager.default.fileExists(atPath: scene.markerURL(name).path) == (name == charged))
        }

        let next = scene.nextLaunch()
        for name in [Self.main, Self.widget] {
            let crashed = name == charged
            #expect(next[name]?.launchedBundleId == (crashed ? "\(name)-stable" : "\(name)-next"))
            #expect(next[name]?.shouldRollbackOnCrash == !crashed)
            #expect(scene.crashHistory(name).contains("\(name)-next") == crashed)
            #expect(scene.crashHistory(name).bundles.count == (crashed ? 1 : 0))
        }
    }

    /// A fatal of one instance takes the whole process down, but it is that
    /// instance's crash: another instance whose launch already started is
    /// neither rolled back as crashed nor as an unfinished launch.
    @Test
    func aFatalOfOneInstanceDoesNotChargeAnotherWhoseLaunchStarted() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        // Main's launch started in the foreground; the widget's view is shown.
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        #expect(process.coordinator.arm(name: Self.widget))
        #expect(scene.metadata(Self.main)?.launchInProgress == true)

        process.coordinator.chargeFatal(owner: Self.widget)

        #expect(scene.metadata(Self.main)?.launchInProgress == false)
        #expect(scene.metadata(Self.main)?.verificationPending == true)
        let next = scene.nextLaunch()
        #expect(next[Self.main]?.launchedBundleId == "main-next")
        #expect(next[Self.main]?.shouldRollbackOnCrash == true)
        #expect(scene.crashHistory(Self.main).bundles.isEmpty)
        #expect(scene.crashHistory(Self.main).interruptedLaunch == nil)
        #expect(next[Self.widget]?.launchedBundleId == "widget-stable")
        #expect(scene.crashHistory(Self.widget).contains("widget-next"))
    }

    /// In a debug build React Native's fatal handler can return: the
    /// launches the attributed fatal stopped start again.
    @Test
    func launchesAnAttributedFatalStoppedStartAgainWhenTheProcessLivesOn() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        let mainClaim = try #require(coordinator.chargeFatal(owner: Self.main))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])

        coordinator.clearAttribution(claim: mainClaim)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
        #expect(process.sink.flags[widgetSlot] == true)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true, widgetSlot: true])
        // Main's own launch was the attributed one, so it was never stopped.
        #expect(scene.metadata(Self.main)?.launchInProgress == true)

        // The other way round: main stopped by the widget's fatal starts again.
        let widgetClaim = try #require(coordinator.chargeFatal(owner: Self.widget))
        #expect(scene.metadata(Self.main)?.launchInProgress == false)
        coordinator.clearAttribution(claim: widgetClaim)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)

        // A launch that was never started stays unstarted.
        _ = coordinator.contentAppeared(owner: Self.widget)
        coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
        let lastClaim = try #require(coordinator.chargeFatal(owner: Self.main))
        coordinator.clearAttribution(claim: lastClaim)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == false)
    }

    // MARK: - Native crash slots

    @Test
    func aNativeCrashWritesOnlyTheSlotsOfUnverifiedLaunches() throws {
        // Main verified, the widget's launch started and unverified: main's
        // marker is written as always, but only the widget's asks for rollback.
        do {
            let scene = try Scene()
            defer { scene.cleanUp() }
            let process = scene.launch()
            #expect(process.coordinator.contentAppeared(owner: nil)?.launch.name == Self.main)
            #expect(process.coordinator.arm(name: Self.widget))
            let widgetSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
            #expect(widgetSlot != HotUpdaterRecoveryCoordinator.mainSlot)
            #expect(markers(process.coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: false, widgetSlot: true])
            #expect(process.sink.flags[HotUpdaterRecoveryCoordinator.mainSlot] == false)
            #expect(process.sink.flags[widgetSlot] == true)
            #expect(process.sink.paths[widgetSlot] == scene.markerURL(Self.widget).path)
            #expect(process.sink.bundleIds[widgetSlot] == "widget-next")
        }
        // The reverse: main unverified, the widget verified by its own content.
        do {
            let scene = try Scene()
            defer { scene.cleanUp() }
            let process = scene.launch()
            #expect(process.coordinator.arm(name: Self.widget))
            #expect(process.coordinator.contentAppeared(owner: Self.widget)?.launch.name == Self.widget)
            #expect(markers(process.coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])
            #expect(process.sink.paths[HotUpdaterRecoveryCoordinator.mainSlot] == scene.markerURL(Self.main).path)
        }
        // Both unverified: both; then a fatal attributed to the widget: only its.
        do {
            let scene = try Scene()
            defer { scene.cleanUp() }
            let process = scene.launch()
            #expect(process.coordinator.arm(name: Self.widget))
            let widgetSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
            #expect(markers(process.coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true, widgetSlot: true])

            let claim = try #require(process.coordinator.chargeFatal(owner: Self.widget))
            #expect(process.sink.attribution == widgetSlot)
            #expect(markers(process.coordinator) == [widgetSlot: true])
            // The uncaught exception the forwarded fatal raises charges it alone.
            process.coordinator.chargeUncaughtException()
            #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
            #expect(FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))

            process.coordinator.clearAttribution(claim: claim)
            #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        }
    }

    @Test
    func aNamedRuntimeWarmedUpWithoutUIIsNeverCharged() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()

        // Its launch never started: its slot, published at the launch, asks
        // for nothing, and a crash leaves it no marker.
        let widgetSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
        #expect(process.sink.flags[widgetSlot] == false)
        #expect(markers(process.coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])
        process.coordinator.chargeUncaughtException()
        #expect(FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
    }

    @Test
    func instancesBeyondTheSlotsGetNoNativeMarkerAndChargeNoOneElse() throws {
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink)
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let names = (1...HotUpdaterRecoveryCoordinator.slotCount).map { "named-\($0)" }
        for name in names {
            coordinator.register(
                name: name,
                markerURL: directory.appendingPathComponent("\(name).json"),
                storage: NoStorage()
            )
            coordinator.startMonitoring(name: name, bundleId: "\(name)-bundle", shouldRollback: true)
            #expect(coordinator.arm(name: name))
        }

        // Slot 0 is main's; seven named slots remain.
        #expect(Set(names.compactMap { coordinator.launch(named: $0)?.slot }) == Set(1..<HotUpdaterRecoveryCoordinator.slotCount))
        let last = try #require(names.last)
        #expect(coordinator.launch(named: last)?.slot == nil)
        coordinator.chargeFatal(owner: last)
        #expect(sink.attribution == HotUpdaterRecoveryCoordinator.attributedWithoutSlot)
        #expect(markers(coordinator).isEmpty)
    }

    // MARK: - Arming and verification

    @Test
    func aNamedLaunchStaysPendingUntilItsViewIsShownAndItsOwnContentAppears() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let widget = try #require(process.storages[Self.widget])

        // Selected, not started, not verified.
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(widget.notifyAppReady()["status"] as? String == "PENDING")
        // Main's arming stays at its selection; a view never arms it.
        #expect(!process.coordinator.arm(name: Self.main))

        // Main's content verifies main only.
        #expect(process.coordinator.contentAppeared(owner: nil)?.launch.name == Self.main)
        #expect(scene.metadata(Self.main)?.verificationPending == false)
        #expect(scene.metadata(Self.widget)?.verificationPending == true)
        #expect(widget.notifyAppReady()["status"] as? String == "PENDING")

        #expect(process.coordinator.arm(name: Self.widget))
        #expect(!process.coordinator.arm(name: Self.widget))
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)

        #expect(process.coordinator.contentAppeared(owner: Self.widget)?.launch.name == Self.widget)
        #expect(scene.metadata(Self.widget)?.verificationPending == false)
        #expect(widget.notifyAppReady()["status"] as? String == "UPDATE_APPLIED")
        // Verified: a view shown later no longer starts it.
        #expect(!process.coordinator.arm(name: Self.widget))
    }

    @Test
    func contentOfANamedRuntimeNeverVerifiesMain() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()

        #expect(process.coordinator.contentAppeared(owner: Self.widget)?.launch.name == Self.widget)
        #expect(scene.metadata(Self.main)?.verificationPending == true)
        // A second content of the widget's runtime is not main's either.
        #expect(process.coordinator.contentAppeared(owner: Self.widget) == nil)
        #expect(scene.metadata(Self.main)?.verificationPending == true)
        // A view nothing attributes is main's, as it always was.
        #expect(process.coordinator.contentAppeared(owner: nil)?.launch.name == Self.main)
        #expect(scene.metadata(Self.main)?.verificationPending == false)
    }

    @Test
    func aFatalOfMainNeverChargesANamedInstance() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        #expect(process.coordinator.arm(name: Self.widget))

        process.coordinator.chargeFatal(owner: Self.main)

        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.mainSlot)
        #expect(markers(process.coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        let next = scene.nextLaunch()
        #expect(next[Self.main]?.launchedBundleId == "main-stable")
        #expect(next[Self.widget]?.launchedBundleId == "widget-next")
        #expect(scene.crashHistory(Self.widget).interruptedLaunch == nil)
    }

    /// Its runtime threw: a named instance's own fatal, or load failure,
    /// charges it although no view of it was shown yet.
    @Test
    func aNamedInstancesOwnFatalChargesItBeforeItsLaunchStarted() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        #expect(process.coordinator.launch(named: Self.widget)?.isArmed == false)

        process.coordinator.chargeFatal(owner: Self.widget)

        // It takes a slot that asks for rollback, and the native crash that
        // follows writes only that one.
        let widgetSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
        #expect(process.sink.attribution == widgetSlot)
        #expect(markers(process.coordinator) == [widgetSlot: true])
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
        let next = scene.nextLaunch()
        #expect(next[Self.widget]?.launchedBundleId == "widget-stable")
        #expect(scene.crashHistory(Self.widget).contains("widget-next"))
        #expect(next[Self.main]?.launchedBundleId == "main-next")
    }

    @Test
    func aFatalNoModuleClaimsIsInferredOnlyWhenOneLaunchCanHaveThrownIt() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator

        // Main is still unverified: it may be main's.
        #expect(coordinator.inferredFatalOwner() == nil)
        _ = coordinator.contentAppeared(owner: nil)
        // Main verified, the widget unverified and its runtime without a module.
        #expect(coordinator.inferredFatalOwner() == Self.widget)
        // Once its runtime has a module, its fatals are attributed directly.
        coordinator.runtimeResolved(name: Self.widget)
        #expect(coordinator.inferredFatalOwner() == nil)
        // A new launch of it has no module yet again.
        coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
        #expect(coordinator.inferredFatalOwner() == Self.widget)
        // Two named launches that can have thrown it: neither.
        coordinator.register(name: "checkout", markerURL: scene.documents.appendingPathComponent("checkout.json"), storage: NoStorage())
        coordinator.startMonitoring(name: "checkout", bundleId: nil, shouldRollback: false)
        #expect(coordinator.inferredFatalOwner() == nil)
        // A verified named launch can't have thrown a launch's fatal.
        _ = coordinator.contentAppeared(owner: "checkout")
        #expect(coordinator.inferredFatalOwner() == Self.widget)
        _ = coordinator.contentAppeared(owner: Self.widget)
        #expect(coordinator.inferredFatalOwner() == nil)
    }

    /// A launch that wouldn't roll back, such as a built-in or retried one,
    /// may still be the runtime that threw before it finished loading.
    @Test
    func aFatalIsNotInferredWhileALaunchWithoutRollbackMayHaveThrownIt() throws {
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        func coordinator(_ launches: [(name: String, shouldRollback: Bool)]) -> HotUpdaterRecoveryCoordinator {
            let coordinator = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
            for launch in launches {
                coordinator.register(
                    name: launch.name,
                    markerURL: directory.appendingPathComponent("\(launch.name).json"),
                    storage: NoStorage()
                )
                coordinator.startMonitoring(name: launch.name, bundleId: nil, shouldRollback: launch.shouldRollback)
            }
            return coordinator
        }

        // Main runs its built-in bundle, which failed to load: no content.
        let mainBuiltIn = coordinator([(Self.main, false), (Self.widget, true)])
        mainBuiltIn.stopAwaitingContent(name: Self.main)
        #expect(mainBuiltIn.inferredFatalOwner() == nil)
        _ = mainBuiltIn.contentAppeared(owner: nil)
        #expect(mainBuiltIn.inferredFatalOwner() == nil)
        mainBuiltIn.startMonitoring(name: Self.main, bundleId: nil, shouldRollback: false)
        _ = mainBuiltIn.contentAppeared(owner: nil)
        #expect(mainBuiltIn.inferredFatalOwner() == Self.widget)

        // Another named instance on its built-in bundle, without a module and
        // without content (its bundle failed to load), beside a pending one.
        let namedBuiltIn = coordinator([(Self.main, false), (Self.widget, true), ("checkout", false)])
        _ = namedBuiltIn.contentAppeared(owner: nil)
        namedBuiltIn.stopAwaitingContent(name: "checkout")
        #expect(namedBuiltIn.inferredFatalOwner() == nil)
        namedBuiltIn.runtimeResolved(name: "checkout")
        #expect(namedBuiltIn.inferredFatalOwner() == Self.widget)

        // The only launch that may have thrown it wouldn't roll back.
        let onlyBuiltIn = coordinator([(Self.main, false), (Self.widget, false)])
        _ = onlyBuiltIn.contentAppeared(owner: nil)
        #expect(onlyBuiltIn.inferredFatalOwner() == nil)

        // A named instance that never launched in this process can't have.
        let unlaunched = coordinator([(Self.main, false), (Self.widget, true)])
        unlaunched.register(name: "checkout", markerURL: directory.appendingPathComponent("idle.json"), storage: NoStorage())
        _ = unlaunched.contentAppeared(owner: nil)
        #expect(unlaunched.inferredFatalOwner() == Self.widget)
    }

    /// Two named runtimes still evaluate their bundles, so neither has a
    /// module: the fatal's JavaScript stack names the one that threw.
    @Test
    func aFatalIsAttributedByTheBundlesInItsJavaScriptStack() throws {
        let documents = "/var/mobile/Containers/Data/Application/APP/Documents"
        let router = HotUpdaterInstanceRouter()
        let framework = URL(fileURLWithPath: "/private/var/containers/Bundle/Application/APP/Host.app/Frameworks/Checkout.framework/main.jsbundle")
        router.record(launchURL: framework, name: "checkout")
        let resolve: (URL) -> String = {
            router.resolve(bundleURL: $0, candidates: [Self.widget, "checkout"], documentsPath: documents)
        }
        let widgetBundle = "file://\(documents)/hot-updater-instances/widget/bundle-store/0199-widget/index.ios.bundle"
        // As RCTExceptionsManager reports them (RCTJSStackTraceKey): Hermes
        // bytecode frames carry the evaluated source URL, others none.
        func frame(_ file: String?, _ method: String) -> [String: Any] {
            var frame: [String: Any] = ["methodName": method, "lineNumber": 1, "column": 48213]
            if let file { frame["file"] = file }
            return frame
        }

        let widgetThrew: [[String: Any]] = [
            frame(widgetBundle, "render"),
            frame("unknown", "global"),
            frame(nil, "anonymous"),
            frame(widgetBundle, "loadModuleImplementation"),
        ]
        #expect(HotUpdaterJSStackOwner.owner(of: widgetThrew, resolve: resolve) == Self.widget)
        // A path without a scheme, and Hermes' "address at" form.
        #expect(HotUpdaterJSStackOwner.owner(
            of: [frame("address at \(documents)/hot-updater-instances/widget/bundle-store/0199-widget/index.ios.bundle", "f")],
            resolve: resolve
        ) == Self.widget)
        // The framework's embedded bundle the checkout instance handed out.
        #expect(HotUpdaterJSStackOwner.owner(of: [frame(framework.absoluteString, "f")], resolve: resolve) == "checkout")
        // Main's own bundle, or a development server, is main's.
        #expect(HotUpdaterJSStackOwner.owner(
            of: [frame("file://\(documents)/bundle-store/0199-main/index.ios.bundle", "f")],
            resolve: resolve
        ) == Self.main)
        // Frames of two instances, or none with a bundle: nobody's.
        #expect(HotUpdaterJSStackOwner.owner(
            of: [frame(widgetBundle, "f"), frame(framework.absoluteString, "g")],
            resolve: resolve
        ) == nil)
        #expect(HotUpdaterJSStackOwner.owner(of: [frame("unknown", "global"), frame("[native code]", "h")], resolve: resolve) == nil)
        #expect(HotUpdaterJSStackOwner.owner(of: nil, resolve: resolve) == nil)
        #expect(HotUpdaterJSStackOwner.owner(of: NSNull(), resolve: resolve) == nil)
    }

    /// A bundle built elsewhere keeps the path it was compiled at in its
    /// frames, so no instance claims them, and main must not take the fatal.
    @Test
    func aStackInABundleBuiltElsewhereIsNobodys() {
        let documents = "/app/Documents"
        let mainRoots = [documents, "/app/Host.app"]
        let built = "/path/to/build/index.ios.bundle"
        let frames: [[String: Any]] = [
            ["methodName": "render", "lineNumber": 820, "column": 19, "file": built],
            ["methodName": "runApplication", "lineNumber": 24661, "column": 21, "file": built],
        ]
        let resolve: (URL) -> String? = {
            HotUpdaterJSStackOwner.frameOwner(bundleURL: $0, named: nil, mainRoots: mainRoots)
        }

        #expect(HotUpdaterJSStackOwner.owner(of: frames, resolve: resolve) == nil)
        // Main's own storage, the app bundle and a development server are main's.
        for main in [
            URL(fileURLWithPath: "\(documents)/bundle-store/0199-main/index.ios.bundle"),
            URL(fileURLWithPath: "/app/Host.app/main.jsbundle"),
            URL(string: "http://localhost:8081/index.bundle")!,
        ] {
            #expect(resolve(main) == Self.main)
        }
        // A named instance that claims the URL owns it wherever it is.
        #expect(HotUpdaterJSStackOwner.frameOwner(
            bundleURL: URL(fileURLWithPath: built),
            named: Self.widget,
            mainRoots: mainRoots
        ) == Self.widget)
    }

    /// With no owner from its stack either, the fatal is unattributed and
    /// charges the named launch instead of disarming it as main's.
    @Test
    func aStackNobodyOwnsLeavesTheNamedLaunchCharged() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        #expect(process.coordinator.arm(name: Self.widget))
        let frames = [["methodName": "render", "lineNumber": 820, "column": 19, "file": "/path/to/build/index.ios.bundle"]]
        let stackOwner = HotUpdaterJSStackOwner.owner(of: frames, resolve: {
            HotUpdaterJSStackOwner.frameOwner(bundleURL: $0, named: nil, mainRoots: ["/app/Documents"])
        })
        let owner = HotUpdaterRecoveryCoordinator.fatalOwner(
            module: nil,
            stack: stackOwner.map { ($0, nil) },
            claim: nil,
            inference: { nil }
        )
        #expect(owner == nil)

        process.coordinator.chargeFatal(owner: owner?.name)

        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        let next = scene.nextLaunch()
        #expect(next[Self.widget]?.launchedBundleId == "widget-stable")
    }

    @Test
    func aFatalInMainsSelectedFrameworkLeavesTheWidgetUpdatePending() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let coordinator = scene.launch().coordinator
        let framework = "/app/Host.app/Frameworks"
        let bundle = URL(fileURLWithPath: framework + "/Example.framework/main.jsbundle")
        coordinator.startMonitoring(name: Self.main, bundleId: nil, shouldRollback: false, launchURL: bundle)
        #expect(coordinator.arm(name: Self.widget))

        let router = HotUpdaterInstanceRouter()
        func resolve(_ url: URL) -> String? {
            let match = router.match(bundleURL: url, candidates: [Self.widget], documentsPath: scene.documents.path)
            return HotUpdaterJSStackOwner.frameOwner(
                bundleURL: url,
                named: match.name,
                isShared: match == .shared,
                mainRoots: [scene.documents.path, "/app/Host.app"],
                excludedRoots: [framework],
                mainLaunchURL: coordinator.mainLaunchURL
            )
        }
        let stack = HotUpdaterJSStackOwner.ownerAndURL(of: [["file": bundle.path]], resolve: resolve)
        let owner = HotUpdaterRecoveryCoordinator.fatalOwner(
            module: nil, stack: stack.map { ($0.name, $0.bundleURL) },
            claim: coordinator.attributedOwner, inference: coordinator.inferredFatalOwner
        )
        #expect(owner?.name == Self.main)
        coordinator.chargeFatal(owner: owner?.name, runtimeBundleURL: owner?.runtimeBundleURL)
        #expect(scene.nextLaunch()[Self.widget]?.launchedBundleId == "widget-next")

        // A URL handed to both runtimes cannot identify which one failed.
        router.record(launchURL: bundle, name: Self.widget)
        #expect(resolve(bundle) == nil)
    }

    /// A brownfield framework embeds its own `main.jsbundle` inside the app
    /// bundle. Until its named instance records that URL, a crash in it is
    /// nobody's, not main's, so the named launch is still charged. Once the
    /// instance records it, the instance owns it.
    @Test
    func anEmbeddedFrameworkBundleIsNotMains() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        #expect(process.coordinator.arm(name: Self.widget))
        let mainRoots = [scene.documents.path, "/app/Host.app"]
        let excludedRoots = ["/app/Host.app/Frameworks"]
        let embedded = URL(fileURLWithPath: "/app/Host.app/Frameworks/Widget.framework/main.jsbundle")
        let frames = [["methodName": "render", "lineNumber": 820, "column": 19, "file": embedded.path]]
        let router = HotUpdaterInstanceRouter()
        let resolve: (URL) -> String? = {
            HotUpdaterJSStackOwner.frameOwner(
                bundleURL: $0,
                named: router.matchedName(bundleURL: $0, candidates: [Self.widget], documentsPath: scene.documents.path),
                mainRoots: mainRoots,
                excludedRoots: excludedRoots
            )
        }

        // The app's own embedded bundle is still main's.
        #expect(resolve(URL(fileURLWithPath: "/app/Host.app/main.jsbundle")) == Self.main)
        let stackOwner = HotUpdaterJSStackOwner.owner(of: frames, resolve: resolve)
        #expect(stackOwner == nil)
        let owner = HotUpdaterRecoveryCoordinator.fatalOwner(
            module: nil,
            stack: stackOwner.map { ($0, nil) },
            claim: nil,
            inference: { nil }
        )
        #expect(owner == nil)

        process.coordinator.chargeFatal(owner: owner?.name)

        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        #expect(scene.nextLaunch()[Self.widget]?.launchedBundleId == "widget-stable")

        router.record(launchURL: embedded, name: Self.widget)
        #expect(resolve(embedded) == Self.widget)
    }

    /// The owner's URL is the one of the frame that named it: a frame in a
    /// bundle built elsewhere before it must not stand in, or the owner's
    /// current launch looks like an earlier runtime's and nothing rolls back.
    @Test
    func theStackOwnersURLComesFromTheFrameThatNamedIt() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        #expect(process.coordinator.arm(name: Self.widget))
        let widgetURL = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let frames = [
            ["methodName": "render", "lineNumber": 820, "column": 19, "file": "/path/to/build/index.ios.bundle"],
            ["methodName": "render", "lineNumber": 1, "column": 2, "file": widgetURL.absoluteString],
        ]
        let router = HotUpdaterInstanceRouter()
        router.record(launchURL: widgetURL, name: Self.widget)
        let stackOwner = try #require(HotUpdaterJSStackOwner.ownerAndURL(of: frames, resolve: {
            HotUpdaterJSStackOwner.frameOwner(
                bundleURL: $0,
                named: router.matchedName(bundleURL: $0, candidates: [Self.widget], documentsPath: scene.documents.path),
                mainRoots: [scene.documents.path]
            )
        }))
        #expect(stackOwner.name == Self.widget)
        #expect(HotUpdaterInstanceRouter.comparableKey(stackOwner.bundleURL) == HotUpdaterInstanceRouter.comparableKey(widgetURL))

        let owner = try #require(HotUpdaterRecoveryCoordinator.fatalOwner(
            module: nil,
            stack: (stackOwner.name, stackOwner.bundleURL),
            claim: nil,
            inference: { nil }
        ))
        process.coordinator.chargeFatal(owner: owner.name, runtimeBundleURL: owner.runtimeBundleURL)

        #expect(process.sink.attribution != HotUpdaterRecoveryCoordinator.unattributed)
        let next = scene.nextLaunch()
        #expect(next[Self.widget]?.launchedBundleId == "widget-stable")
        #expect(next[Self.main]?.launchedBundleId == "main-next")
    }

    /// A bundle two named instances both handed out, such as one embedded in
    /// a framework they share, is nobody's, even inside the app bundle: it
    /// must not read as main's and roll back a healthy main OTA.
    @Test
    func aBundleSharedByNamedInstancesIsNotMains() {
        let router = HotUpdaterInstanceRouter()
        let documents = "/app/Documents"
        let shared = URL(fileURLWithPath: "/app/Host.app/Frameworks/Shared.framework/main.jsbundle")
        router.record(launchURL: shared, name: Self.widget)
        router.record(launchURL: shared, name: "checkout")
        let candidates = [Self.main, Self.widget, "checkout"]
        let mainRoots = [documents, "/app/Host.app"]

        let match = router.match(bundleURL: shared, candidates: candidates, documentsPath: documents)
        #expect(match == .shared)
        #expect(HotUpdaterJSStackOwner.frameOwner(
            bundleURL: shared,
            named: match.name,
            isShared: match == .shared,
            mainRoots: mainRoots
        ) == nil)
        // Without the claim, the same app bundle file is main's.
        let unclaimed = URL(fileURLWithPath: "/app/Host.app/main.jsbundle")
        let unclaimedMatch = router.match(bundleURL: unclaimed, candidates: candidates, documentsPath: documents)
        #expect(unclaimedMatch == .none)
        #expect(HotUpdaterJSStackOwner.frameOwner(
            bundleURL: unclaimed,
            named: unclaimedMatch.name,
            isShared: unclaimedMatch == .shared,
            mainRoots: mainRoots
        ) == Self.main)
    }

    /// A fatal of another instance can arrive before an earlier fatal's
    /// handler returns. Releasing the earlier claim leaves the later one in
    /// place; releasing the later one starts again every launch either
    /// stopped, the later owner's included.
    /// The later fatal's handler returns first while the earlier fatal is
    /// still forwarded: the earlier one's claim stays published and nothing
    /// starts again until it returns too.
    @Test
    func aLaterClaimReturningFirstLeavesTheEarlierOneInPlace() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        let first = try #require(coordinator.chargeFatal(owner: Self.main))
        let second = try #require(coordinator.chargeFatal(owner: Self.widget))
        #expect(process.sink.attribution == widgetSlot)

        coordinator.clearAttribution(claim: second)
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.mainSlot)
        #expect(coordinator.attributedOwner == Self.main)
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(scene.metadata(Self.main)?.launchInProgress == false)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])

        coordinator.clearAttribution(claim: first)
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        #expect(coordinator.attributedOwner == nil)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
    }

    /// A load failure, then the fatal React Native reports for it: one
    /// crash, one claim, released when the fatal's handler returns.
    @Test
    func aLoadFailuresFatalTakesOverItsClaim() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")

        let loadFailure = try #require(coordinator.chargeLoadFailure(owner: Self.widget))
        #expect(coordinator.attributedOwner == Self.widget)
        let fatal = try #require(coordinator.chargeFatal(owner: Self.widget))
        #expect(fatal == loadFailure)
        #expect(coordinator.activeClaimCount == 1)
        coordinator.clearAttribution(claim: fatal)
        #expect(coordinator.activeClaimCount == 0)
        #expect(coordinator.attributedOwner == nil)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
        // Taken over: the bound no longer applies to it.
        #expect(coordinator.chargeFatal(owner: Self.widget) != loadFailure)
    }

    /// A torn-down runtime of the widget fails to load after its
    /// replacement started, then reports its fatal: one claim, which the
    /// fatal's return releases.
    @Test
    func anEarlierRuntimesLoadFailureFatalTakesOverItsClaim() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        let earlier = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))

        let loadFailure = try #require(coordinator.chargeLoadFailure(owner: Self.widget, runtimeBundleURL: earlier))
        #expect(coordinator.earlierRuntimeClaim == loadFailure)
        #expect(scene.metadata(Self.main)?.launchInProgress == false)
        let fatal = try #require(coordinator.chargeFatal(owner: Self.widget, runtimeBundleURL: earlier))
        #expect(fatal == loadFailure)
        #expect(coordinator.activeClaimCount == 1)

        coordinator.clearAttribution(claim: fatal)
        #expect(coordinator.activeClaimCount == 0)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
        // Another earlier bundle of the widget is another runtime.
        let other = try #require(coordinator.chargeLoadFailure(owner: Self.widget, runtimeBundleURL: earlier))
        let elsewhere = URL(fileURLWithPath: "/tmp/other-widget-bundle/index.ios.bundle")
        #expect(coordinator.chargeFatal(owner: Self.widget, runtimeBundleURL: elsewhere) != other)
    }

    /// An earlier runtime's load failure whose fatal never comes ends when
    /// its instance launches again, like the current launch's would.
    @Test
    func anEarlierRuntimesLoadFailureEndsWhenItsInstanceLaunchesAgain() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        let earlier = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))

        coordinator.chargeLoadFailure(owner: Self.widget, runtimeBundleURL: earlier)
        #expect(coordinator.activeClaimCount == 1)
        coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
        #expect(coordinator.activeClaimCount == 0)
        #expect(coordinator.earlierRuntimeClaim == nil)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
    }

    /// A load failure whose fatal never comes doesn't keep other launches
    /// stopped: its claim ends after the bound, or when the instance
    /// launches again.
    @Test
    func aLoadFailureWithoutItsFatalIsReleased() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        var clock: TimeInterval = 0
        let process = scene.launch(now: { clock })
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")

        coordinator.chargeLoadFailure(owner: Self.widget)
        clock += HotUpdaterRecoveryCoordinator.loadFailureClaimBound - 1
        coordinator.releaseExpiredLoadFailureClaims()
        #expect(coordinator.activeClaimCount == 1)
        #expect(scene.metadata(Self.main)?.launchInProgress == false)
        clock += 1
        coordinator.releaseExpiredLoadFailureClaims()
        #expect(coordinator.activeClaimCount == 0)
        #expect(coordinator.attributedOwner == nil)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)

        coordinator.chargeLoadFailure(owner: Self.widget)
        #expect(coordinator.activeClaimCount == 1)
        coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
        #expect(coordinator.activeClaimCount == 0)
    }

    /// The widget's load failure is waiting for its fatal when main's fatal
    /// claims a crash: the widget's fatal still takes over its own claim.
    @Test
    func aLoadFailuresFatalFindsItsClaimBehindAnotherOne() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let loadFailure = try #require(coordinator.chargeLoadFailure(owner: Self.widget))
        let mainFatal = try #require(coordinator.chargeFatal(owner: Self.main))
        #expect(coordinator.chargeFatal(owner: Self.widget) == loadFailure)
        #expect(coordinator.activeClaimCount == 2)
        coordinator.clearAttribution(claim: loadFailure)
        coordinator.clearAttribution(claim: mainFatal)
        #expect(coordinator.activeClaimCount == 0)
    }

    /// A module-less runtime's fatal with a stack of its own is its own,
    /// even while another runtime's fatal holds a claim; the claim decides
    /// only for a follow-up fatal with nothing of its own to tell.
    @Test
    func aFatalsOwnerComesFromItsModuleThenStackThenClaim() {
        typealias Coordinator = HotUpdaterRecoveryCoordinator
        let stack = Coordinator.fatalOwner(
            module: nil,
            stack: (Self.widget, nil),
            claim: Self.main,
            inference: { "checkout" }
        )
        #expect(stack?.name == Self.widget)
        #expect(stack?.attribution == .stack)
        let module = Coordinator.fatalOwner(
            module: ("checkout", nil),
            stack: (Self.widget, nil),
            claim: Self.main,
            inference: { nil }
        )
        #expect(module?.attribution == .runtimeModule)
        // A stack in main's bundle is main's, even during the widget's claim.
        let mainStack = Coordinator.fatalOwner(
            module: nil,
            stack: (Self.main, nil),
            claim: Self.widget,
            inference: { nil }
        )
        #expect(mainStack?.name == Self.main)
        #expect(mainStack?.attribution == .stack)
        #expect(Coordinator.fatalOwner(module: nil, stack: nil, claim: Self.main, inference: { Self.widget })?.attribution == .claim)
        #expect(Coordinator.fatalOwner(module: nil, stack: nil, claim: nil, inference: { Self.widget })?.attribution == .inference)
        #expect(Coordinator.fatalOwner(module: nil, stack: nil, claim: nil, inference: { nil }) == nil)
    }

    /// A fatal handler that blocks without ending the process: its claim is
    /// released after the fail-safe, the way a returning handler would.
    @Test
    func aClaimWhoseHandlerNeverReturnsIsReleasedByTheFailSafe() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        var clock: TimeInterval = 0
        let process = scene.launch(now: { clock })
        let coordinator = process.coordinator
        var scheduled = 0
        coordinator.onClaimStarted = { scheduled += 1 }
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        coordinator.chargeFatal(owner: Self.main)
        clock += 30
        coordinator.chargeFatal(owner: Self.widget)
        #expect(scheduled == 2)

        clock += HotUpdaterRecoveryCoordinator.claimFailSafe - 31
        coordinator.releaseStaleClaims()
        #expect(coordinator.activeClaimCount == 2)
        clock += 1
        // Main's is stale: the widget's stays published, nothing starts again.
        coordinator.releaseStaleClaims()
        #expect(coordinator.activeClaimCount == 1)
        #expect(process.sink.attribution == widgetSlot)
        #expect(scene.metadata(Self.main)?.launchInProgress == false)

        clock += 30
        coordinator.releaseStaleClaims()
        #expect(coordinator.activeClaimCount == 0)
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
    }

    @Test
    func overlappingClaimsReleaseTogetherWithTheLatest() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        let first = try #require(coordinator.chargeFatal(owner: Self.main))
        // Main's fatal stopped the widget's launch; then the widget throws.
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        let second = try #require(coordinator.chargeFatal(owner: Self.widget))
        #expect(scene.metadata(Self.main)?.launchInProgress == false)

        // Main's handler returns first: the widget's crash is still its own.
        coordinator.clearAttribution(claim: first)
        #expect(process.sink.attribution == widgetSlot)
        #expect(coordinator.attributedOwner == Self.widget)
        #expect(scene.metadata(Self.main)?.launchInProgress == false)

        coordinator.clearAttribution(claim: second)
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true, widgetSlot: true])
    }

    /// A named runtime can render before its module exists, so content
    /// nothing claims is held while a named launch's runtime is unresolved,
    /// instead of verifying main.
    @Test
    func contentNoRuntimeClaimsWaitsForTheNamedRuntimes() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let mainView = NSObject()
        let widgetView = NSObject()
        var owners: [ObjectIdentifier: String] = [:]
        let owner: (AnyObject) -> String? = { owners[ObjectIdentifier($0)] }

        // The widget renders before its module exists, then main does.
        #expect(coordinator.holdUnclaimedContent(widgetView))
        #expect(coordinator.holdUnclaimedContent(mainView))
        #expect(scene.metadata(Self.main)?.verificationPending == true)
        #expect(scene.metadata(Self.widget)?.verificationPending == true)

        // The widget's module appears: its content verifies it, and the rest
        // is main's once no named runtime is left unresolved.
        coordinator.runtimeResolved(name: Self.widget)
        owners[ObjectIdentifier(widgetView)] = Self.widget
        let verified = coordinator.releaseHeldContent(owner: owner)
        #expect(Set(verified.map(\.launch.name)) == [Self.main, Self.widget])
        #expect(scene.metadata(Self.widget)?.verificationPending == false)
        #expect(scene.metadata(Self.main)?.verificationPending == false)
        // Its surface start, resolved after, no longer starts the launch.
        #expect(!coordinator.arm(name: Self.widget))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(coordinator.releaseHeldContent(owner: owner).isEmpty)
    }

    @Test
    func heldContentFallsToMainWhenTheNamedLaunchStopsWaiting() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let view = NSObject()

        #expect(coordinator.holdUnclaimedContent(view))
        // Nothing resolved yet: still held.
        #expect(coordinator.releaseHeldContent(owner: { _ in nil }).isEmpty)
        #expect(scene.metadata(Self.main)?.verificationPending == true)

        // The widget's bundle failed to load: it waits for no content.
        coordinator.stopAwaitingContent(name: Self.widget)
        #expect(coordinator.releaseHeldContent(owner: { _ in nil }).map(\.launch.name) == [Self.main])
        #expect(scene.metadata(Self.main)?.verificationPending == false)
        // Now nothing waits for a runtime: content nobody claims is main's at once.
        #expect(!coordinator.holdUnclaimedContent(NSObject()))
    }

    /// A named runtime whose JavaScript never loads Hot Updater never
    /// resolves: main's content waits for it only so long.
    @Test
    func heldContentIsMainsAfterTheBoundAndStillVerifiesALateNamedRuntime() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        var clock: TimeInterval = 100
        let process = scene.launch(now: { clock })
        let coordinator = process.coordinator
        let mainView = NSObject()
        let widgetView = NSObject()
        var owners: [ObjectIdentifier: String] = [:]
        let owner: (AnyObject) -> String? = { owners[ObjectIdentifier($0)] }

        #expect(coordinator.holdUnclaimedContent(widgetView))
        clock += 2
        #expect(coordinator.holdUnclaimedContent(mainView))
        clock += HotUpdaterRecoveryCoordinator.heldContentBound - 1
        // The widget's content has waited the bound, main's not yet: main is
        // verified once, by the first.
        #expect(coordinator.releaseHeldContent(owner: owner).map(\.launch.name) == [Self.main])
        #expect(scene.metadata(Self.main)?.verificationPending == false)
        #expect(scene.metadata(Self.widget)?.verificationPending == true)
        clock += 2
        #expect(coordinator.releaseHeldContent(owner: owner).isEmpty)

        // The widget's module appears late: the content it showed verifies it,
        // and its surface start then doesn't start the launch.
        coordinator.runtimeResolved(name: Self.widget)
        owners[ObjectIdentifier(widgetView)] = Self.widget
        #expect(coordinator.releaseHeldContent(owner: owner).map(\.launch.name) == [Self.widget])
        #expect(scene.metadata(Self.widget)?.verificationPending == false)
        #expect(!coordinator.arm(name: Self.widget))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
    }

    /// Callbacks posted to the main queue, scheduled checks, and launches on
    /// other threads interleave: whatever was scheduled for one launch never
    /// acts on a later one.
    @Test
    func callbacksOfAnEarlierLaunchNeverActOnALaterOne() throws {
        let coordinator = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        for name in [Self.main, Self.widget] {
            coordinator.register(name: name, markerURL: URL(fileURLWithPath: "/tmp/\(name).json"), storage: NoStorage())
        }
        let mainFirst = coordinator.startMonitoring(name: Self.main, bundleId: "m", shouldRollback: true)
        let widgetFirst = coordinator.startMonitoring(name: Self.widget, bundleId: "w", shouldRollback: true)
        #expect(coordinator.generations() == [Self.main: mainFirst, Self.widget: widgetFirst])

        // Main's recovery reload, in a process with only main: the reload of
        // its first launch is requested, then a second launch requests its own.
        let mainOnly = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        mainOnly.register(name: Self.main, markerURL: URL(fileURLWithPath: "/tmp/main-only.json"), storage: NoStorage())
        let reloadFirst = mainOnly.startMonitoring(name: Self.main, bundleId: "m", shouldRollback: true)
        #expect(mainOnly.requestRecovery(name: Self.main) != .notNeeded)
        let reloadSecond = mainOnly.startMonitoring(name: Self.main, bundleId: "m", shouldRollback: true)
        #expect(mainOnly.requestRecovery(name: Self.main) == .requested(generation: reloadSecond, bundleId: "m"))
        // The first reload's failure arrives late: the second's request stays.
        mainOnly.recoveryReloadFailed(name: Self.main, generation: reloadFirst)
        #expect(mainOnly.requestRecovery(name: Self.main) == .alreadyRequested)
        // Its own failure lets it request again.
        mainOnly.recoveryReloadFailed(name: Self.main, generation: reloadSecond)
        #expect(mainOnly.requestRecovery(name: Self.main) == .requested(generation: reloadSecond, bundleId: "m"))

        // The widget launches again on another thread.
        let widgetSecond = coordinator.startMonitoring(name: Self.widget, bundleId: "w", shouldRollback: true)
        // A view of its first launch, a load failure of it, and its content
        // reach the main queue late.
        #expect(!coordinator.arm(name: Self.widget, generation: widgetFirst))
        coordinator.stopAwaitingContent(name: Self.widget, generation: widgetFirst)
        #expect(coordinator.awaitingContentGeneration(name: Self.widget) == widgetSecond)
        #expect(coordinator.contentAppeared(owner: Self.widget, generation: widgetFirst) == nil)
        // The grace period of the first launch ends: the second is still watched.
        coordinator.finishMonitoring(name: Self.widget, generation: widgetFirst)
        #expect(coordinator.awaitingContentGeneration(name: Self.widget) == widgetSecond)

        #expect(coordinator.arm(name: Self.widget, generation: widgetSecond))
        #expect(coordinator.contentAppeared(owner: Self.widget, generation: widgetSecond)?.generation == widgetSecond)
    }

    /// Main-queue work queued for launch N runs after launch N+1's: it does
    /// nothing, so N+1's foreground observers stay.
    @Test
    func workQueuedForAnEarlierLaunchRunsAfterALaterOnesAsNothing() {
        var latest = HotUpdaterLatestGeneration()
        let newer = latest.admit(2)
        let stale = latest.admit(1)
        let again = latest.admit(2)
        let next = latest.admit(3)
        #expect(newer)
        #expect(!stale)
        #expect(again)
        #expect(next)
        #expect(latest.latest == 3)
    }

    @Test
    func heldContentNeverVerifiesALaterLaunch() throws {
        var clock: TimeInterval = 0
        let coordinator = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink(), now: { clock })
        for name in [Self.main, Self.widget, "checkout"] {
            coordinator.register(name: name, markerURL: URL(fileURLWithPath: "/tmp/\(name).json"), storage: NoStorage())
            coordinator.startMonitoring(name: name, bundleId: nil, shouldRollback: true)
        }
        let mainView = NSObject()
        let widgetView = NSObject()
        #expect(coordinator.holdUnclaimedContent(mainView))
        #expect(coordinator.holdUnclaimedContent(widgetView))

        // Both launch again before the content is credited.
        let mainSecond = coordinator.startMonitoring(name: Self.main, bundleId: nil, shouldRollback: true)
        let widgetSecond = coordinator.startMonitoring(name: Self.widget, bundleId: nil, shouldRollback: true)
        clock += HotUpdaterRecoveryCoordinator.heldContentBound
        coordinator.runtimeResolved(name: Self.widget)
        let verified = coordinator.releaseHeldContent(owner: { $0 === widgetView ? Self.widget : nil })
        #expect(verified.isEmpty)
        #expect(coordinator.awaitingContentGeneration(name: Self.main) == mainSecond)
        #expect(coordinator.awaitingContentGeneration(name: Self.widget) == widgetSecond)
    }

    @Test
    func aSurfaceKeepsTheLaunchItStartedIn() {
        let pending = HotUpdaterPendingSurfaceStarts()
        let surface = NSObject()
        pending.add(surface, inForeground: true, generations: [Self.main: 1, Self.widget: 3])
        let resolved = pending.resolve { _ in Self.widget }
        #expect(resolved.map(\.generation) == [3])
        let other = NSObject()
        pending.add(other, inForeground: true, generations: [Self.main: 1])
        #expect(pending.resolve { _ in Self.widget }.map(\.generation) == [nil])
    }

    /// A load failure no runtime claims, while a named runtime that has no
    /// module may be the one that failed, starts no recovery of main: the
    /// fatal that follows charges every launch that may have failed.
    @Test
    func anUnclaimedLoadFailureIsLeftToItsFatalWhileANamedRuntimeIsUnknown() throws {
        let mainOnly = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        mainOnly.register(name: Self.main, markerURL: URL(fileURLWithPath: "/tmp/m.json"), storage: NoStorage())
        mainOnly.startMonitoring(name: Self.main, bundleId: nil, shouldRollback: true)
        #expect(!mainOnly.deferUnclaimedLoadFailure())
        #expect(!mainOnly.takeDeferredLoadFailure())

        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        #expect(coordinator.deferUnclaimedLoadFailure())
        #expect(coordinator.takeDeferredLoadFailure())
        #expect(!coordinator.takeDeferredLoadFailure())
        // Two runtimes fail close together: each unclaimed fatal takes one.
        #expect(coordinator.deferUnclaimedLoadFailure())
        #expect(coordinator.deferUnclaimedLoadFailure())
        #expect(coordinator.takeDeferredLoadFailure())
        #expect(coordinator.takeDeferredLoadFailure())
        #expect(!coordinator.takeDeferredLoadFailure())

        // The widget's view hasn't shown, yet its bundle may be the one.
        #expect(coordinator.launch(named: Self.widget)?.isArmed == false)
        coordinator.chargeUnclaimedLoadFailure()
        let next = scene.nextLaunch()
        #expect(next[Self.widget]?.launchedBundleId == "widget-stable")
        #expect(next[Self.main]?.launchedBundleId == "main-stable")
    }

    /// The fatal after a deferred load failure may be attributed by its
    /// stack: it takes the deferral, so a later unrelated fatal doesn't.
    /// A fatal of a runtime with a module, or of a claimed crash, never does.
    @Test
    func onlyAFatalOfAModulelessRuntimeTakesADeferredLoadFailure() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator

        #expect(coordinator.deferUnclaimedLoadFailure())
        #expect(coordinator.takeDeferredLoadFailure(for: .runtimeModule, owner: Self.widget) == nil)
        #expect(coordinator.takeDeferredLoadFailure(for: .claim, owner: Self.widget) == nil)
        #expect(coordinator.takeDeferredLoadFailure(for: .stack, owner: Self.widget) != nil)
        // Taken: the next unattributed fatal is an ordinary one.
        #expect(coordinator.takeDeferredLoadFailure(for: .none) == nil)

        #expect(coordinator.deferUnclaimedLoadFailure())
        #expect(coordinator.takeDeferredLoadFailure(for: .inference, owner: Self.widget) != nil)
        #expect(coordinator.deferUnclaimedLoadFailure())
        // While an earlier runtime's claim accounts for an unattributed fatal.
        let claim = try #require(coordinator.chargeFatal(
            owner: Self.widget,
            runtimeBundleURL: scene.launchURL(Self.widget, bundleId: "widget-stable")
        ))
        #expect(coordinator.takeDeferredLoadFailure(for: .none) == nil)
        coordinator.clearAttribution(claim: claim)
        #expect(coordinator.takeDeferredLoadFailure(for: .none) != nil)
    }

    /// A deferred load failure belongs to the launches that could have
    /// failed when it was reported: a runtime started since then neither
    /// takes it with its own fatal nor is charged for it.
    @Test
    func aDeferredLoadFailureKeepsTheLaunchesItWasReportedFor() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        _ = coordinator.contentAppeared(owner: nil)
        #expect(coordinator.deferUnclaimedLoadFailure())

        // Checkout starts after the load failure and throws, by its stack.
        let checkoutMarker = scene.documents.appendingPathComponent("checkout-marker.json")
        coordinator.register(name: "checkout", markerURL: checkoutMarker, storage: NoStorage())
        coordinator.startMonitoring(name: "checkout", bundleId: "checkout-next", shouldRollback: true)
        #expect(coordinator.takeDeferredLoadFailure(for: .stack, owner: "checkout") == nil)

        // The widget's fatal, unattributed, takes it and charges only the widget.
        let deferred = try #require(coordinator.takeDeferredLoadFailure(for: .none))
        #expect(deferred.possibleOwners.keys.sorted() == [Self.widget])
        let claim = coordinator.chargeUnclaimedLoadFailure(deferred)
        #expect(!FileManager.default.fileExists(atPath: checkoutMarker.path))
        #expect(HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.widget))?.shouldRollback == true)
        coordinator.clearAttribution(claim: claim)
    }

    /// An unclaimed load failure's fatal is forwarded while the widget,
    /// whose runtime is known, is armed: a native crash or exception it
    /// causes writes only the possible owners' markers, never the widget's.
    @Test
    func anUnclaimedLoadFailureChargesOnlyItsPossibleOwnersWhileForwarded() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let checkoutMarker = scene.documents.appendingPathComponent("checkout-marker.json")
        coordinator.register(name: "checkout", markerURL: checkoutMarker, storage: NoStorage())
        coordinator.startMonitoring(name: "checkout", bundleId: "checkout-next", shouldRollback: true)
        _ = coordinator.contentAppeared(owner: nil)
        coordinator.runtimeResolved(name: Self.widget)
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        let claim = coordinator.chargeUnclaimedLoadFailure()
        let checkoutSlot = try #require(coordinator.launch(named: "checkout")?.slot)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: false, checkoutSlot: true])
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        coordinator.chargeUncaughtException()
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        #expect(HotUpdaterCrashMarker.consume(at: checkoutMarker)?.shouldRollback == true)

        coordinator.clearAttribution(claim: claim)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
        #expect(markers(coordinator)[widgetSlot] == true)
    }

    /// A deferred load failure whose fatal never comes (a development
    /// build shows the error instead) doesn't turn a later, unrelated fatal
    /// into a load failure.
    @Test
    func aDeferredLoadFailureExpires() throws {
        // After the bound.
        do {
            let scene = try Scene()
            defer { scene.cleanUp() }
            var clock: TimeInterval = 0
            let process = scene.launch(now: { clock })
            #expect(process.coordinator.deferUnclaimedLoadFailure())
            clock += HotUpdaterRecoveryCoordinator.loadFailureClaimBound - 1
            #expect(process.coordinator.takeDeferredLoadFailure())
            #expect(process.coordinator.deferUnclaimedLoadFailure())
            clock += HotUpdaterRecoveryCoordinator.loadFailureClaimBound
            #expect(!process.coordinator.takeDeferredLoadFailure())
        }
        // Once the launch it was deferred for is known not to have failed.
        for settle in [
            { (coordinator: HotUpdaterRecoveryCoordinator) in coordinator.runtimeResolved(name: Self.widget) },
            { (coordinator: HotUpdaterRecoveryCoordinator) in _ = coordinator.contentAppeared(owner: Self.widget) },
            { (coordinator: HotUpdaterRecoveryCoordinator) in
                coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
            },
        ] {
            let scene = try Scene()
            defer { scene.cleanUp() }
            let process = scene.launch()
            // Main has shown content: only the widget could have failed.
            _ = process.coordinator.contentAppeared(owner: nil)
            #expect(process.coordinator.deferUnclaimedLoadFailure())
            settle(process.coordinator)
            #expect(!process.coordinator.takeDeferredLoadFailure())
        }
    }

    /// Deferred for main and the widget, whose runtime then resolves: main
    /// may still be the one that failed, so the record stays, and its fatal
    /// charges main alone.
    @Test
    func aDeferredLoadFailureBecomesMainsWhenTheNamedRuntimesSettle() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        #expect(coordinator.arm(name: Self.widget))
        #expect(coordinator.deferUnclaimedLoadFailure())
        coordinator.runtimeResolved(name: Self.widget)

        let deferred = try #require(coordinator.takeDeferredLoadFailure(for: .none))
        let claim = coordinator.chargeUnclaimedLoadFailure(deferred)
        #expect(HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.main))?.shouldRollback == true)
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        // The widget's armed launch is held while the fatal is forwarded.
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        coordinator.clearAttribution(claim: claim)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
    }

    @Test
    func aLoadFailureIsMainsOnceEveryNamedRuntimeIsKnown() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        process.coordinator.runtimeResolved(name: Self.widget)
        #expect(!process.coordinator.deferUnclaimedLoadFailure())
        // A named launch that showed content is known too.
        let other = try Scene()
        defer { other.cleanUp() }
        let second = other.launch()
        _ = second.coordinator.contentAppeared(owner: Self.widget)
        #expect(!second.coordinator.deferUnclaimedLoadFailure())
    }

    /// A runtime of an earlier launch of the widget, still being torn down
    /// after a later launch started, reports an error: it is no current
    /// launch's, and none is charged.
    @Test
    func anErrorOfAnEarlierRuntimeChargesNoCurrentLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        process.storages[Self.main]?.markLaunchStarted(bundleId: "main-next")
        #expect(coordinator.arm(name: Self.widget))
        let current = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let earlier = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))

        #expect(coordinator.isCurrentRuntime(name: Self.widget, runtimeBundleURL: current))
        // Compared as the router does: the same file through /private.
        #expect(coordinator.isCurrentRuntime(
            name: Self.widget,
            runtimeBundleURL: URL(fileURLWithPath: current.resolvingSymlinksInPath().path)
        ))
        #expect(!coordinator.isCurrentRuntime(name: Self.widget, runtimeBundleURL: earlier))
        #expect(coordinator.isCurrentRuntime(name: Self.widget, runtimeBundleURL: nil))
        #expect(coordinator.isCurrentRuntime(name: Self.main, runtimeBundleURL: earlier))

        let claim = try #require(coordinator.chargeFatal(owner: Self.widget, runtimeBundleURL: earlier))
        #expect(coordinator.earlierRuntimeClaim == claim)
        #expect(coordinator.attributedOwner == nil)
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.attributedWithoutSlot)
        #expect(markers(coordinator).isEmpty)
        // The exception the forwarded fatal raises charges nobody either.
        coordinator.chargeUncaughtException()
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
        // Neither started launch is left for the unfinished-launch rule.
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(scene.metadata(Self.main)?.launchInProgress == false)

        let next = scene.nextLaunch()
        #expect(next[Self.widget]?.launchedBundleId == "widget-next")
        #expect(next[Self.main]?.launchedBundleId == "main-next")
        #expect(scene.crashHistory(Self.widget).bundles.isEmpty)
        #expect(scene.crashHistory(Self.widget).interruptedLaunch == nil)

        // If the process lives on, both start again.
        coordinator.clearAttribution(claim: claim)
        #expect(coordinator.earlierRuntimeClaim == nil)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
    }

    /// A module of an earlier runtime of the widget resolves late: the
    /// current launch's runtime is still unknown, so content nothing claims
    /// is still held for it and an unclaimed load failure still deferred.
    @Test
    func aModuleOfAnEarlierRuntimeDoesNotResolveTheCurrentLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let current = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let earlier = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))

        coordinator.runtimeResolved(name: Self.widget, runtimeBundleURL: earlier)
        #expect(coordinator.holdUnclaimedContent(NSObject()))
        #expect(coordinator.deferUnclaimedLoadFailure())
        _ = coordinator.takeDeferredLoadFailure()

        coordinator.runtimeResolved(name: Self.widget, runtimeBundleURL: current)
        #expect(!coordinator.holdUnclaimedContent(NSObject()))
        #expect(!coordinator.deferUnclaimedLoadFailure())
    }

    /// Main's foreground mark goes through crash recovery once its launch is
    /// registered: a named fatal's claim holds it, and its release starts it.
    @Test
    func mainsForegroundMarkWaitsForAnotherInstancesClaim() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let generation = try #require(coordinator.generations()[Self.main])

        let claim = try #require(coordinator.chargeFatal(owner: Self.widget))
        // The foreground mark queued before the widget's fatal runs now.
        #expect(!coordinator.markMainLaunchStarted(generation: generation))
        #expect(scene.metadata(Self.main)?.launchInProgress == false)
        // The process ends: main's healthy launch is selected again.
        #expect(scene.nextLaunch()[Self.main]?.launchedBundleId == "main-next")
        #expect(scene.crashHistory(Self.main).interruptedLaunch == nil)

        // In a process that lives on, it starts when the claim is released.
        coordinator.clearAttribution(claim: claim)
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
    }

    @Test
    func mainsForegroundMarkStartsOnlyItsOwnUnverifiedLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let first = try #require(coordinator.generations()[Self.main])

        // As before in an app with only main: marked once it is in the foreground.
        #expect(coordinator.markMainLaunchStarted(generation: first))
        #expect(scene.metadata(Self.main)?.launchInProgress == true)
        #expect(!coordinator.markMainLaunchStarted(generation: first))

        // A mark of an earlier launch, or after first content, does nothing.
        let second = coordinator.startMonitoring(name: Self.main, bundleId: "main-next", shouldRollback: true)
        process.storages[Self.main]?.clearLaunchStarted(bundleId: "main-next")
        #expect(!coordinator.markMainLaunchStarted(generation: first))
        _ = coordinator.contentAppeared(owner: nil)
        #expect(!coordinator.markMainLaunchStarted(generation: second))
    }

    /// A view of the widget shown while main's fatal is on its way starts
    /// its launch only once that claim is released.
    @Test
    func aViewShownDuringAnotherInstancesClaimStartsItsLaunchOnRelease() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let claim = try #require(coordinator.chargeFatal(owner: Self.main))
        #expect(!coordinator.arm(name: Self.widget))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        coordinator.clearAttribution(claim: claim)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)
        #expect(markers(coordinator)[widgetSlot] == true)
    }

    /// A named launch that begins after main's fatal claimed the crash, but
    /// before the process ends, starts disarmed and joins what the claim
    /// stopped.
    @Test
    func aLaunchThatBeginsDuringAnotherInstancesClaimStartsOnlyOnRelease() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let claim = try #require(coordinator.chargeFatal(owner: Self.main))

        let generation = coordinator.startMonitoring(
            name: Self.widget,
            bundleId: "widget-next",
            shouldRollback: true,
            launchURL: scene.launchURL(Self.widget, bundleId: "widget-next")
        )
        #expect(!coordinator.arm(name: Self.widget, generation: generation))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])
        #expect(scene.nextLaunch()[Self.widget]?.launchedBundleId == "widget-next")

        coordinator.clearAttribution(claim: claim)
        #expect(scene.metadata(Self.widget)?.launchInProgress == true)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
    }

    /// The widget's fatal claimed the crash, and its host starts a new
    /// launch before the process ends: that launch is not the claim's, so it
    /// is held like any other and never stands in for the crashed one.
    @Test
    func aLaterLaunchOfTheClaimedInstanceIsHeldUntilRelease() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)
        let claim = try #require(coordinator.chargeFatal(owner: Self.widget))
        #expect(process.sink.attribution == widgetSlot)
        try FileManager.default.removeItem(at: scene.markerURL(Self.widget))

        let replacement = coordinator.startMonitoring(
            name: Self.widget,
            bundleId: "widget-next",
            shouldRollback: true,
            launchURL: scene.launchURL(Self.widget, bundleId: "widget-next")
        )
        // The native crash the claimed fatal causes writes no slot now.
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.attributedWithoutSlot)
        #expect(!coordinator.arm(name: Self.widget, generation: replacement))
        #expect(coordinator.launch(named: Self.widget)?.isArmed == false)
        // Its exception, or the fatal going on, doesn't charge the new launch.
        coordinator.chargeUncaughtException()
        coordinator.chargeFatal(owner: Self.widget)
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))

        coordinator.clearAttribution(claim: claim)
        #expect(coordinator.earlierRuntimeClaim != nil)
        coordinator.clearAttribution(claim: try #require(coordinator.earlierRuntimeClaim))
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
    }

    /// While the widget's host is torn down and recreated, a surface of the
    /// earlier runtime starts or shows content after the replacement launch
    /// began: it neither starts nor verifies the replacement, nor main.
    @Test
    func viewsOfAnEarlierRuntimeNeitherStartNorVerifyTheCurrentLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        var clock: TimeInterval = 0
        let process = scene.launch(now: { clock })
        let coordinator = process.coordinator
        let current = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let earlier = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))
        let generation = try #require(coordinator.generations()[Self.widget])

        #expect(!coordinator.arm(name: Self.widget, generation: generation, runtimeBundleURL: earlier))
        #expect(scene.metadata(Self.widget)?.launchInProgress == false)
        #expect(coordinator.contentAppeared(owner: Self.widget, runtimeBundleURL: earlier) == nil)
        #expect(scene.metadata(Self.widget)?.verificationPending == true)
        #expect(scene.metadata(Self.main)?.verificationPending == true)

        // Held content that turns out to be the earlier runtime's is dropped.
        let earlierView = NSObject()
        #expect(coordinator.holdUnclaimedContent(earlierView))
        coordinator.runtimeResolved(name: Self.widget, runtimeBundleURL: current)
        clock += HotUpdaterRecoveryCoordinator.heldContentBound
        #expect(coordinator.releaseHeldContent(
            owner: { $0 === earlierView ? Self.widget : nil },
            runtimeBundleURL: { _ in earlier }
        ).isEmpty)
        #expect(scene.metadata(Self.widget)?.verificationPending == true)

        // The current runtime's views do.
        #expect(coordinator.arm(name: Self.widget, generation: generation, runtimeBundleURL: current))
        #expect(coordinator.contentAppeared(owner: Self.widget, runtimeBundleURL: current) != nil)
        #expect(scene.metadata(Self.widget)?.verificationPending == false)
    }

    /// Once the widget's launch is no longer watched, its runtime's later
    /// content, or an earlier runtime's, is still the widget's: it never
    /// verifies main.
    @Test
    func contentOfANamedRuntimeNeverVerifiesMainAfterItsMonitoringEnded() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let verified = try #require(coordinator.contentAppeared(owner: Self.widget))
        coordinator.finishMonitoring(name: Self.widget, generation: verified.generation)

        #expect(coordinator.contentAppeared(owner: Self.widget) == nil)
        let earlier = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))
        #expect(coordinator.contentAppeared(owner: Self.widget, runtimeBundleURL: earlier) == nil)
        #expect(scene.metadata(Self.main)?.verificationPending == true)
        // Unclaimed content, with every named runtime known, is main's.
        #expect(!coordinator.holdUnclaimedContent(NSObject()))
        #expect(coordinator.contentAppeared(owner: nil)?.launch.name == Self.main)
    }

    /// The widget's fatal returns (a development build) and its host starts
    /// it again in the same process: its launch is prepared anew, consumes
    /// its marker, and rolls back.
    @Test
    func aNamedFatalTheProcessSurvivesRollsBackItsNextLaunchInProcess() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        var invalidated: [String] = []
        coordinator.onRollbackCharged = { invalidated.append($0) }

        let claim = try #require(coordinator.chargeFatal(owner: Self.widget))
        #expect(invalidated == [Self.widget])
        coordinator.clearAttribution(claim: claim)

        // The same storage the widget's impl keeps prepares its next launch.
        let widget = try #require(process.storages[Self.widget])
        let relaunch = widget.prepareLaunch(
            bundle: namedTestBundle,
            pendingRecovery: HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.widget))
        )
        #expect(relaunch.launchedBundleId == "widget-stable")
        #expect(widget.getCrashHistory().contains("widget-next"))
    }

    /// Main recovers in-process from a fatal no runtime claims, and the
    /// charge leaves the unverified widget a marker: the widget's next
    /// launch in this process is prepared anew too, and every other path
    /// that marks a named launch reports it the same way.
    @Test
    func everyNamedRollbackMarkerPreparesItsLaunchAgain() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        var invalidated: [String] = []
        coordinator.onRollbackCharged = { invalidated.append($0) }
        #expect(coordinator.arm(name: Self.widget))

        coordinator.chargeUnverifiedNamedLaunches()
        #expect(invalidated == [Self.widget])
        let widget = try #require(process.storages[Self.widget])
        #expect(widget.prepareLaunch(
            bundle: namedTestBundle,
            pendingRecovery: HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.widget))
        ).launchedBundleId == "widget-stable")

        // The other charges: an unattributed fatal, an uncaught exception, an
        // unclaimed load failure.
        for charge in [
            { coordinator.chargeFatal(owner: nil) as Int? },
            { coordinator.chargeUncaughtException(); return nil },
            { coordinator.chargeUnclaimedLoadFailure(); return nil },
        ] as [() -> Int?] {
            invalidated = []
            coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
            #expect(coordinator.arm(name: Self.widget))
            _ = charge()
            // Main's pending launch is charged too, beside a named instance.
            #expect(Set(invalidated) == [Self.main, Self.widget])
        }
    }

    /// A rollback marked while a launch is being prepared, or after, makes
    /// the prepared selection stale, whatever the order.
    @Test
    func aRollbackMarkedDuringOrAfterPreparationPreparesTheLaunchAgain() {
        let epoch = HotUpdaterLaunchEpoch()
        // Prepared, then a rollback is marked.
        let prepared = epoch.current
        #expect(epoch.isCurrent(prepared))
        epoch.invalidate()
        #expect(!epoch.isCurrent(prepared))
        // A preparation that started before the rollback and publishes after.
        let started = epoch.current
        epoch.invalidate()
        let published = started
        #expect(!epoch.isCurrent(published))
        // Prepared again after it: current.
        let again = epoch.current
        #expect(epoch.isCurrent(again))
    }

    /// The widget's own fatal marks a rollback while its next launch is
    /// being prepared, after the marker was read: the preparation runs
    /// again, consumes the marker, and hands out the rolled-back bundle.
    @Test
    func aRollbackMarkedDuringPreparationIsPreparedAgainBeforeReturning() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        _ = scene.launch()
        let widget = scene.makeStorage(Self.widget)
        let epoch = HotUpdaterLaunchEpoch()
        var attempts = 0
        let prepared = epoch.prepareCurrent { () -> LaunchSelection in
            attempts += 1
            let pending = HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.widget))
            let selection = widget.prepareLaunch(bundle: namedTestBundle, pendingRecovery: pending)
            if attempts == 1 {
                // The fatal lands now: marker, then invalidation.
                HotUpdaterCrashMarker.write(bundleId: "widget-next", shouldRollback: true, to: scene.markerURL(Self.widget))
                epoch.invalidate()
            }
            return selection
        }
        #expect(attempts == 2)
        #expect(prepared.value.launchedBundleId == "widget-stable")
        #expect(epoch.isCurrent(prepared.epoch))

        // The running launch's fatal lands after the selection, before its
        // monitoring is replaced: still prepared again, and rolled back.
        let replaced = try Scene()
        defer { replaced.cleanUp() }
        let replacedProcess = replaced.launch()
        let replacedWidget = replaced.makeStorage(Self.widget)
        var monitoringStarts = 0
        let monitored = epoch.prepareCurrent(
            prepare: { () -> LaunchSelection in
                let pending = HotUpdaterCrashMarker.consume(at: replaced.markerURL(Self.widget))
                return replacedWidget.prepareLaunch(bundle: namedTestBundle, pendingRecovery: pending)
            },
            startMonitoring: { selection -> Int in
                if monitoringStarts == 0 {
                    // The running launch's fatal, before monitoring replaces it.
                    HotUpdaterCrashMarker.write(
                        bundleId: "widget-next",
                        shouldRollback: true,
                        to: replaced.markerURL(Self.widget)
                    )
                    epoch.invalidate()
                }
                monitoringStarts += 1
                return replacedProcess.coordinator.startMonitoring(
                    name: Self.widget,
                    bundleId: selection.launchedBundleId,
                    shouldRollback: selection.shouldRollbackOnCrash
                )
            }
        )
        #expect(monitoringStarts == 2)
        #expect(monitored.value.launchedBundleId == "widget-stable")
        #expect(monitored.monitoring == replacedProcess.coordinator.generations()[Self.widget])
        #expect(replacedProcess.coordinator.launch(named: Self.widget)?.bundleId == "widget-stable")

        // A rollback marked on every attempt: bounded, and left stale.
        let always = epoch.prepareCurrent(maxAttempts: 3) { () -> Int in
            epoch.invalidate()
            return 0
        }
        #expect(!epoch.isCurrent(always.epoch))
    }

    @Test
    func onlyANamedLaunchThatWouldRollBackIsPreparedAgain() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        var invalidated: [String] = []
        coordinator.onRollbackCharged = { invalidated.append($0) }

        // An earlier runtime's error charges no launch.
        coordinator.chargeFatal(
            owner: Self.widget,
            runtimeBundleURL: scene.launchURL(Self.widget, bundleId: "widget-stable")
        )
        // A verified launch has nothing to roll back.
        _ = coordinator.contentAppeared(owner: Self.widget)
        coordinator.chargeFatal(owner: Self.widget)
        #expect(invalidated.isEmpty)
    }

    /// A native crash while the owner's marker file is written must charge
    /// the owner alone: by the time the file is written, its slot asks for
    /// rollback and the crash is already published as its, so no other
    /// armed slot writes.
    @Test
    func anAttributedFatalPublishesItsSlotAndAttributionBeforeItsMarker() throws {
        for armed in [false, true] {
            let scene = try Scene()
            defer { scene.cleanUp() }
            let process = scene.launch()
            let coordinator = process.coordinator
            if armed {
                #expect(coordinator.arm(name: Self.widget))
            }
            var markerAtAttribution: Bool?
            var slotAtAttribution: Bool?
            process.sink.onAttribute = { slot in
                markerAtAttribution = FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path)
                slotAtAttribution = slot >= 0 ? process.sink.flags[slot] : nil
            }
            coordinator.chargeFatal(owner: Self.widget)
            // Armed or not, its slot asks for rollback when the attribution
            // is published, and the marker file comes after.
            #expect(slotAtAttribution == true)
            #expect(markerAtAttribution == false)
            #expect(HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.widget))?.shouldRollback == true)
        }
    }

    /// Main's own fatal beside an armed named launch (main doesn't reload
    /// in-process then): main's slot asks for rollback and the crash is
    /// published as main's before main's marker is written, so a signal in
    /// between never writes the widget's armed slot.
    @Test
    func mainsFatalPublishesItsAttributionBeforeItsMarker() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        #expect(coordinator.arm(name: Self.widget))
        #expect(coordinator.requestRecovery(name: Self.main) == .notNeeded)
        var markerAtAttribution: Bool?
        var mainSlotAtAttribution: Bool?
        process.sink.onAttribute = { slot in
            markerAtAttribution = FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path)
            mainSlotAtAttribution = process.sink.flags[HotUpdaterRecoveryCoordinator.mainSlot]
        }
        coordinator.chargeFatal(owner: Self.main)
        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.mainSlot)
        #expect(mainSlotAtAttribution == true)
        #expect(markerAtAttribution == false)
        #expect(markers(coordinator) == [HotUpdaterRecoveryCoordinator.mainSlot: true])
        #expect(HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.main))?.shouldRollback == true)
    }

    /// A signal while the marker file of a charged launch is written must
    /// still leave a marker: its native slot asks for rollback first, even
    /// for a named launch no view of which showed.
    @Test
    func aChargedLaunchsSlotAsksForRollbackBeforeItsMarkerIsWritten() throws {
        let charges: [(String, (HotUpdaterRecoveryCoordinator) -> Void)] = [
            ("attributed fatal", { _ = $0.chargeFatal(owner: Self.widget) }),
            ("unclaimed load failure", { $0.chargeUnclaimedLoadFailure() }),
        ]
        for (_, charge) in charges {
            let scene = try Scene()
            defer { scene.cleanUp() }
            let process = scene.launch()
            // Published at the launch, not asking yet: the charge only flips it.
            let seededSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
            #expect(process.sink.flags[seededSlot] == false)
            #expect(process.sink.paths[seededSlot] == scene.markerURL(Self.widget).path)
            var markerWhenSlotAsked: Bool?
            process.sink.onUpdate = { slot, shouldRollback in
                guard shouldRollback, slot != HotUpdaterRecoveryCoordinator.mainSlot, markerWhenSlotAsked == nil else { return }
                markerWhenSlotAsked = FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path)
            }
            charge(process.coordinator)
            #expect(markerWhenSlotAsked == false)
            let widgetSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
            #expect(process.sink.flags[widgetSlot] == true)
            #expect(process.sink.paths[widgetSlot] == scene.markerURL(Self.widget).path)
            #expect(FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        }
    }

    /// Every charge publishes the slots first: a charged launch's slot,
    /// published with its marker directory when it launched, asks for
    /// rollback before its marker is written, and a launch a claim stops no
    /// longer asks before its storage is written.
    @Test
    func aChargePublishesItsSlotsBeforeAnyFileSystemWrite() throws {
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink)
        let checkoutMarker = directory.appendingPathComponent("checkout/bundle-store/marker.json")
        let widgetStorage = ProbeStorage()
        coordinator.register(name: Self.main, markerURL: directory.appendingPathComponent("main.json"), storage: NoStorage())
        coordinator.register(name: Self.widget, markerURL: directory.appendingPathComponent("widget.json"), storage: widgetStorage)
        coordinator.register(name: "checkout", markerURL: checkoutMarker, storage: NoStorage())
        for name in [Self.main, Self.widget, "checkout"] {
            coordinator.startMonitoring(name: name, bundleId: "\(name)-next", shouldRollback: true)
        }
        _ = coordinator.contentAppeared(owner: nil)
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        // Seeded at the launch, with the directory the signal handler writes into.
        let checkoutSlot = try #require(coordinator.launch(named: "checkout")?.slot)
        #expect(sink.paths[checkoutSlot] == checkoutMarker.path)
        #expect(FileManager.default.fileExists(atPath: checkoutMarker.deletingLastPathComponent().path))
        var markerWhenSlotAsked: Bool?
        sink.onUpdate = { slot, shouldRollback in
            guard shouldRollback, slot == checkoutSlot, markerWhenSlotAsked == nil else { return }
            markerWhenSlotAsked = FileManager.default.fileExists(atPath: checkoutMarker.path)
        }
        var widgetSlotWhenCleared: Bool?
        widgetStorage.onClearLaunchStarted = { widgetSlotWhenCleared = sink.flags[widgetSlot] }

        coordinator.chargeFatal(owner: "checkout")
        #expect(markerWhenSlotAsked == false)
        #expect(FileManager.default.fileExists(atPath: checkoutMarker.path))
        #expect(widgetSlotWhenCleared == false)
    }

    /// Every launch publishes its slot when it starts being watched, so a
    /// slot is never first published by a crash.
    @Test
    func everyLaunchPublishesItsSlotWhenWatched() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let widgetSlot = try #require(process.coordinator.launch(named: Self.widget)?.slot)
        #expect(widgetSlot != HotUpdaterRecoveryCoordinator.mainSlot)
        #expect(process.sink.paths[widgetSlot] == scene.markerURL(Self.widget).path)
        #expect(process.sink.bundleIds[widgetSlot] == "widget-next")
        #expect(process.sink.flags[widgetSlot] == false)
        #expect(process.coordinator.arm(name: Self.widget))
        #expect(process.coordinator.launch(named: Self.widget)?.slot == widgetSlot)
        #expect(process.sink.flags[widgetSlot] == true)
    }

    /// First content: the slot stops asking for rollback before the
    /// verification is written, for a named launch and for main.
    @Test
    func firstContentStopsTheSlotBeforeWritingTheVerification() throws {
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink)
        let mainStorage = ProbeStorage()
        let widgetStorage = ProbeStorage()
        coordinator.register(name: Self.main, markerURL: URL(fileURLWithPath: "/tmp/m.json"), storage: mainStorage)
        coordinator.register(name: Self.widget, markerURL: URL(fileURLWithPath: "/tmp/w.json"), storage: widgetStorage)
        coordinator.startMonitoring(name: Self.main, bundleId: "main-next", shouldRollback: true)
        coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true)
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)
        #expect(sink.flags[widgetSlot] == true)
        #expect(sink.flags[HotUpdaterRecoveryCoordinator.mainSlot] == true)

        var widgetSlotWhenWritten: Bool?
        widgetStorage.onMarkLaunchCompleted = { widgetSlotWhenWritten = sink.flags[widgetSlot] }
        var mainSlotWhenWritten: Bool?
        mainStorage.onMarkLaunchCompleted = { mainSlotWhenWritten = sink.flags[HotUpdaterRecoveryCoordinator.mainSlot] }

        _ = coordinator.contentAppeared(owner: Self.widget)
        _ = coordinator.contentAppeared(owner: nil)
        #expect(widgetSlotWhenWritten == false)
        #expect(mainSlotWhenWritten == false)
    }

    /// Every native slot is taken: a launch that starts has no slot asking
    /// for rollback, so its start is persisted before it counts as armed.
    @Test
    func aSlotlessLaunchPersistsItsStartBeforeItCountsAsArmed() throws {
        let coordinator = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        let names = [Self.main] + (1..<HotUpdaterRecoveryCoordinator.slotCount).map { "named-\($0)" }
        for name in names {
            coordinator.register(name: name, markerURL: URL(fileURLWithPath: "/tmp/\(name).json"), storage: NoStorage())
            coordinator.startMonitoring(name: name, bundleId: "\(name)-next", shouldRollback: true)
        }
        let late = ProbeStorage()
        coordinator.register(name: "late", markerURL: URL(fileURLWithPath: "/tmp/late.json"), storage: late)
        coordinator.startMonitoring(name: "late", bundleId: "late-next", shouldRollback: true)
        #expect(coordinator.launch(named: "late")?.slot == nil)

        var armedWhenPersisted: Bool?
        late.onMarkLaunchStarted = { armedWhenPersisted = coordinator.launch(named: "late")?.isArmed }
        #expect(coordinator.arm(name: "late"))
        #expect(armedWhenPersisted == false)
        #expect(coordinator.launch(named: "late")?.isArmed == true)

        // Released by a claim the same way: persisted, then armed again.
        let claim = try #require(coordinator.chargeFatal(owner: Self.main))
        #expect(coordinator.launch(named: "late")?.isArmed == false)
        armedWhenPersisted = nil
        coordinator.clearAttribution(claim: claim)
        #expect(armedWhenPersisted == false)
        #expect(coordinator.launch(named: "late")?.isArmed == true)
    }

    /// Every native slot is taken: the unarmed ninth instance's own fatal
    /// has no slot to leave a marker, so its marker exists before the crash
    /// is published as its (which stops every other slot).
    @Test
    func aSlotlessOwnersMarkerIsWrittenBeforeItsAttribution() throws {
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink)
        let names = [Self.main] + (1..<HotUpdaterRecoveryCoordinator.slotCount).map { "named-\($0)" }
        for name in names {
            coordinator.register(name: name, markerURL: directory.appendingPathComponent("\(name).json"), storage: NoStorage())
            coordinator.startMonitoring(name: name, bundleId: "\(name)-next", shouldRollback: true)
        }
        let lateMarker = directory.appendingPathComponent("late.json")
        coordinator.register(name: "late", markerURL: lateMarker, storage: NoStorage())
        coordinator.startMonitoring(name: "late", bundleId: "late-next", shouldRollback: true)
        #expect(coordinator.launch(named: "late")?.slot == nil)

        var markerAtAttribution: Bool?
        sink.onAttribute = { _ in markerAtAttribution = FileManager.default.fileExists(atPath: lateMarker.path) }
        coordinator.chargeFatal(owner: "late")
        #expect(sink.attribution == HotUpdaterRecoveryCoordinator.attributedWithoutSlot)
        #expect(markerAtAttribution == true)
        #expect(HotUpdaterCrashMarker.consume(at: lateMarker)?.shouldRollback == true)

        // An unclaimed load failure writes it before its claim too.
        markerAtAttribution = nil
        coordinator.startMonitoring(name: "late", bundleId: "late-next", shouldRollback: true)
        coordinator.chargeUnclaimedLoadFailure()
        #expect(markerAtAttribution == true)
    }

    /// The widget's host starts a replacement launch of the same bundle
    /// while its previous runtime is torn down: the old runtime's late
    /// content names the same instance and bundle, but not the same launch,
    /// so only the new runtime's content verifies it.
    @Test
    func contentOfARuntimeOfAnEarlierLaunchWithTheSameBundleVerifiesNothing() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let runtimes = HotUpdaterRuntimeLaunches()
        let url = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let oldRuntime = NSObject()
        runtimes.record(runtime: oldRuntime, generation: try #require(coordinator.generations()[Self.widget]))

        let replacement = coordinator.startMonitoring(
            name: Self.widget,
            bundleId: "widget-next",
            shouldRollback: true,
            launchURL: url
        )
        let newRuntime = NSObject()
        runtimes.record(runtime: newRuntime, generation: replacement)

        #expect(coordinator.contentAppeared(
            owner: Self.widget,
            generation: runtimes.generation(of: oldRuntime),
            runtimeBundleURL: url
        ) == nil)
        #expect(scene.metadata(Self.widget)?.verificationPending == true)
        #expect(coordinator.contentAppeared(
            owner: Self.widget,
            generation: runtimes.generation(of: newRuntime),
            runtimeBundleURL: url
        )?.generation == replacement)
        #expect(scene.metadata(Self.widget)?.verificationPending == false)
        #expect(runtimes.generation(of: nil) == nil)
    }

    /// A surface starts unattached under the widget's launch A; its host
    /// starts replacement launch B of the same bundle before the view enters
    /// a window: the attachment belongs to A and doesn't arm B. A surface
    /// first started under B does.
    @Test
    func aSurfaceAttachedAfterAReplacementLaunchKeepsItsFirstLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let runtimes = HotUpdaterRuntimeLaunches()
        let url = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let surfaceA = NSObject()
        let firstA = runtimes.generationsOfFirstStart(surfaceA, current: coordinator.generations())

        let launchB = coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true, launchURL: url)
        // A's attachment, reported after B began.
        let attachedA = runtimes.generationsOfFirstStart(surfaceA, current: coordinator.generations())
        #expect(attachedA == firstA)
        #expect(!coordinator.arm(name: Self.widget, generation: attachedA[Self.widget], runtimeBundleURL: url))

        let surfaceB = NSObject()
        let firstB = runtimes.generationsOfFirstStart(surfaceB, current: coordinator.generations())
        #expect(firstB[Self.widget] == launchB)
        #expect(coordinator.arm(name: Self.widget, generation: firstB[Self.widget], runtimeBundleURL: url))
    }

    /// An old-architecture host replaces the widget's launch with the same
    /// bundle while the old bridge is torn down: the bridge's recorded
    /// launch tells its content, load failure and fatal apart, where the
    /// bundle alone can't.
    @Test
    func aRecordedRuntimeOfAnEarlierLaunchIsToldApartWithTheSameBundle() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        var clock: TimeInterval = 0
        let process = scene.launch(now: { clock })
        let coordinator = process.coordinator
        let runtimes = HotUpdaterRuntimeLaunches()
        let url = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let oldBridge = NSObject()
        let first = try #require(coordinator.generations()[Self.widget])
        runtimes.record(runtime: oldBridge, generation: first)
        let replacement = coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true, launchURL: url)
        #expect(coordinator.arm(name: Self.widget, generation: replacement))
        let old = runtimes.generation(of: oldBridge)

        #expect(!coordinator.isCurrentRuntime(name: Self.widget, runtimeBundleURL: url, runtimeGeneration: old))
        #expect(coordinator.isCurrentRuntime(name: Self.widget, runtimeBundleURL: url, runtimeGeneration: replacement))
        #expect(coordinator.contentAppeared(owner: Self.widget, runtimeBundleURL: url, runtimeGeneration: old) == nil)
        // Its fatal is an earlier runtime's: no marker for the replacement.
        coordinator.chargeFatal(owner: Self.widget, runtimeBundleURL: url, runtimeGeneration: old)
        #expect(coordinator.earlierRuntimeClaim != nil)
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))

        // Held content of that runtime, released later, verifies nothing.
        let view = NSObject()
        let process2Scene = try Scene()
        defer { process2Scene.cleanUp() }
        let process2 = process2Scene.launch(now: { clock })
        let second = process2.coordinator.startMonitoring(name: Self.widget, bundleId: "widget-next", shouldRollback: true, launchURL: url)
        #expect(process2.coordinator.holdUnclaimedContent(view))
        process2.coordinator.runtimeResolved(name: Self.widget, runtimeBundleURL: url)
        clock += HotUpdaterRecoveryCoordinator.heldContentBound
        let released = process2.coordinator.releaseHeldContent(
            owner: { _ in Self.widget },
            runtimeBundleURL: { _ in url },
            runtimeGeneration: { _ in second - 1 }
        )
        #expect(!released.contains { $0.launch.name == Self.widget })
        #expect(process2Scene.metadata(Self.widget)?.verificationPending == true)
    }

    /// A named instance preparing the same bundle again keeps its launch,
    /// generation and monitoring: two launches of one name never share a
    /// bundle. Another bundle, or main, starts a new launch.
    @Test
    func aSecondPreparationOfTheSameBundleContinuesItsLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let url = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        let generation = try #require(coordinator.generations()[Self.widget])
        #expect(coordinator.arm(name: Self.widget))

        #expect(coordinator.continuingLaunch(name: Self.widget, bundleId: "widget-next", launchURL: url) == generation)
        #expect(coordinator.launch(named: Self.widget)?.isArmed == true)
        // Another bundle, or the same bundle elsewhere, is a new launch.
        let stable = try #require(scene.launchURL(Self.widget, bundleId: "widget-stable"))
        #expect(coordinator.continuingLaunch(name: Self.widget, bundleId: "widget-stable", launchURL: stable) == nil)
        #expect(coordinator.continuingLaunch(name: Self.widget, bundleId: "widget-next", launchURL: stable) == nil)
        // Main reloads its launch in place: always a new one.
        let mainURL = try #require(scene.launchURL(Self.main, bundleId: "main-next"))
        #expect(coordinator.continuingLaunch(name: Self.main, bundleId: "main-next", launchURL: mainURL) == nil)
    }

    /// A fatal after the widget's content was verified, and its monitoring
    /// ended: preparing the same, now verified, bundle again starts no new
    /// launch.
    @Test
    func aPreparationAfterVerificationOfTheSameBundleStartsNoNewLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let verified = try #require(coordinator.contentAppeared(owner: Self.widget))
        coordinator.finishMonitoring(name: Self.widget, generation: verified.generation)
        coordinator.chargeFatal(owner: Self.widget)

        let selection = scene.makeStorage(Self.widget).prepareLaunch(bundle: namedTestBundle, pendingRecovery: nil)
        #expect(selection.launchedBundleId == "widget-next")
        #expect(!selection.shouldRollbackOnCrash)
        #expect(coordinator.continuingLaunch(
            name: Self.widget,
            bundleId: selection.launchedBundleId,
            launchURL: selection.bundleURL
        ) == verified.generation)
    }

    @Test
    func anErrorOfTheCurrentRuntimeStillChargesItsLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let current = try #require(scene.launchURL(Self.widget, bundleId: "widget-next"))
        process.coordinator.chargeFatal(owner: Self.widget, runtimeBundleURL: current)
        #expect(scene.nextLaunch()[Self.widget]?.launchedBundleId == "widget-stable")
    }

    /// Main's in-process reload without main's own bridge falls back to
    /// reloading whatever bridge is known only when there is no named one.
    /// Beside a named instance, main never reloads in-process (React
    /// Native would reload every host): its fatal is charged to main, whose
    /// next same-process launch is prepared again to roll back.
    @Test
    func mainRecoversInProcessOnlyWithoutNamedInstances() throws {
        let mainOnly = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        var mainOnlyInvalidated: [String] = []
        mainOnly.onRollbackCharged = { mainOnlyInvalidated.append($0) }
        mainOnly.register(name: Self.main, markerURL: URL(fileURLWithPath: "/tmp/only-main.json"), storage: NoStorage())
        let generation = mainOnly.startMonitoring(name: Self.main, bundleId: "m", shouldRollback: true)
        #expect(mainOnly.requestRecovery(name: Self.main) == .requested(generation: generation, bundleId: "m"))
        // As before: its in-process reload prepares the launch again itself.
        #expect(mainOnlyInvalidated.isEmpty)

        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        var invalidated: [String] = []
        process.coordinator.onRollbackCharged = { invalidated.append($0) }
        #expect(process.coordinator.requestRecovery(name: Self.main) == .notNeeded)
        process.coordinator.chargeFatal(owner: Self.main)
        #expect(invalidated == [Self.main])
        let main = try #require(process.storages[Self.main])
        #expect(main.prepareLaunch(
            bundle: .main,
            pendingRecovery: HotUpdaterCrashMarker.consume(at: scene.markerURL(Self.main))
        ).launchedBundleId == "main-stable")
    }

    @Test
    func aNamedInstanceIsKnownOnceCreated() {
        let coordinator = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        coordinator.register(name: Self.main, markerURL: URL(fileURLWithPath: "/tmp/m.json"), storage: NoStorage())
        #expect(!coordinator.hasNamedInstance)
        coordinator.register(name: Self.widget, markerURL: URL(fileURLWithPath: "/tmp/w.json"), storage: NoStorage())
        #expect(coordinator.hasNamedInstance)
    }

    @Test
    func mainOnlyContentIsMainsAtOnce() throws {
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink)
        coordinator.register(name: Self.main, markerURL: URL(fileURLWithPath: "/tmp/m.json"), storage: NoStorage())
        coordinator.startMonitoring(name: Self.main, bundleId: nil, shouldRollback: false)
        #expect(!coordinator.holdUnclaimedContent(NSObject()))
        // A named instance that never launched in this process holds nothing.
        coordinator.register(name: Self.widget, markerURL: URL(fileURLWithPath: "/tmp/w.json"), storage: NoStorage())
        #expect(!coordinator.holdUnclaimedContent(NSObject()))
    }

    @Test
    func aFatalNothingAttributesChargesEveryUnverifiedLaunch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        #expect(process.coordinator.arm(name: Self.widget))

        process.coordinator.chargeFatal(owner: nil)

        #expect(process.sink.attribution == HotUpdaterRecoveryCoordinator.unattributed)
        let next = scene.nextLaunch()
        #expect(next[Self.main]?.launchedBundleId == "main-stable")
        #expect(next[Self.widget]?.launchedBundleId == "widget-stable")
    }

    @Test
    func surfacesThatStartedBeforeTheirRuntimeIsKnownResolveLater() {
        let pending = HotUpdaterPendingSurfaceStarts()
        let widgetSurface = NSObject()
        let mainSurface = NSObject()
        var gone: NSObject? = NSObject()
        pending.add(widgetSurface, inForeground: true)
        pending.add(mainSurface, inForeground: false)
        pending.add(gone!, inForeground: true)
        gone = nil

        // Only the widget's runtime is known yet.
        let first = pending.resolve { $0 === widgetSurface ? Self.widget : nil }
        #expect(first.map(\.name) == [Self.widget])
        #expect(first.map(\.inForeground) == [true])
        #expect(first.first?.surface === widgetSurface)
        #expect(pending.count == 1)

        let second = pending.resolve { $0 === mainSurface ? Self.main : nil }
        #expect(second.map(\.name) == [Self.main])
        #expect(second.map(\.inForeground) == [false])
        #expect(pending.count == 0)
    }

    /// A view that started in the background starts its launch on the next
    /// foreground only if it is still shown then.
    @Test
    func aViewStartedInTheBackgroundStartsItsLaunchOnlyIfStillShown() {
        let starts = HotUpdaterBackgroundViewStarts()
        let shown = NSObject()
        var discarded: NSObject? = NSObject()
        let detached = NSObject()
        let isShown: (AnyObject) -> Bool = { $0 === shown }

        // Discarded, or stopped and out of its window: nothing to start.
        starts.add(discarded!)
        starts.add(detached)
        discarded = nil
        #expect(!starts.takeAnyShown(isShown))
        #expect(starts.isEmpty)

        // One of its views is still shown.
        starts.add(detached)
        starts.add(shown)
        #expect(starts.takeAnyShown(isShown))
        // Taken: the next foreground needs a view that starts again.
        #expect(!starts.takeAnyShown(isShown))

        starts.add(shown)
        starts.removeAll()
        #expect(!starts.takeAnyShown(isShown))
    }

    /// A surface not yet in its window at willEnterForeground may be by
    /// didBecomeActive: the views are kept until a view is shown or that
    /// final check has run.
    @Test
    func backgroundViewsAreKeptUntilTheFinalForegroundCheck() {
        let starts = HotUpdaterBackgroundViewStarts()
        let view = NSObject()
        var shown = false
        starts.add(view)
        // willEnterForeground: not in its window yet.
        let early = starts.takeAnyShown({ _ in shown }, final: false)
        #expect(!early)
        #expect(!starts.isEmpty)
        // didBecomeActive: it is now.
        shown = true
        let active = starts.takeAnyShown({ _ in shown }, final: true)
        #expect(active)
        #expect(starts.isEmpty)
        // Not shown by the final check: forgotten.
        starts.add(view)
        shown = false
        let never = starts.takeAnyShown({ _ in shown }, final: true)
        #expect(!never)
        #expect(starts.isEmpty)
    }

    /// A named surface started for pre-rendering while the app is in the
    /// foreground isn't shown: its launch starts only once its view is in a
    /// window (the attachment is reported as another start). In the
    /// background, it waits for the foreground.
    @Test
    func aViewStartsItsLaunchOnlyOnceShownInTheForeground() {
        typealias Starts = HotUpdaterBackgroundViewStarts
        var attached = false
        #expect(Starts.viewStart(inForeground: true, isShown: { attached }) == .waitForAttachment)
        attached = true
        #expect(Starts.viewStart(inForeground: true, isShown: { attached }) == .arm)
        #expect(Starts.viewStart(inForeground: false, isShown: { attached }) == .waitForForeground)
        #expect(Starts.viewStart(inForeground: false, isShown: { false }) == .waitForForeground)
    }

    // MARK: - After main's watch

    /// Main verified and its watch over: what each crash of the rest of the
    /// process writes for main.
    enum SessionCrash: CaseIterable {
        case mainFatal
        case unattributedFatal
        case uncaughtException
        case uncaughtExceptionAfterMainFatal
    }

    /// After its watch ends, main still writes its marker on its own fatal,
    /// an unattributed one, or an uncaught exception: without rollback, and
    /// naming the bundle it runs, so the next launch keeps that bundle and
    /// only knows to check for a fix.
    @Test(arguments: SessionCrash.allCases)
    func mainRecordsEveryCrashAfterItsWatchWithoutRollback(crash: SessionCrash) throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let verified = try #require(coordinator.contentAppeared(owner: nil))
        #expect(verified.launch.name == Self.main)
        coordinator.finishMonitoring(name: Self.main, generation: verified.generation)
        #expect(coordinator.launch(named: Self.main)?.isMonitoring == false)
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))

        switch crash {
        case .mainFatal:
            #expect(coordinator.chargeFatal(owner: Self.main) != nil)
        case .unattributedFatal:
            coordinator.chargeFatal(owner: nil)
        case .uncaughtException:
            coordinator.chargeUncaughtException()
        case .uncaughtExceptionAfterMainFatal:
            // The exception React Native's fatal raises, under main's claim.
            #expect(coordinator.chargeFatal(owner: Self.main) != nil)
            try FileManager.default.removeItem(at: scene.markerURL(Self.main))
            coordinator.chargeUncaughtException()
        }

        let data = try Data(contentsOf: scene.markerURL(Self.main))
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let marker = PendingCrashRecovery.from(json: json)
        #expect(marker.launchedBundleId == "main-next")
        #expect(marker.shouldRollback == false)
        // Nothing to roll back: the next launch consumes it and keeps the
        // bundle main verified.
        #expect(scene.nextLaunch()[Self.main]?.launchedBundleId == "main-next")
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
        #expect(scene.crashHistory(Self.main).bundles.isEmpty)
    }

    /// The signal handler writes main's slot on any signal: after main's
    /// watch it keeps the running bundle and never asks for rollback.
    @Test
    func mainsSlotKeepsItsBundleWithoutRollbackAfterItsWatch() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let mainSlot = HotUpdaterRecoveryCoordinator.mainSlot
        #expect(process.sink.bundleIds[mainSlot] == "main-next")
        #expect(process.sink.flags[mainSlot] == true)

        let verified = try #require(coordinator.contentAppeared(owner: nil))
        coordinator.finishMonitoring(name: Self.main, generation: verified.generation)

        #expect(process.sink.paths[mainSlot] == scene.markerURL(Self.main).path)
        #expect(process.sink.bundleIds[mainSlot] == "main-next")
        #expect(process.sink.flags[mainSlot] == false)
        #expect(markers(coordinator)[mainSlot] == false)
    }

    /// The built-in bundle is named by no id.
    @Test
    func mainOnTheBuiltInBundleRecordsACrashAfterItsWatchWithoutAnId() throws {
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let markerURL = directory.appendingPathComponent("main.json")
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink)
        coordinator.register(name: Self.main, markerURL: markerURL, storage: NoStorage())
        let generation = coordinator.startMonitoring(name: Self.main, bundleId: nil, shouldRollback: false)
        #expect(coordinator.contentAppeared(owner: nil) != nil)
        coordinator.finishMonitoring(name: Self.main, generation: generation)

        coordinator.chargeUncaughtException()

        let marker = try #require(HotUpdaterCrashMarker.consume(at: markerURL))
        #expect(marker.launchedBundleId == nil)
        #expect(marker.shouldRollback == false)
        #expect(sink.bundleIds[HotUpdaterRecoveryCoordinator.mainSlot] == .some(nil))
    }

    /// A named instance's fatal is its own crash, after main's watch too:
    /// neither it nor the exception it raises writes main's marker, and a
    /// native crash then writes only the named slot.
    @Test
    func aNamedFatalAfterMainsWatchWritesNoMarkerOfMain() throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let process = scene.launch()
        let coordinator = process.coordinator
        let verified = try #require(coordinator.contentAppeared(owner: nil))
        coordinator.finishMonitoring(name: Self.main, generation: verified.generation)
        #expect(coordinator.arm(name: Self.widget))
        let widgetSlot = try #require(coordinator.launch(named: Self.widget)?.slot)

        let claim = try #require(coordinator.chargeFatal(owner: Self.widget))
        coordinator.chargeUncaughtException()

        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
        #expect(FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
        #expect(markers(coordinator) == [widgetSlot: true])
        coordinator.clearAttribution(claim: claim)

        // Its watch over too: still none of main's.
        try FileManager.default.removeItem(at: scene.markerURL(Self.widget))
        let widget = try #require(coordinator.contentAppeared(owner: Self.widget))
        coordinator.finishMonitoring(name: Self.widget, generation: widget.generation)
        _ = try #require(coordinator.chargeFatal(owner: Self.widget))
        coordinator.chargeUncaughtException()
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.main).path))
        #expect(!FileManager.default.fileExists(atPath: scene.markerURL(Self.widget).path))
    }

    /// A development build records no crash of main's after its watch, as
    /// before: a RedBox there is no reason to check for a fix. Its slot keeps
    /// naming no bundle, as when the watch ended.
    @Test(arguments: SessionCrash.allCases)
    func aDevelopmentBuildRecordsNoCrashAfterMainsWatch(crash: SessionCrash) throws {
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let markerURL = directory.appendingPathComponent("main.json")
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink, recordsCrashesAfterWatch: false)
        coordinator.register(name: Self.main, markerURL: markerURL, storage: NoStorage())
        let generation = coordinator.startMonitoring(name: Self.main, bundleId: "main-next", shouldRollback: false)
        #expect(coordinator.contentAppeared(owner: nil) != nil)
        coordinator.finishMonitoring(name: Self.main, generation: generation)

        switch crash {
        case .mainFatal:
            coordinator.chargeFatal(owner: Self.main)
        case .unattributedFatal:
            coordinator.chargeFatal(owner: nil)
        case .uncaughtException:
            coordinator.chargeUncaughtException()
        case .uncaughtExceptionAfterMainFatal:
            coordinator.chargeFatal(owner: Self.main)
            coordinator.chargeUncaughtException()
        }

        #expect(!FileManager.default.fileExists(atPath: markerURL.path))
        #expect(sink.bundleIds[HotUpdaterRecoveryCoordinator.mainSlot] == .some(nil))
        #expect(sink.flags[HotUpdaterRecoveryCoordinator.mainSlot] == false)
        // Nor does a signal: the slot names no marker for the handler to write.
        #expect(sink.paths[HotUpdaterRecoveryCoordinator.mainSlot] == "")
    }

    /// A main registered by its module but never launched in this process
    /// (a development server build beside a named instance) writes nothing.
    @Test
    func mainThatNeverLaunchedRecordsNoCrash() throws {
        let directory = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let markerURL = directory.appendingPathComponent("main.json")
        let coordinator = HotUpdaterRecoveryCoordinator(sink: RecordingSlotSink())
        coordinator.register(name: Self.main, markerURL: markerURL, storage: NoStorage())

        coordinator.chargeFatal(owner: Self.main)
        coordinator.chargeFatal(owner: nil)
        coordinator.chargeUncaughtException()

        #expect(!FileManager.default.fileExists(atPath: markerURL.path))
        #expect(markers(coordinator).isEmpty)
    }

    // MARK: - Content in the background

    /// Content shown in the background is held for the foreground once, a
    /// view torn down before then verifies nothing, and content without a
    /// view is still main's.
    @Test
    func backgroundContentIsHeldForTheForegroundOnce() {
        let content = HotUpdaterBackgroundContent()
        var kept: NSObject? = NSObject()
        var torn: NSObject? = NSObject()

        #expect(content.hold(kept))
        #expect(!content.hold(torn))
        #expect(!content.hold(nil))
        torn = nil

        do {
            let taken = content.takeAll()
            #expect(taken.count == 2)
            #expect(taken.first.flatMap { $0 } === kept)
            #expect(taken.last.map { $0 == nil } == true)
        }
        #expect(content.takeAll().isEmpty)
        // Held again after the foreground took it: the caller waits anew.
        #expect(content.hold(kept))
        kept = nil
        #expect(content.takeAll().isEmpty)
        _ = torn
    }

    // MARK: - Sweeps

    @Test(arguments: ["main", "widget"])
    func crashMarkersSurviveBundleStoreSweeps(name: String) throws {
        let scene = try Scene()
        defer { scene.cleanUp() }
        let storage = scene.makeStorage(name)
        let marker = scene.markerURL(name)
        HotUpdaterCrashMarker.write(bundleId: "\(name)-next", shouldRollback: true, to: marker)

        _ = storage.cleanupOldBundles(currentBundleId: nil, bundleId: nil)
        #expect(FileManager.default.fileExists(atPath: marker.path))
        _ = storage.resetChannel()
        #expect(FileManager.default.fileExists(atPath: marker.path))
        #expect(HotUpdaterCrashMarker.consume(at: marker)?.launchedBundleId == "\(name)-next")
    }
}

// MARK: - Fixtures

/// What a native crash writes now: each slot, and whether it asks for rollback.
private func markers(_ coordinator: HotUpdaterRecoveryCoordinator) -> [Int: Bool] {
    Dictionary(uniqueKeysWithValues: coordinator.nativeCrashMarkers().map { ($0.slot, $0.shouldRollback) })
}

/// Main and `widget`, each with a stable bundle and a pending `<name>-next`.
private final class Scene {
    struct Process {
        let coordinator: HotUpdaterRecoveryCoordinator
        let sink: RecordingSlotSink
        let storages: [String: BundleFileStorageService]
    }

    let documents: URL
    private let environments: [String: HotUpdaterInstanceEnvironment]
    private let preferences: [String: InMemoryPreferences]

    init() throws {
        documents = try makeTemporaryDirectory()
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)
        environments = ["main": .main, "widget": widget]
        preferences = ["main": InMemoryPreferences(), "widget": InMemoryPreferences()]
        for (name, environment) in environments {
            let store = storeURL(environment)
            for bundleId in ["\(name)-stable", "\(name)-next"] {
                let directory = store.appendingPathComponent(bundleId, isDirectory: true)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                try Data("bundle-content\n".utf8).write(to: directory.appendingPathComponent("index.ios.bundle"))
                let manifest: [String: Any] = [
                    "bundleId": bundleId,
                    "assets": ["index.ios.bundle": ["fileHash": "bundle-hash"]],
                ]
                try JSONSerialization.data(withJSONObject: manifest)
                    .write(to: directory.appendingPathComponent("manifest.json"))
            }
            #expect(BundleMetadata(
                isolationKey: isolationKey(name),
                stableBundleId: "\(name)-stable",
                stagingBundleId: "\(name)-next",
                verificationPending: true
            ).save(to: store.appendingPathComponent(BundleMetadata.metadataFilename)))
        }
    }

    func cleanUp() {
        try? FileManager.default.removeItem(at: documents)
    }

    /// The bundle file `name` launches for `bundleId`.
    func launchURL(_ name: String, bundleId: String) -> URL? {
        storeURL(environments[name]!)
            .appendingPathComponent(bundleId, isDirectory: true)
            .appendingPathComponent("index.ios.bundle")
    }

    func markerURL(_ name: String) -> URL {
        HotUpdaterCrashMarker.url(for: environments[name]!, documentsPath: documents.path)
    }

    func makeStorage(_ name: String) -> BundleFileStorageService {
        BundleFileStorageService(
            fileSystem: DocumentsFileSystem(documents: documents),
            downloadService: NoDownloads(),
            preferences: preferences[name]!,
            isolationKey: isolationKey(name),
            instance: environments[name]!,
            builtInBundleIdProvider: { "builtin-bundle" },
            artifactEntry: .reactNative,
            downloadRetryDelay: 0
        )
    }

    /// One process that selected both pending bundles and watches both
    /// launches, as HotUpdaterImpl's launch does.
    func launch(now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) -> Process {
        let sink = RecordingSlotSink()
        let coordinator = HotUpdaterRecoveryCoordinator(sink: sink, now: now)
        var storages: [String: BundleFileStorageService] = [:]
        for name in ["main", "widget"] {
            let storage = makeStorage(name)
            let selection = storage.prepareLaunch(bundle: bundle(name), pendingRecovery: nil)
            #expect(selection.launchedBundleId == "\(name)-next")
            coordinator.register(name: name, markerURL: markerURL(name), storage: storage)
            coordinator.startMonitoring(
                name: name,
                bundleId: selection.launchedBundleId,
                shouldRollback: selection.shouldRollbackOnCrash,
                launchURL: selection.bundleURL
            )
            storages[name] = storage
        }
        return Process(coordinator: coordinator, sink: sink, storages: storages)
    }

    /// The next process: each instance consumes its own marker.
    func nextLaunch() -> [String: LaunchSelection] {
        var selections: [String: LaunchSelection] = [:]
        for name in ["main", "widget"] {
            selections[name] = makeStorage(name).prepareLaunch(
                bundle: bundle(name),
                pendingRecovery: HotUpdaterCrashMarker.consume(at: markerURL(name))
            )
        }
        return selections
    }

    func metadata(_ name: String) -> BundleMetadata? {
        BundleMetadata.load(
            from: storeURL(environments[name]!).appendingPathComponent(BundleMetadata.metadataFilename),
            expectedIsolationKey: isolationKey(name)
        )
    }

    func crashHistory(_ name: String) -> CrashedHistory {
        CrashedHistory.load(
            from: storeURL(environments[name]!).appendingPathComponent(CrashedHistory.crashedHistoryFilename)
        )
    }

    private func storeURL(_ environment: HotUpdaterInstanceEnvironment) -> URL {
        URL(fileURLWithPath: environment.bundleStorePath(documentsPath: documents.path), isDirectory: true)
    }

    private func isolationKey(_ name: String) -> String { "\(name)-isolation-key" }

    private func bundle(_ name: String) -> Bundle { name == "main" ? .main : namedTestBundle }
}

private final class RecordingSlotSink: HotUpdaterCrashSlotSink {
    var paths: [Int: String] = [:]
    var bundleIds: [Int: String?] = [:]
    var flags: [Int: Bool] = [:]
    var attribution = HotUpdaterRecoveryCoordinator.unattributed

    /// Called as a slot is updated, before it takes effect.
    var onUpdate: ((Int, Bool) -> Void)?

    func updateSlot(_ slot: Int, markerPath: String, bundleId: String?, shouldRollback: Bool) {
        onUpdate?(slot, shouldRollback)
        paths[slot] = markerPath
        bundleIds[slot] = bundleId
        flags[slot] = shouldRollback
    }

    /// Called as an attribution is published, before it takes effect.
    var onAttribute: ((Int) -> Void)?

    func attributeCrash(toSlot slot: Int) {
        onAttribute?(slot)
        attribution = slot
    }
}

private final class DocumentsFileSystem: FileManagerService {
    private let documents: URL

    init(documents: URL) {
        self.documents = documents
    }

    override func documentsPath() -> String { documents.path }

    override func applicationSupportPath() -> String {
        documents.appendingPathComponent("ApplicationSupport", isDirectory: true).path
    }
}

private final class InMemoryPreferences: PreferencesService {
    private var values: [String: String] = [:]

    func getItem(forKey key: String) throws -> String? { values[key] }

    func setItem(_ value: String?, forKey key: String) throws { values[key] = value }
}

private final class NoDownloads: DownloadService {
    func downloadFile(
        from _: URL,
        to _: String,
        fileSizeHandler _: ((Int64) -> Void)?,
        progressHandler _: @escaping (DownloadProgress) -> Void,
        completion _: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        Issue.record("downloadFile should not be called")
        return nil
    }
}

/// Storage of a launch these tests only count slots for.
private class NoStorage: BundleStorageService {
    func setBundleURL(localPath _: String?) -> Result<Void, Error> { .success(()) }
    func getCachedBundleURL() -> URL? { nil }
    func getFallbackBundleURL(bundle _: Bundle) -> URL? { nil }
    func prepareLaunch(bundle _: Bundle, pendingRecovery _: PendingCrashRecovery?) -> LaunchSelection {
        LaunchSelection(bundleURL: nil, launchedBundleId: nil, shouldRollbackOnCrash: false)
    }
    func updateBundle(
        bundleId _: String,
        manifestUrl _: URL,
        manifestFileHash _: String,
        archiveUrl _: URL?,
        assets _: [String: ChangedAssetDescriptor],
        fileResolver _: ArtifactFileResolver?,
        selection _: PersistedSelection?,
        nativeCompatibilityKey _: String?,
        progressHandler _: @escaping (UpdateProgressPayload) -> Void,
        completion _: @escaping (Result<UpdateDelivery, Error>) -> Void
    ) {}
    func markLaunchStarted(bundleId _: String?) {}
    func clearLaunchStarted(bundleId _: String?) -> Bool { false }
    func markLaunchCompleted(bundleId _: String?) {}
    func notifyAppReady() -> [String: Any] { [:] }
    func getCrashHistory() -> CrashedHistory { CrashedHistory() }
    func clearCrashHistory() -> Bool { true }
    func getInstallId() -> String { "" }
    func getBaseURL() -> String { "" }
    func getBaseURL(forBundleId _: String?) -> String { "" }
    func getBundleId() -> String? { nil }
    func getManifest() -> ManifestAssets { [:] }
    func getManifest(forBundleId _: String?) -> ManifestAssets { [:] }
    func resetChannel() -> Result<Bool, Error> { .success(true) }
}

/// Storage that reports when a launch's start is cleared.
private final class ProbeStorage: NoStorage {
    var onClearLaunchStarted: (() -> Void)?
    var onMarkLaunchCompleted: (() -> Void)?
    var onMarkLaunchStarted: (() -> Void)?

    override func markLaunchStarted(bundleId _: String?) {
        onMarkLaunchStarted?()
    }

    override func markLaunchCompleted(bundleId _: String?) {
        onMarkLaunchCompleted?()
    }

    override func clearLaunchStarted(bundleId _: String?) -> Bool {
        onClearLaunchStarted?()
        return true
    }
}

private func makeTemporaryDirectory() throws -> URL {
    try FileManager.default.url(
        for: .itemReplacementDirectory,
        in: .userDomainMask,
        appropriateFor: FileManager.default.temporaryDirectory,
        create: true
    )
}
#endif
