// PowerSync from Swift: one sync. Usage: PS_TOKEN=... swift run
import Foundation
import PowerSync

struct TokenAuthenticator: Authenticator {
    func resolveCredentials() async throws -> String { ProcessInfo.processInfo.environment["PS_TOKEN"] ?? "" }
}

let schema = Schema(Table(name: "issue", columns: [.text("project_id"), .text("title"), .text("status")]))
let db = PowerSyncDatabase(schema: schema, dbFilename: "spike-\(UUID().uuidString).sqlite")
try await db.connect(endpoint: "http://127.0.0.1:8089", authenticator: TokenAuthenticator(), options: ConnectOptions())
try await db.waitForFirstSync()
let rows = try await db.getAll(sql: "SELECT project_id, title, status FROM issue", parameters: []) { cursor in
    try "\(cursor.getString(name: "project_id")) \(cursor.getString(name: "title")) [\(cursor.getString(name: "status"))]"
}
for row in rows { print("  \(row)") }
try await db.disconnectAndClear()
try await db.close()
