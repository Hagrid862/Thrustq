// Own protocol from Swift: one pull, no SDK. Usage: swift own-pull.swift ben
import Foundation

struct Issue: Decodable { let id, project_id, title, status: String }
struct Pull: Decodable {
    let cursor: Int
    let projects, purge: [String]
    let issues: [Issue]
}

let user = CommandLine.arguments.dropFirst().first ?? "ben"
var request = URLRequest(url: URL(string: "http://127.0.0.1:3999/pull?cursor=0&held=")!)
request.setValue(user, forHTTPHeaderField: "x-user")
let (data, _) = try await URLSession.shared.data(for: request)
let pull = try JSONDecoder().decode(Pull.self, from: data)
print("\(user): cursor \(pull.cursor), projects \(pull.projects.sorted())")
for issue in pull.issues { print("  \(issue.project_id) \(issue.title) [\(issue.status)]") }
