import AVFoundation
import Foundation
import Speech

func emit(_ object: [String: Any]) {
  guard var data = try? JSONSerialization.data(withJSONObject: object) else { return }
  data.append(10)
  FileHandle.standardOutput.write(data)
}

func fail(_ code: String, _ detail: String = "") {
  emit(["type": "error", "code": code, "detail": detail])
}

func loudness(_ buffer: AVAudioPCMBuffer) -> Float {
  guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
  var sum: Float = 0
  for i in 0..<Int(buffer.frameLength) { sum += data[i] * data[i] }
  let decibels = 20 * log10(max((sum / Float(buffer.frameLength)).squareRoot(), 1e-6))
  return min(1, max(0, (decibels + 52) / 40))
}

func firstChannel(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
  guard let source = buffer.floatChannelData?[0],
    let format = AVAudioFormat(standardFormatWithSampleRate: buffer.format.sampleRate, channels: 1),
    let mono = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: buffer.frameLength)
  else { return nil }
  mono.frameLength = buffer.frameLength
  let step = buffer.stride
  for i in 0..<Int(buffer.frameLength) { mono.floatChannelData![0][i] = source[i * step] }
  return mono
}

struct Failure: LocalizedError {
  let errorDescription: String?
}

func attempt(_ work: () throws -> Void) throws {
  var thrown: Error?
  let raised = guarded {
    do { try work() } catch { thrown = error }
  }
  if let problem = raised ?? thrown { throw problem }
}

let captureSettings: [String: Any] = [
  AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 32,
  AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false,
]

func pcm(_ sample: CMSampleBuffer) -> AVAudioPCMBuffer? {
  guard let description = sample.formatDescription else { return nil }
  let format = AVAudioFormat(cmAudioFormatDescription: description)
  let frames = AVAudioFrameCount(sample.numSamples)
  guard frames > 0, format.commonFormat == .pcmFormatFloat32, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return nil }
  buffer.frameLength = frames
  let status = CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: Int32(frames), into: buffer.mutableAudioBufferList)
  return status == noErr ? firstChannel(buffer) : nil
}

final class Microphone: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
  private let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "microphone")
  private let receive: (AVAudioPCMBuffer) -> Void

  static var all: [AVCaptureDevice] {
    AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified).devices
  }

  static func find(_ id: String?) -> AVCaptureDevice? {
    id.flatMap { id in all.first { $0.uniqueID == id } } ?? AVCaptureDevice.default(for: .audio)
  }

  init(_ device: AVCaptureDevice, receive: @escaping (AVAudioPCMBuffer) -> Void) throws {
    self.receive = receive
    super.init()
    let input = try AVCaptureDeviceInput(device: device)
    let output = AVCaptureAudioDataOutput()
    output.audioSettings = captureSettings
    guard session.canAddInput(input), session.canAddOutput(output) else { throw Failure(errorDescription: device.localizedName) }
    session.addInput(input)
    session.addOutput(output)
    output.setSampleBufferDelegate(self, queue: queue)
    queue.async { [session] in session.startRunning() }
  }

  func stop() {
    queue.async { [session] in session.stopRunning() }
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
    if let buffer = pcm(sample) { receive(buffer) }
  }
}

func deviceID(_ uid: String) -> AudioDeviceID? {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyTranslateUIDToDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var name = uid as CFString
  var device = AudioDeviceID(kAudioObjectUnknown)
  var size = UInt32(MemoryLayout<AudioDeviceID>.size)
  let status = withUnsafeMutablePointer(to: &name) {
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<CFString>.size), $0, &size, &device)
  }
  return status == noErr && device != kAudioObjectUnknown ? device : nil
}

