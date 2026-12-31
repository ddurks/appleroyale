import Capacitor
import CryptoKit
import UIKit

/// The game's page, kept up to date from the site: the server turns away a
/// page whose rules aren't its own, so the app can't stay on the one it was
/// built with. As the app opens (or comes back), a newer release of the site
/// is fetched, only the files that changed, and shown: at once from the title
/// (or if the page hasn't started), else at the next load. Offline, or if
/// anything's amiss, the app plays the copy it has.
final class GameViewController: CAPBridgeViewController {
    private let copies = PageCopies()
    private var checking = false

    override func capacitorDidLoad() {
        bridge?.setServerBasePath(copies.current.path)
        check()
        NotificationCenter.default.addObserver(
            self, selector: #selector(check), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @objc private func check() {
        guard !checking else { return }
        checking = true
        Task { @MainActor in
            defer { checking = false }
            do {
                guard try await copies.update() else { return }
                bridge?.setServerBasePath(copies.current.path)
                _ = try? await webView?.evaluateJavaScript(
                    "if (!window.royale || royale.state === 'title') location.reload(); true")
            } catch {
                print("No update: \(error)")
            }
        }
    }
}

/// What a copy of the page holds (tools/app-manifest.js), its app.json.
private struct Manifest: Decodable {
    let at: Double
    let release: String
    let files: [String: String] // path: sha256

    init(_ data: Data) throws { self = try JSONDecoder().decode(Manifest.self, from: data) }
    init(in folder: URL) throws { try self.init(Data(contentsOf: folder.appending(path: "app.json"))) }
}

/// The copies of the page on this phone: the app's own, and the last one
/// fetched. The later made is the one played.
@MainActor
private final class PageCopies {
    private static let bundled = Bundle.main.bundleURL.appending(path: "public", directoryHint: .isDirectory)
    private static let fetched = URL.applicationSupportDirectory.appending(path: "page", directoryHint: .isDirectory)
    private(set) var current = bundled

    private var site: URL {
        #if DEBUG
        // To try an update from elsewhere: launched with `-site <url>`.
        if let site = UserDefaults.standard.string(forKey: "site").flatMap(URL.init(string:)) { return site }
        #endif
        return URL(string: "https://appleroyale.drawvid.com")!
    }

    init() {
        let files = FileManager.default
        let folders = (try? files.contentsOfDirectory(at: Self.fetched, includingPropertiesForKeys: nil)) ?? []
        let made = { (folder: URL) in (try? Manifest(in: folder))?.at ?? 0 }
        current = folders.reduce(Self.bundled) { made($1) > made($0) ? $1 : $0 }
        for folder in folders where folder.lastPathComponent != current.lastPathComponent {
            try? files.removeItem(at: folder) // (an older one, or one never finished)
        }
    }

    /// Fetches the site's page if it's later than ours; whether it was.
    func update() async throws -> Bool {
        let site = site
        let list = try await Self.fetch(site.appending(path: "app.json"))
        let new = try Manifest(list)
        let ours = try Manifest(in: current)
        guard new.at > ours.at else { return false }

        let files = FileManager.default
        let folder = Self.fetched.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        do {
            let old = current
            try await withThrowingTaskGroup(of: Void.self) { group in
                for (path, hash) in new.files {
                    group.addTask {
                        let to = folder.appending(path: path)
                        try files.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
                        // (index.html as we have it has our layer in it, so it's always fetched.)
                        if path != "index.html", ours.files[path] == hash {
                            return try files.copyItem(at: old.appending(path: path), to: to)
                        }
                        let data = try await Self.fetch(site.appending(path: path))
                        // Not what's listed: the site's mid-release. Another time.
                        guard SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == hash else {
                            throw URLError(.cannotDecodeContentData)
                        }
                        try (path == "index.html" ? Self.layered(data) : data).write(to: to)
                    }
                }
                try await group.waitForAll()
            }
            for name in ["native.css", "native.js"] {
                try files.copyItem(at: Self.bundled.appending(path: name), to: folder.appending(path: name))
            }
            // Last: a folder without it is no copy (init).
            try list.write(to: folder.appending(path: "app.json"), options: .atomic)
        } catch {
            try? files.removeItem(at: folder)
            throw error
        }
        var kept = Self.fetched
        var values = URLResourceValues()
        values.isExcludedFromBackup = true // (it can be fetched again)
        try? kept.setResourceValues(values)
        current = folder
        print("Updated to \(new.release)")
        return true
    }

    /// The site's index.html with the app's layer in it, as app/build.js does.
    private nonisolated static func layered(_ html: Data) throws -> Data {
        let layer = try String(contentsOf: bundled.appending(path: "native.html"), encoding: .utf8)
        return Data(String(decoding: html, as: UTF8.self).replacingOccurrences(of: "</head>", with: layer + "</head>").utf8)
    }

    private nonisolated static func fetch(_ url: URL) async throws -> Data {
        let (data, response) = try await URLSession.shared.data(for: URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}
