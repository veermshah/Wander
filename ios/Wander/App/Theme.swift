import SwiftUI

extension Color {
    static let ink = Color(red: 0.0431, green: 0.0353, blue: 0.0275)
    static let soot = Color(red: 0.082, green: 0.067, blue: 0.047)
    static let bark = Color(red: 0.231, green: 0.176, blue: 0.106)
    static let amber = Color(red: 0.878, green: 0.576, blue: 0.184)
    static let chalk = Color(red: 0.925, green: 0.910, blue: 0.875)
    static let dust = Color(red: 0.725, green: 0.690, blue: 0.635)
}

extension Font {
    /// Atkinson Hyperlegible, drawn by the Braille Institute for people with low vision. Grows with the text size in Settings.
    static func hyper(_ size: CGFloat, _ weight: Weight = .regular, _ style: TextStyle = .body) -> Font {
        .custom("Atkinson Hyperlegible Next", size: size, relativeTo: style).weight(weight)
    }
    static let page = hyper(34, .bold, .largeTitle)
    static let section = hyper(22, .semibold, .title2)
    static let row = hyper(19, .semibold)
    static let plain = hyper(18)
    static let small = hyper(16, .regular, .callout)
}

/// One solid button on a screen, for the thing most people came to do. The rest are quiet.
/// Buttons side by side, or one above the other when the text is too large for that.
struct Keys<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    @ViewBuilder var content: Content
    var body: some View {
        (size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))) { content }
    }
}

struct Pressable: ButtonStyle {
    var quiet = false
    @Environment(\.isEnabled) private var on
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.hyper(19, .semibold))
            .multilineTextAlignment(.center)
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity, minHeight: 58)
            .foregroundStyle(quiet ? Color.chalk : Color.ink)
            .background(quiet ? Color.soot : Color.amber, in: .rect(cornerRadius: 8))
            .overlay { if quiet { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.bark, lineWidth: 2) } }
            .opacity(!on ? 0.45 : configuration.isPressed ? 0.75 : 1)
    }
}
extension ButtonStyle where Self == Pressable {
    static var solid: Pressable { Pressable() }
    static var quiet: Pressable { Pressable(quiet: true) }
}

/// The letter w in braille.
struct Mark: View {
    var body: some View {
        Canvas { c, size in
            let k = size.height / 28
            for (x, y, on) in [(5.0, 5.0, false), (5, 14, true), (5, 23, false), (14, 5, true), (14, 14, true), (14, 23, true)] {
                let r = on ? 3.6 : 1.5
                c.fill(Path(ellipseIn: CGRect(x: (x - r) * k, y: (y - r) * k, width: 2 * r * k, height: 2 * r * k)), with: .color(on ? .amber : Color(red: 0.478, green: 0.353, blue: 0.188)))
            }
        }
        .aspectRatio(19 / 28, contentMode: .fit)
        .accessibilityHidden(true)
    }
}

struct Wordmark: View {
    var body: some View {
        HStack(spacing: 10) {
            Mark().frame(height: 26)
            Text("Wander").font(.hyper(22, .bold, .title2))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Wander")
    }
}

/// A line of text for problems, read out when it changes.
struct Notice: View {
    var text: String
    var body: some View {
        if !text.isEmpty {
            Text(text)
                .font(.plain)
                .foregroundStyle(Color.chalk)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(Color.soot, in: .rect(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.bark, lineWidth: 2))
        }
    }
}