final class Ear {
  private let queue = DispatchQueue(label: "ear")
  private var analyzer: SpeechAnalyzer?
  private var feed: AsyncStream<AnalyzerInput>.Continuation?
  private var target: AVAudioFormat?
  private var converter: AVAudioConverter?
  private var results: Task<Void, Never>?
  private var timer: DispatchSourceTimer?
  private var settled = ""
  private var draft = ""
  private var changed = Date()
  private var loud = Date.distantPast
  private var closing: Date?
  private var consumed = CMTime.zero
  private var reach = CMTime.zero
  var pause: TimeInterval = 1.1

  func start(language: String, hints: [String]) async throws {
    let wanted = Locale(identifier: language)
    guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: wanted) else {
      throw NSError(domain: "language", code: 1)
    }
    let transcriber = DictationTranscriber(
      locale: locale,
      contentHints: [],
      transcriptionOptions: [.punctuation],
      reportingOptions: [.volatileResults, .frequentFinalization],
      attributeOptions: [])
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      emit(["type": "downloading"])
      try await request.downloadAndInstall()
    }
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let context = AnalysisContext()
    context.contextualStrings[.general] = hints
    try await analyzer.setContext(context)
    target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
    try await analyzer.prepareToAnalyze(in: target)
    let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
    self.feed = feed
    self.analyzer = analyzer
    results = Task { [weak self] in
      do {
        for try await result in transcriber.results {
          let text = String(result.text.characters)
          self?.queue.async { self?.take(text, final: result.isFinal, range: result.range) }
        }
      } catch { fail("recognition", error.localizedDescription) }
    }
    try await analyzer.start(inputSequence: stream)
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: 0.1)
    timer.setEventHandler { [weak self] in self?.watch() }
    timer.resume()
    self.timer = timer
  }

  func hear(_ buffer: AVAudioPCMBuffer, level: Float) {
    queue.async { [self] in
      if level > 0.32 { loud = Date() }
      guard let target, let feed else { return }
      if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: target) }
      guard let converter else { return }
      let room = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 64
      guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: room) else { return }
      var given = false
      var error: NSError?
      converter.convert(to: out, error: &error) { _, status in
        status.pointee = given ? .noDataNow : .haveData
        given = true
        return buffer
      }
      if out.frameLength > 0 { feed.yield(AnalyzerInput(buffer: out)) }
    }
  }

  private func take(_ text: String, final: Bool, range: CMTimeRange) {
    if range.end <= consumed { return }
    reach = max(reach, range.end)
    if final {
      settled += text
      draft = ""
    } else {
      draft = text
    }
    let whole = (settled + draft).trimmingCharacters(in: .whitespacesAndNewlines)
    if whole.isEmpty { return }
    if closing == nil { changed = Date() }
    emit(["type": "partial", "text": whole])
    if final, closing != nil { deliver() }
  }

  private func watch() {
    let now = Date()
    if let closing {
      if now.timeIntervalSince(closing) > 0.7 { deliver() }
      return
    }
    guard !(settled + draft).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      now.timeIntervalSince(changed) > pause, now.timeIntervalSince(loud) > min(pause, 0.7)
    else { return }
    if draft.isEmpty { return deliver() }
    closing = now
    let analyzer = analyzer
    Task { try? await analyzer?.finalize(through: nil) }
  }

  private func deliver() {
    let text = (settled + draft).trimmingCharacters(in: .whitespacesAndNewlines)
    settled = ""
    draft = ""
    closing = nil
    consumed = reach
    if !text.isEmpty { emit(["type": "heard", "text": text]) }
  }

  func reset() {
    queue.async { [self] in
      settled = ""
      draft = ""
      closing = nil
      consumed = reach
    }
  }

  func stop() {
    timer?.cancel()
    feed?.finish()
    results?.cancel()
    let analyzer = analyzer
    Task { await analyzer?.cancelAndFinishNow() }
    self.analyzer = nil
    feed = nil
  }
}

final class Mouth {
  struct Line {
    let id: String
    let text: String
  }

