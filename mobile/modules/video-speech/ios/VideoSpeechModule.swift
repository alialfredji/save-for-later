import AVFoundation
import ExpoModulesCore
import Speech

private enum VideoSpeechError: LocalizedError {
  case emptyTranscript
  case invalidFile
  case modelUnavailable
  case requiresIOS26

  var errorDescription: String? {
    switch self {
    case .emptyTranscript: return "No speech was recognized in this video"
    case .invalidFile: return "The video has no supported audio track"
    case .modelUnavailable: return "The on-device speech model is unavailable for this language"
    case .requiresIOS26: return "Video transcription requires iOS 26 or later"
    }
  }
}

public class VideoSpeechModule: Module {
  private var activeTask: Task<String, Error>?
  private let taskLock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("VideoSpeech")

    Function("isAvailable") {
      if #available(iOS 26.0, *) { return SpeechTranscriber.isAvailable }
      return false
    }

    Function("cancel") {
      self.taskLock.lock()
      let task = self.activeTask
      self.taskLock.unlock()
      task?.cancel()
    }

    AsyncFunction("transcribeFile") { (uri: String, localeIdentifier: String) async throws -> String in
      guard #available(iOS 26.0, *) else { throw VideoSpeechError.requiresIOS26 }
      let task = Task { try await self.transcribeFile(uri: uri, localeIdentifier: localeIdentifier) }
      self.taskLock.lock()
      self.activeTask = task
      self.taskLock.unlock()
      defer {
        self.taskLock.lock()
        self.activeTask = nil
        self.taskLock.unlock()
      }
      return try await task.value
    }
  }

  @available(iOS 26.0, *)
  private func transcribeFile(uri: String, localeIdentifier: String) async throws -> String {
    guard let fileURL = URL(string: uri), fileURL.isFileURL else { throw VideoSpeechError.invalidFile }
    let requested = Locale(identifier: localeIdentifier)
    guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: requested) else {
      throw VideoSpeechError.modelUnavailable
    }
    let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
    if await AssetInventory.status(forModules: [transcriber]) != .installed {
      guard let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) else {
        throw VideoSpeechError.modelUnavailable
      }
      try await request.downloadAndInstall()
    }
    try Task.checkCancellation()
    let audioFile: AVAudioFile
    do { audioFile = try AVAudioFile(forReading: fileURL) }
    catch { throw VideoSpeechError.invalidFile }

    async let transcription: String = {
      var combined = AttributedString()
      for try await result in transcriber.results { combined.append(result.text) }
      return String(combined.characters).trimmingCharacters(in: .whitespacesAndNewlines)
    }()
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    do {
      if let lastSample = try await analyzer.analyzeSequence(from: audioFile) {
        try Task.checkCancellation()
        try await analyzer.finalizeAndFinish(through: lastSample)
      } else {
        await analyzer.cancelAndFinishNow()
      }
    } catch {
      await analyzer.cancelAndFinishNow()
      throw error
    }
    let text = try await transcription
    guard !text.isEmpty else { throw VideoSpeechError.emptyTranscript }
    return text
  }
}
