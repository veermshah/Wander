import AVFoundation
import WanderKit

/// Speaks. What matters most cuts in; what waited too long is dropped, because it is no longer true.
@MainActor
final class Voice: NSObject, AVSpeechSynthesizerDelegate {
    private let mouth = AVSpeechSynthesizer()
    private var now: Cue?
    private var waiting: (cue: Cue, since: Date)?
    var heard: ((String) -> Void)?

    override init() {
        super.init()
        mouth.delegate = self
    }
    func open() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
        try? s.setActive(true)
    }
    func close() {
        mouth.stopSpeaking(at: .immediate)
        (now, waiting) = (nil, nil)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func say(_ cue: Cue) {
        if let now {
            if cue.text == now.text { return }
            if cue.rank > now.rank {
                waiting = nil
                self.now = nil
                mouth.stopSpeaking(at: .immediate)
            } else {
                if waiting == nil || cue.rank >= waiting!.cue.rank { waiting = (cue, .now) }
                return
            }
        }
        now = cue
        heard?(cue.text)
        let u = AVSpeechUtterance(string: cue.text)
        // The voice and speed someone chose for VoiceOver are the ones they can follow.
        u.prefersAssistiveTechnologySettings = true
        u.rate = min(AVSpeechUtteranceMaximumSpeechRate, AVSpeechUtteranceDefaultSpeechRate * 1.06)
        mouth.speak(u)
    }
    private func done(_ text: String) {
        guard now?.text == text else { return }
        now = nil
        if let w = waiting {
            waiting = nil
            if Date.now.timeIntervalSince(w.since) < (w.cue.rank == .info ? 2 : 3) { say(w.cue) }
        }
    }
    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) {
        let text = u.speechString
        Task { @MainActor in done(text) }
    }
}