  private let synthesizer = AVSpeechSynthesizer()
  private var lines: [Line] = []
  private var busy = false
  private var round = 0
  private var waiting = 0
  private var voice: AVSpeechSynthesisVoice?
  private var rate = AVSpeechUtteranceDefaultSpeechRate
  var play: ((AVAudioPCMBuffer, @escaping () -> Void) -> Void)?
  var silence: (() -> Void)?
  var speaking: Bool { waiting > 0 }

  static func voices(_ language: String) -> [AVSpeechSynthesisVoice] {
    AVSpeechSynthesisVoice.speechVoices()
      .filter { $0.language.hasPrefix(language.prefix(2)) && !$0.voiceTraits.contains(.isNoveltyVoice) }
      .sorted { $0.quality.rawValue > $1.quality.rawValue }
  }

  func configure(language: String, voice id: String?, rate: Double?) {
    let all = Mouth.voices(language)
    voice = all.first { $0.identifier == id } ?? all.first ?? AVSpeechSynthesisVoice(language: language)
    if let rate { self.rate = AVSpeechUtteranceDefaultSpeechRate * Float(min(1.6, max(0.6, rate))) }
  }

  func say(_ line: Line) {
    waiting += 1
    lines.append(line)
    next()
  }

  func hush() {
    round += 1
    waiting = 0
    lines = []
    busy = false
    synthesizer.stopSpeaking(at: .immediate)
    silence?()
  }

  private func next() {
    guard !busy, !lines.isEmpty else { return }
    busy = true
    let line = lines.removeFirst()
    let current = round
    let utterance = AVSpeechUtterance(string: line.text)
    utterance.voice = voice
    utterance.rate = rate
    var last: AVAudioPCMBuffer?
    var finished = false
    let push = { [self] (buffer: AVAudioPCMBuffer, done: @escaping () -> Void) in play?(buffer, done) }
    synthesizer.write(utterance) { [weak self] raw in
      guard let self, self.round == current, !finished, let pcm = raw as? AVAudioPCMBuffer else { return }
      if pcm.frameLength > 0 {
        if let last { push(last) {} }
        last = Mouth.floating(pcm)
        return
      }
      finished = true
      let end = {
        DispatchQueue.main.async {
          guard self.round == current else { return }
          self.waiting -= 1
          emit(["type": "spoken", "id": line.id])
          if self.waiting == 0 { emit(["type": "quiet"]) }
        }
      }
      if let last { push(last, end) } else { end() }
      DispatchQueue.main.async {
        guard self.round == current else { return }
        self.busy = false
        self.next()
      }
    }
  }

  private static func floating(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let format = AVAudioFormat(standardFormatWithSampleRate: buffer.format.sampleRate, channels: 1),
      let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: buffer.frameLength)
    else { return nil }
    if buffer.format == format {
      out.frameLength = buffer.frameLength
      memcpy(out.floatChannelData![0], buffer.floatChannelData![0], Int(buffer.frameLength) * 4)
      return out
    }
    guard let converter = AVAudioConverter(from: buffer.format, to: format) else { return nil }
    try? converter.convert(to: out, from: buffer)
    return out
  }
}

final class Voice {
  private var engine = AVAudioEngine()
  private var player = AVAudioPlayerNode()
  private var ear: Ear?
  private let mouth = Mouth()
  private var cancels = false
  private var listening = false
  private var muted = false
  private var opened = false
  private var chosen: String?
  private var source: Microphone?
  private var plain = false
  private var sounded = false
  private var session = 0
  private var broken: [AVAudioEngine] = []
  private var speech: AVAudioFormat?
  private var stamps = ["in": Date.distantPast, "out": Date.distantPast]
  private let rehearsal: String?
  private let quiet: Bool

