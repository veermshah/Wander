import SwiftUI
import WanderKit

struct SignInView: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var new = false
    @State private var email = ""
    @State private var password = ""
    @State private var busy = false
    @State private var note = ""
    @FocusState private var at: Field?
    private enum Field { case email, password }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text(new ? "Create an account" : "Sign in").font(.page).accessibilityAddTraits(.isHeader)
                    Text(new ? "Your scans go to this account, and only you can open them." : "Use the same account on your phone and on your computer.").foregroundStyle(Color.dust)
                    field("Email") {
                        TextField("", text: $email).keyboardType(.emailAddress).textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .focused($at, equals: .email).submitLabel(.next).onSubmit { at = .password }
                    }
                    field(new ? "Password, at least 8 characters" : "Password") {
                        SecureField("", text: $password).textContentType(new ? .newPassword : .password).focused($at, equals: .password).submitLabel(.go).onSubmit { go() }
                    }
                    Notice(text: note)
                    Button(busy ? "One moment…" : new ? "Create account" : "Sign in") { go() }.buttonStyle(.solid).disabled(busy || !email.contains("@") || password.count < (new ? 8 : 1))
                    Button(new ? "I already have an account" : "Create an account") { new.toggle(); note = "" }.buttonStyle(.quiet)
                    if !new { Button("I forgot my password") { forgot() }.font(.row).foregroundStyle(Color.amber).frame(maxWidth: .infinity, minHeight: 48).disabled(busy) }
                }
                .padding(20)
            }
            .background(Color.ink)
            .scrollDismissesKeyboard(.interactively)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Close") { dismiss() } } }
        }
        .foregroundStyle(Color.chalk)
        .font(.plain)
        .preferredColorScheme(.dark)
    }
    private func field(_ name: String, @ViewBuilder _ input: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(name).font(.row).accessibilityHidden(true)
            input().accessibilityLabel(name)
                .padding(.horizontal, 14).frame(minHeight: 56)
                .background(Color.soot, in: .rect(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.dust.opacity(0.6), lineWidth: 1.5))
        }
    }
    private func go() {
        guard !busy, email.contains("@"), !password.isEmpty else { return }
        (busy, note) = (true, "")
        Task {
            do { try await model.signIn(email.trimmingCharacters(in: .whitespaces), password, new: new); dismiss() } catch { say(Service.words(error)) }
            busy = false
        }
    }
    private func forgot() {
        guard email.contains("@") else { at = .email; return say("Type your email first.") }
        busy = true
        Task {
            do { try await Service.cloud.forgot(email.trimmingCharacters(in: .whitespaces)); say("If there is an account for \(email), a link to choose a new password is on its way.") } catch { say(Service.words(error)) }
            busy = false
        }
    }
    private func say(_ text: String) {
        note = text
        AccessibilityNotification.Announcement(text).post()
    }
}
