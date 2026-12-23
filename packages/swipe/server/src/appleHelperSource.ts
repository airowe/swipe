// Compiled on the developer's Mac on first use, so the npm package ships no binary.
export const APPLE_HELPER_SOURCE = `import Foundation
import FoundationModels

struct Request: Decodable { let id: Int; let prompt: String }
struct Reply: Encodable { let id: Int; var text: String?; var error: String? }
struct Status: Encodable { let ready: Bool; var reason: String? }

func send<T: Encodable>(_ value: T) {
  guard let data = try? JSONEncoder().encode(value) else { return }
  FileHandle.standardOutput.write(data + Data([10]))
}

let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
switch model.availability {
case .available: send(Status(ready: true))
case .unavailable(let reason): send(Status(ready: false, reason: String(describing: reason)))
}
while let line = readLine() {
  guard let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else { continue }
  do {
    let response = try await LanguageModelSession(model: model).respond(to: request.prompt)
    send(Reply(id: request.id, text: response.content))
  } catch {
    send(Reply(id: request.id, error: String(describing: error)))
  }
}
`;