  init(rehearsal: String?, quiet: Bool) {
    self.rehearsal = rehearsal
    self.quiet = quiet
    mouth.play = { [weak self] buffer, done in self?.play(buffer, done) }
    mouth.silence = { [weak self] in
      guard let self, self.opened else { return }
      self.player.stop()
    }
    NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] note in
      guard let self, self.opened, (note.object as? AVAudioEngine) === self.engine, !self.engine.isRunning else { return }
      self.reopen()
    }
  }

  private func level(_ side: String, _ value: Float) {
    DispatchQueue.main.async { [self] in
      let now = Date()
      guard now.timeIntervalSince(stamps[side]!) > 0.045 else { return }
      stamps[side] = now
      emit(["type": "level", "side": side, "value": Double((value * 100).rounded()) / 100])
    }
  }

  private func open() throws {
    close()
    let live = listening && rehearsal == nil
    if live && !plain {
      for pause in [0, 0.3] {
        if pause > 0 { Thread.sleep(forTimeInterval: pause) }
        do {
          try attempt { try build(cancelling: true) }
          opened = true
          return expectSound()
        } catch {
          FileHandle.standardError.write(Data("echo cancellation unavailable: \(error.localizedDescription)\n".utf8))
          broken.append(engine)
        }
      }
      plain = true
    }
    try attempt { try build(cancelling: false) }
    opened = true
    if live {
      guard let device = Microphone.find(chosen) else { throw Failure(errorDescription: "No microphone connected.") }
      source = try Microphone(device) { [weak self] in self?.captured($0) }
      expectSound()
    }
  }

  private func expectSound() {
    session += 1
    let current = session
    DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
      guard let self, self.session == current, self.listening, self.opened, !self.sounded else { return }
      if self.plain { return emit(["type": "silent", "microphone": Microphone.find(self.chosen)?.localizedName ?? ""]) }
      self.plain = true
      self.reopen()
    }
  }

  private func reopen() {
    if mouth.speaking {
      mouth.hush()
      emit(["type": "cut"])
    }
    do { try open() } catch { fail("audio", error.localizedDescription) }
  }

  private func build(cancelling: Bool) throws {
    engine = AVAudioEngine()
    player = AVAudioPlayerNode()
    if cancelling {
      try engine.inputNode.setVoiceProcessingEnabled(true)
      engine.inputNode.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
      if let chosen, var device = deviceID(chosen) {
        guard let unit = engine.inputNode.audioUnit,
          AudioUnitSetProperty(
            unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 1, &device, UInt32(MemoryLayout<AudioDeviceID>.size)) == noErr
        else { throw Failure(errorDescription: "could not select the microphone") }
      }
    }
    cancels = cancelling
    engine.attach(player)
    let format = speech ?? AVAudioFormat(standardFormatWithSampleRate: 22050, channels: 1)!
    speech = format
    engine.connect(player, to: engine.mainMixerNode, format: format)
    if quiet { engine.mainMixerNode.outputVolume = 0 }
    player.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self] buffer, _ in
      guard let self, self.mouth.speaking else { return }
      self.level("out", loudness(buffer))
    }
    if cancelling {
      let format = engine.inputNode.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { throw Failure(errorDescription: "the microphone format is empty") }
      engine.inputNode.installTap(onBus: 0, bufferSize: 4800, format: nil) { [weak self] buffer, _ in
        guard let mono = firstChannel(buffer) else { return }
        self?.captured(mono)
      }
    }
    engine.prepare()
    try engine.start()
  }

  private func captured(_ buffer: AVAudioPCMBuffer) {
    if !sounded, let data = buffer.floatChannelData?[0], (0..<Int(buffer.frameLength)).contains(where: { data[$0] != 0 }) {
      sounded = true
      emit(["type": "sound"])
    }
    if muted || (!cancels && mouth.speaking) { return }
    let value = loudness(buffer)
    level("in", value)
    ear?.hear(buffer, level: value)
  }

  private func close() {
    guard opened else { return }
    opened = false
    source?.stop()
    source = nil
    engine.stop()
    player.removeTap(onBus: 0)
    if cancels { engine.inputNode.removeTap(onBus: 0) }
  }

  private func play(_ buffer: AVAudioPCMBuffer, _ done: @escaping () -> Void) {
    if speech != buffer.format, opened {
      speech = buffer.format
      engine.disconnectNodeOutput(player)
      engine.connect(player, to: engine.mainMixerNode, format: buffer.format)
    }
    if !opened {
      speech = buffer.format
      do { try open() } catch { return fail("audio", error.localizedDescription) }
    }
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in done() }
    if !player.isPlaying {
      do { try attempt { player.play() } } catch { fail("audio", error.localizedDescription) }
    }
  }

  private func permitted() async -> Bool {
    if rehearsal != nil { return true }
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return true
    case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
    default: return false
    }
  }

  private func listen(_ command: [String: Any]) {
    if listening { return }
    listening = true
    plain = false
    sounded = false
    Task { @MainActor in
      guard await permitted() else {
        listening = false
        return fail("microphone")
      }
      let ear = Ear()
      if let pause = command["pause"] as? Double { ear.pause = min(4, max(0.5, pause)) }
      do {
        try await ear.start(language: command["language"] as? String ?? "tr-TR", hints: command["hints"] as? [String] ?? [])
        self.ear = ear
        try open()
        emit(["type": "listening", "cancels": cancels])
        if let rehearsal { rehearse(rehearsal) }
      } catch {
        listening = false
        ear.stop()
        fail((error as NSError).domain == "language" ? "language" : "listen", error.localizedDescription)
      }
    }
  }

  private func rehearse(_ path: String) {
    Thread.detachNewThread { [weak self] in
      let asset = AVURLAsset(url: URL(fileURLWithPath: path))
      guard let track = asset.tracks(withMediaType: .audio).first, let reader = try? AVAssetReader(asset: asset) else { return fail("audio", path) }
      let output = AVAssetReaderTrackOutput(track: track, outputSettings: captureSettings)
      reader.add(output)
      reader.startReading()
      let silent = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!, frameCapacity: 2400)!
      silent.frameLength = 2400
      while let self, self.listening {
        let buffer = output.copyNextSampleBuffer().flatMap(pcm) ?? silent
        self.captured(buffer)
        Thread.sleep(forTimeInterval: Double(buffer.frameLength) / buffer.format.sampleRate)
      }
    }
  }

  func handle(_ command: [String: Any]) {
    switch command["cmd"] as? String {
    case "configure":
      let microphone = command["microphone"] as? String
      if microphone != chosen {
        chosen = microphone
        plain = false
        sounded = false
        if listening, opened { reopen() }
      }
      mouth.configure(
        language: command["language"] as? String ?? "tr-TR", voice: command["voice"] as? String, rate: command["rate"] as? Double)
    case "voices":
      let list = Mouth.voices(command["language"] as? String ?? "tr-TR")
      emit(["type": "voices", "voices": list.map { ["id": $0.identifier, "name": $0.name, "quality": $0.quality.rawValue] }])
    case "microphones":
      emit([
        "type": "microphones", "system": AVCaptureDevice.default(for: .audio)?.localizedName ?? "",
        "microphones": Microphone.all.map { ["id": $0.uniqueID, "name": $0.localizedName] },
      ])
    case "listen": listen(command)
    case "mute":
      muted = command["on"] as? Bool ?? true
      ear?.reset()
    case "say":
      if let id = command["id"] as? String, let text = command["text"] as? String { mouth.say(.init(id: id, text: text)) }
    case "hush": mouth.hush()
    default: fail("command")
    }
  }

  func end() {
    mouth.hush()
    ear?.stop()
    close()
  }
}

let arguments = CommandLine.arguments
let rehearsal = arguments.firstIndex(of: "--file").flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil }
let voice = Voice(rehearsal: rehearsal, quiet: arguments.contains("--quiet"))
signal(SIGPIPE, SIG_IGN)
Thread.detachNewThread {
  while let line = readLine() {
    guard let command = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { continue }
    DispatchQueue.main.async { voice.handle(command) }
  }
  DispatchQueue.main.async {
    voice.end()
    exit(0)
  }
}
emit(["type": "ready"])
RunLoop.main.run()
