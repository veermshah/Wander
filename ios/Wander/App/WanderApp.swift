import SwiftUI
import WanderKit

@main
struct WanderApp: App {
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var model = Model()
    var body: some Scene {
        WindowGroup {
            HomesView()
                .environment(model)
                .preferredColorScheme(.dark)
                .tint(.amber)
                .font(.plain)
                .foregroundStyle(Color.chalk)
        }
    }
}
