import Foundation
import WanderKit

enum Service {
    static let site = address("WANDER_SITE", "https://wander.veermshah.com")
    static let api = address("WANDER_API", "https://br-rough-sound-bmnh1i01-api.compute.c-18.us-east-1.aws.neon.tech")
    static let cloud = Cloud(site: site, api: api)

    private static func address(_ name: String, _ real: String) -> URL {
        #if DEBUG
        if let other = ProcessInfo.processInfo.environment[name], let url = URL(string: other) { return url }
        #endif
        return URL(string: real)!
    }

    static func words(_ error: any Error) -> String {
        if let e = error as? Cloud.Refused { return e.message }
        if (error as? URLError) != nil { return "Wander can’t reach the internet. Check the connection and try again." }
        return "Something went wrong. Try again in a moment."
    }
}
