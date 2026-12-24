import Photos
import PhotosUI
import UniformTypeIdentifiers
import SwiftUI

private struct VideoMenu: Decodable {
  struct Version: Decodable, Identifiable {
    let id, businessId, state, prompt: String
    let idea, message: String?
    let preview: Bool?
    var active: Bool { !["preview","review","failed","material"].contains(state) }
  }
  let director: [Version]?
  struct ContextItem: Decodable, Identifiable { let id, businessId, label: String }
  let smartDirector: Bool?
  let aiDirector: Bool?
  let promptReview: Bool?
  let products, conversations: [ContextItem]?
  struct Workspace: Decodable, Identifiable { let id, name: String }
  struct Source: Decodable, Identifiable { let id, businessId, kind, label: String }
  struct Option: Decodable, Identifiable {
    let id, label: String
    let durations: [Int]
    let resolutions, aspects: [String]
    let audio: Bool
    let min, max: Int
  }
  struct Take: Decodable, Identifiable { let id, businessId, label, createdAt: String; let duration: String? }
  let takes: [Take]?
  struct Job: Decodable, Identifiable {
    let review: String?
    let id, headline, status, tier, aspect: String
    let campaignId, creativeId, publication: String?
    var pending: Bool { ["queued", "polling", "rendering", "submitting"].contains(status) }
  }
  let options: [Option]
  let businesses: [Workspace]
  let sources: [Source]
  let jobs: [Job]
  let paidEnabled: Bool
}

struct VideoAction: View {
  @EnvironmentObject private var model: AppModel
  var campaign: Campaign? = nil
  var source: String? = nil
  var workspace: String? = nil
  var conversationId: String? = nil
  var home = false
  var row = false
  var library = false
  @State private var open = false
  var body: some View {
    Button {
      open = true
    } label: {
      if home {
        StudioShortcut(icon: "play.rectangle.fill",
                       title: Copy.text("Video Studio", "استوديو الفيديو", language: model.language),
                       detail: Copy.text("Create or watch", "أنشئ أو شاهد", language: model.language))
      } else if library {
        Image(systemName: "play.rectangle.on.rectangle")
          .accessibilityLabel(Copy.text("My videos", "فيديوهاتي", language: model.language))
      } else if row {
        WorkspaceRow(
          icon: "film",
          title: Copy.text("Video Studio", "استوديو الفيديو", language: model.language),
          showsDisclosure: true)
      } else {
        Label(
          Copy.text("Create Video", "إنشاء فيديو", language: model.language), systemImage: "film"
        )
        .appFont(.fieldLabel, weight: .semibold).foregroundStyle(AppColor.primary)
      }
    }.buttonStyle(.plain)
      .sheet(isPresented: $open) {
        VideoStudio(campaign: campaign, source: source, workspace: workspace, conversationId: conversationId, library: library)
      }
  }
}

// One validation path for the action label, preview, and submission.
// A paid text-only draft needs neither a product photo nor a written prompt.
enum VideoRequirement: Hashable {
  case workspace, model, photos, contact, narration

  static func missing(workspace: String, basic: Bool, paidEnabled: Bool,
                      usePhotos: Bool, photoCount: Int, contact: AdContactDraft,
                      narration: String, duration: Int) -> Self? {
    if workspace.isEmpty { return .workspace }
    if !basic && !paidEnabled { return .model }
    if (basic || usePhotos) && photoCount == 0 { return .photos }
    if !contact.valid(for: workspace) { return .contact }
    if narration.utf16.count > duration * 18 { return .narration }
    return nil
  }
}

private struct VideoStudio: View {
  @EnvironmentObject private var model: AppModel
  @Environment(\.dismiss) private var dismiss
  @State private var showLibrary: Bool
  @State private var menu: VideoMenu?
  @State private var note = ""
  @State private var directorPicker: PhotosPickerItem?
  @State private var editID: String?
  @State private var directorBusy = false
  @State private var workspace: String
  private let suggestedSource: String?
  @State private var references: [String] = []
  @State private var usePhotos = false
  @State private var baseTake = ""
  private var imageMode: Bool { baseTake.isEmpty && (tier == "basic" || usePhotos) }
  private func missing(_ state: VideoMenu) -> VideoRequirement? {
    VideoRequirement.missing(workspace: workspace, basic: tier == "basic",
      paidEnabled: state.paidEnabled, usePhotos: usePhotos, photoCount: baseTake.isEmpty ? references.count : 1,
      contact: contact, narration: scripted ? voiceover : "", duration: duration)
  }

  private func nextStep(_ requirement: VideoRequirement) -> String {
    switch requirement {
    case .workspace: return copy("Reload workspace", "إعادة تحميل مساحة العمل")
    case .model: return copy("Select an available model", "اختر نموذجاً متاحاً")
    case .photos:
      return tier == "basic"
        ? copy("Basic needs a photo. Choose one or switch models.", "يتطلب Basic صورة. اختر صورة أو غيّر النموذج.")
        : copy("Choose a photo or switch to Text only", "اختر صورة أو غيّر المصدر إلى النص فقط")
    case .contact:
      if contact.workspace == workspace && !contact.method.isEmpty {
        return copy("Check the contact number or website", "راجع رقم التواصل أو رابط الموقع")
      }
      return copy("Choose a contact method or No contact details", "اختر وسيلة التواصل أو «بدون معلومات تواصل»")
    case .narration:
      return copy("Shorten the narration", "اختصر نص التعليق") + " · \(voiceover.utf16.count)/\(duration * 18)"
    }
  }
  private struct Craft: Decodable {
    let camera, lighting, transition, continuity, soundCue: String
  }
  private struct Draft: Decodable {
    let craft: Craft?
    let prompt, reviewKey: String
    let cuts: [Double]?
    let scenes, titles: [String]?
    let opening: String?
    let idea, sound, narration, proof: String?
    let thumbs: [String]?
    let maximumCost: Double?
  }
  @State private var prompt = ""
  @State private var context: String
  @State private var draft: Draft?
  @State private var pendingBody: [String: Any] = [:]
  @State private var approvedText = ""
  @State private var approvedOpening = ""
  private let initialContext: String
  private let initialWorkspace: String
  @State private var headline: String
  @State private var offer: String
  @State private var contact = AdContactDraft()
  @State private var tier = "basic"
  @State private var duration = 5
  @State private var aspect = "9:16"
  @State private var resolution = "1080p"
  @State private var audio = false
  @State private var separateOpening = false
  @State private var dialect = "auto"
  @State private var speaker = "auto"
  @State private var hook = ""
  @State private var detailTitle = ""
  @State private var clipStart = 0
  @State private var smart = true
  @State private var suggestVoice = true
  private var canDirect: Bool { tier == "basic" || menu?.aiDirector == true }
  private var autoEdit: Bool { smart && directed && canDirect && menu?.smartDirector == true }
  private var autoNarrate: Bool { autoEdit && suggestVoice && tier == "premium" && audio && recording == nil && voiceover.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty }
  @State private var directed = true
  @State private var soundtrack = true
  @State private var clips: [String] = []
  @State private var previewText = ""
  private struct Plan: Decodable { let scenes: [String]?; let cuts: [Double]; let titles: [String]; let maximumCost: Double }
  @State private var style = "auto"
  @State private var lockProduct = false
  @State private var importVoice = false
  @State private var recording: Data?
  @State private var recordingName = ""
  @State private var voiceover = ""
  private var scripted: Bool { recording != nil || (tier == "premium" && audio) }
  @ViewBuilder private func originalPicker(_ state: VideoMenu) -> some View {
    let originals = (state.takes ?? []).filter { $0.businessId == workspace && ["5","8","10"].contains($0.duration ?? "") }
    if !originals.isEmpty {
      Picker(copy("Edit source","مصدر المونتاج"),selection:$baseTake) {
        Text(copy("Product photos","صور المنتج")).tag("")
        ForEach(originals) { take in
          Text(take.label + " · " + (take.duration ?? "") + "s · " + String(take.createdAt.prefix(10))).tag(take.id)
        }
      }.onChange(of:baseTake) { _, id in
        guard tier == "basic" else { return }
        duration = Int(originals.first { $0.id == id }?.duration ?? "5") ?? 5
        clips = []
        clipStart = 0
      }
      if !baseTake.isEmpty {
        Text(copy("Reuse the original without audio. Add music or a recording for free.","نستخدم المقطع الأصلي بدون صوت. يمكنك إضافة موسيقى أو تسجيل مجانًا.")).appFont(.caption)
      }
    }
  }
  private func resetMedia() {
    if !baseTake.isEmpty && tier == "basic" { duration = 5 }
    baseTake = ""
    references = []
    clips = []
    separateOpening = false
    usePhotos = false
    lockProduct = false
    recording = nil
    voiceover = ""
    audio = false
  }
  @State private var upload: PhotosPickerItem?
  @State private var error = ""
  @State private var busy = false
  @State private var confirmation: Approval?
  @State private var poll = UUID()
  private let path = "/api/video-studio"

  private struct Approval: Identifiable {
    let id = UUID()
    let body: [String: Any]
    let quote: ServerMediaQuote
    let details: String?
  }
  init(campaign: Campaign?, source: String?, workspace: String?, conversationId: String?, library: Bool = false) {
    _showLibrary = State(initialValue: library)
    _workspace = State(initialValue: campaign?.businessId ?? workspace ?? "")
    let selected =
      source ?? campaign?.productPhotoAssetId ?? campaign?.referenceAssetIds.first
      ?? campaign?.creatives.first(where: { $0.kind == "image" })?.id
    suggestedSource = selected
    let finishedAd = campaign?.creatives.contains { $0.kind == "image" && $0.id == selected } == true
    let title = campaign?.assistantBrief?.headline ?? campaign?.productName ?? ""
    _headline = State(initialValue: finishedAd ? "" : String(title.prefix(70)))
    _offer = State(initialValue: finishedAd ? "" : String((campaign?.offer ?? "").prefix(52)))
    initialWorkspace = campaign?.businessId ?? workspace ?? ""
    let selectedContext = campaign.map { "campaign:" + $0.id } ?? conversationId.map { "conversation:" + $0 } ?? ""
    initialContext = selectedContext
    _context = State(initialValue: selectedContext)
  }
  private func copy(_ en: String, _ ar: String) -> String {
    Copy.text(en, ar, language: model.language)
  }
  var body: some View {
    NavigationStack {
      ScrollViewReader { reader in
        studioList(reader)
      }
      .safeAreaInset(edge: .top, spacing: 0) {
        if draft == nil, let menu {
          Picker(copy("Video Studio", "استوديو الفيديو"), selection: $showLibrary) {
            Text(copy("Create", "إنشاء")).tag(false)
            Text(copy("My videos", "فيديوهاتي") + (menu.jobs.isEmpty ? "" : " (\(menu.jobs.count))")).tag(true)
          }
          .pickerStyle(.segmented).disabled(busy)
          .padding(.horizontal, AppSpacing.lg).padding(.vertical, AppSpacing.xs)
          .background(AppColor.background)
        }
      }
      .scrollContentBackground(.hidden).background(AppColor.background)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(copy("Video Studio", "استوديو الفيديو")).navigationBarTitleDisplayMode(
        .inline
      )
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button(copy("Done", "تم")) { dismiss() } }
      }
      .fileImporter(isPresented: $importVoice, allowedContentTypes: [.mp3, .wav, .mpeg4Audio]) { result in
        do {
          let url = try result.get()
          let scoped = url.startAccessingSecurityScopedResource()
          defer { if scoped { url.stopAccessingSecurityScopedResource() } }
          let file = try FileHandle(forReadingFrom: url)
          defer { try? file.close() }
          guard let data = try file.read(upToCount: 2_097_153), !data.isEmpty, data.count <= 2_097_152 else {
            throw APIError.message(copy("Choose a recording up to 2 MB.", "اختر تسجيلاً حتى ٢ ميغابايت."))
          }
          recording = data
          recordingName = url.lastPathComponent
          audio = false
          voiceover = ""
          error = ""
        } catch { self.error = error.localizedDescription }
      }
      .refreshable { await refresh() }
      .task(id: poll) {
        await refresh()
        while menu?.jobs.contains(where: { $0.pending }) == true && !Task.isCancelled {
          do { try await Task.sleep(for: .seconds(6)) } catch { return }
          await refresh()
        }
      }
      .alert(item: $confirmation) { choice in
        let value = String(format: "$%.2f", choice.quote.maximumCost)
        let note = choice.quote.budget.adminExempt == true
          ? copy("Admin · No balance deducted","مدير · بدون خصم من الرصيد") + "\n" : ""
        return Alert(
          title: Text(copy("Approve up to ", "الموافقة على حد أقصى ") + value),
          message: Text(
            note + (choice.details ?? copy("One paid video. No automatic retry.", "فيديو مدفوع واحد دون إعادة تلقائية."))),
          primaryButton: .default(Text(copy("Approve", "موافقة"))) {
            var body = choice.body
            body["quoteId"] = choice.quote.quoteId
            body["maximumCost"] = choice.quote.maximumCost
            body["authorizePaid"] = true
            if choice.details != nil { body["approveBoth"] = true }
            Task { await submit(body) }
          }, secondaryButton: .cancel())
      }
    }
  }
  private func studioList(_ reader: ScrollViewProxy) -> some View {
    List {
      if let draft {
        reviewControls(draft)
      } else if let menu {
        if let versions = menu.director {
          directorPanel(versions.filter { $0.businessId == workspace })
        }
        if showLibrary {
          if !error.isEmpty { Text(error).foregroundStyle(AppColor.destructive) }
          if menu.jobs.isEmpty {
            AppEmptyState(systemImage: "film",
                          message: copy("Your videos will appear here.", "ستظهر فيديوهاتك هنا."),
                          actionTitle: copy("Create a video", "أنشئ فيديو")) { showLibrary = false }
              .listRowBackground(Color.clear)
          }
          ForEach(menu.jobs) { job in StudioResult(job: job) }
        } else if let option = menu.options.first(where: { $0.id == tier }) {
          controls(menu, option, reader)
        }
      } else if error.isEmpty {
        ProgressView()
      }
      if menu == nil && !error.isEmpty {
        AppEmptyState(systemImage: "film", message: error,
                      actionTitle: copy("Try again", "حاول مجددًا")) {
          error = ""
          Task { await refresh() }
        }
      }
    }
    .id(showLibrary)
  }

  @ViewBuilder private func controls(_ state: VideoMenu, _ option: VideoMenu.Option, _ reader: ScrollViewProxy) -> some View {
    Group {
      Section(copy("Video style", "أسلوب الفيديو")) {
        if state.businesses.count > 1 {
          Picker(copy("Workspace", "مساحة العمل"), selection: $workspace) {
            ForEach(state.businesses) { Text($0.name).tag($0.id) }
          }.onChange(of: workspace) { _, _ in
            resetMedia()
            context = ""
            prompt = ""
            headline = ""
            offer = ""
          }
        }
        Picker(copy("Model", "النموذج"), selection: $tier) {
          ForEach(state.options) { Text($0.label).tag($0.id) }
        }.id(VideoRequirement.model).onChange(of: tier) { _, id in
          if let o = state.options.first(where: { $0.id == id }) {
            duration = o.durations.first ?? duration
            resolution = o.resolutions.last ?? "720p"
            if !o.aspects.contains(aspect) { aspect = o.aspects.first ?? aspect }
            resetMedia()
          }
        }
        if tier != "basic" && !state.paidEnabled {
          Text(
            copy(
              "Paid video is off. Basic is available.", "الفيديو المدفوع متوقف. يمكنك استخدام Basic.")
          ).appFont(.caption)
        }
        if tier != "basic" {
          Picker(copy("Create from", "إنشاء من"), selection: $usePhotos) {
            Text(copy("Text only", "النص فقط")).tag(false)
            Text(copy("Reference images", "صور مرجعية")).tag(true)
          }.pickerStyle(.segmented)
            .onChange(of: usePhotos) { _, _ in references = []; lockProduct = false; separateOpening = false; clips = [] }
          if usePhotos {
            Toggle(copy("Keep original product", "تثبيت المنتج الأصلي"), isOn: $lockProduct)
              .onChange(of: lockProduct) { _, enabled in
                if enabled { references = Array(references.prefix(1)); separateOpening = false }
              }
            if lockProduct {
              Text(copy("Generate only the background from text. Uses the first photo and text pricing.",
                "توليد الخلفية فقط مع تثبيت الصورة الأولى بسعر التوليد النصي.")).appFont(.caption)
            }
          }
          if tier == "economy" {
            Text(imageMode && !lockProduct ? "Kling 2.5 Turbo Standard" : "Kling 2.5 Turbo Pro").appFont(.caption)
          }
        }
        Picker(copy("Creative style", "أسلوب الإخراج"), selection: $style) {
          Text(copy("Auto", "تلقائي حسب الإعلان")).tag("auto")
          Text(copy("Luxury", "فخامة")).tag("luxury")
          Text(copy("Lifestyle", "أسلوب حياة")).tag("lifestyle")
          Text(copy("Business", "أعمال")).tag("business")
        }
        if tier == "basic" && directed { originalPicker(state) }
        if imageMode {
          photoControls(state, option)
        } else if baseTake.isEmpty {
          Text(copy("AdPilot drafts the scene from your workspace or chosen conversation. You can edit it before approval.", "يكتب AdPilot المشهد من معلومات متجرك أو المحادثة التي تختارها. تقدر تعدّله قبل الموافقة."))
            .appFont(.caption)
        }
        editControls(state)
      }
      Section(copy("Ad copy", "نص الإعلان")) {
        if tier != "basic" || directed {
          if imageMode && !references.isEmpty {
            Text(copy(
              "Use clear product views. We use relevant catalog details and past campaigns to plan a new scene. Check details and logos before publishing.",
              "اختر صورًا واضحة للمنتج. نستفيد من الكتالوج وحملاتك السابقة عند توفرها لابتكار مشهد جديد. راجع التفاصيل والشعار قبل النشر."
            )).appFont(.caption)
          }
          if tier != "basic" { contextControls(state) }
          adTextField(copy("Your idea (optional)", "فكرتك (اختياري)"), text: $prompt)
        }
        adTextField(copy("Headline", "عنوان الإعلان"), text: $headline)
        adTextField(copy("Price or offer", "السعر أو العرض"), text: $offer)
      }
      Section(copy("Picture and sound", "الصورة والصوت")) {
        Picker(copy("Length", "المدة"), selection: $duration) {
          ForEach(baseTake.isEmpty ? option.durations.filter { directed || $0 <= 10 } : [duration], id: \.self) { Text("\($0)s").tag($0) }
        }
        Picker(copy("Aspect", "الأبعاد"), selection: $aspect) {
          ForEach(option.aspects, id: \.self) { Text($0).tag($0) }
        }
        Picker(copy("Resolution", "الدقة"), selection: $resolution) {
          ForEach(option.resolutions, id: \.self) { Text($0).tag($0) }
        }
        soundControls(option)
      }
      Section {
        AdContactPicker(workspace: workspace, choice: $contact)
          .id(VideoRequirement.contact)
        if let requirement = missing(state) {
          Button {
            if requirement == .workspace {
              Task { await refresh() }
            } else {
              withAnimation { reader.scrollTo(requirement, anchor: .center) }
            }
          } label: {
            Label(nextStep(requirement), systemImage: "exclamationmark.circle")
              .multilineTextAlignment(.leading).frame(minHeight: 44)
          }.buttonStyle(.borderless)
        }
        if directed && !autoEdit && state.takes != nil {
          Button(copy("Preview scene plan · free", "معاينة تسلسل المشاهد مجانًا")) { Task { await prepare(preview: true) } }
            .disabled(busy || missing(state) != nil)
            .alert(copy("Scene plan", "تسلسل المشاهد"), isPresented: Binding(get: { !previewText.isEmpty }, set: { if !$0 { previewText = "" } })) { Button(copy("Done", "تم")) { previewText = "" } } message: { Text(previewText) }
        }
        AppButton(
          autoEdit && tier != "basic" ? copy("Plan with OpenAI","إعداد الفكرة مع OpenAI") :
            autoEdit ? copy("Review director’s plan","مراجعة خطة المخرج") : tier == "basic"
            ? copy("Create video · Free", "إنشاء فيديو · مجاناً")
            : copy("Prepare and review prompt", "إعداد البرومبت ومراجعته"), isLoading: busy,
          isEnabled: !busy && missing(state) == nil
        ) {
          Task { await prepare() }
        }
        if !error.isEmpty { Text(error).foregroundStyle(AppColor.destructive).appFont(.caption) }
      }
    }.disabled(busy)
  }
  private func adTextField(_ title: String, text: Binding<String>) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).appFont(.caption, weight: .medium)
        .foregroundStyle(AppColor.mutedForeground)
        .accessibilityHidden(true)
      TextField("", text: text, axis: .vertical)
        .lineLimit(1...6)
        .accessibilityLabel(title)
        .appFont(.body)
        .padding(.horizontal, AppSpacing.sm)
        .padding(.vertical, AppSpacing.xs)
        .background(AppColor.input, in: RoundedRectangle(cornerRadius: AppRadius.field))
        .overlay(RoundedRectangle(cornerRadius: AppRadius.field).stroke(AppColor.border))
    }
  }
  @ViewBuilder private func soundControls(_ option: VideoMenu.Option) -> some View {
    if option.audio && recording == nil {
      Toggle(copy("Generate audio", "توليد الصوت"), isOn: $audio)
      if tier == "professional" && audio {
        Text(copy("For Arabic narration use your recording or Premium.",
          "للتعليق العربي ارفع تسجيلك أو اختر Premium.")).appFont(.caption)
      }
    }
    if recording == nil {
      Button { importVoice = true } label: {
        Label(copy("Add voiceover", "إضافة تسجيل صوتي"), systemImage: "waveform")
      }.buttonStyle(.borderless)
      Text("MP3 · WAV · M4A · 2 MB · \(duration)s").appFont(.caption)
    } else {
      Text(recordingName).lineLimit(1)
      Button(copy("Remove voiceover", "إزالة التسجيل")) {
        recording = nil
        voiceover = ""
      }.buttonStyle(.borderless)
    }
    if autoEdit && scripted && recording == nil && voiceover.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
      Toggle(copy("Suggest narration for approval","اقتراح تعليق صوتي للموافقة"),isOn:$suggestVoice)
    }
    if scripted {
      if recording == nil {
        Picker(copy("Arabic voice direction","لهجة التعليق العربي"), selection:$dialect) {
          Text(copy("Automatic","تلقائي")).tag("auto")
          Text(copy("Gulf","خليجية")).tag("gulf")
          Text(copy("Jordanian","أردنية")).tag("jordan")
          Text(copy("Egyptian","مصرية")).tag("egypt")
          Text(copy("Standard Arabic","فصحى")).tag("msa")
        }
        Picker(copy("Voice preference","الصوت المفضّل"),selection:$speaker) {
          Text(copy("Automatic","تلقائي")).tag("auto")
          Text(copy("Female","نسائي")).tag("female")
          Text(copy("Male","رجالي")).tag("male")
        }
        Text(copy("Applies to scripted narration. The generated voice may vary.","تُرسل التفضيلات مع نص التعليق. قد يختلف الصوت الناتج.")).appFont(.caption)
      }
      TextField(recording == nil
        ? copy("Optional AI narration and subtitles", "نص التعليق المولّد والترجمة (اختياري)")
        : copy("Optional captions for this recording", "نص التسجيل للعرض على الشاشة (اختياري)"),
        text: $voiceover, axis: .vertical)
        .id(VideoRequirement.narration)
      Text("\(voiceover.utf16.count)/\(duration * 18)").appFont(.caption)
        .foregroundStyle(voiceover.utf16.count > duration * 18 ? AppColor.destructive : AppColor.mutedForeground)
    }
  }

  @ViewBuilder private func photoControls(_ state: VideoMenu, _ option: VideoMenu.Option) -> some View {
    let maxPhotos = lockProduct || (!directed && tier == "basic") ? 1 : option.max
    let sources = state.sources.filter { $0.businessId == workspace }
      .sorted { $0.id == suggestedSource && $1.id != suggestedSource }
    PhotosPicker(selection: $upload, matching: .images) {
      Label(copy("Upload a product photo", "رفع صورة المنتج"), systemImage: "photo.badge.plus")
    }.id(VideoRequirement.photos)
      .disabled(workspace.isEmpty || busy)
      .onChange(of: upload) { _, item in
        if let item { Task { await add(item, limit: maxPhotos) } }
      }
    Text(
      copy("Select a photo or an existing ad", "اختر صورة أو إعلاناً محفوظاً")
        + " · \(references.count)/\(maxPhotos)"
    ).appFont(.caption)
    if !sources.isEmpty {
      ScrollView(.horizontal) {
        LazyHStack {
          ForEach(sources) { item in
            Button {
              if references.contains(item.id) {
                references.removeAll { $0 == item.id }
              } else {
                references = Array(references.prefix(maxPhotos - 1)) + [item.id]
              }
            } label: {
              StudioThumb(item: item).frame(width: 86, height: 94)
                .overlay(
                  RoundedRectangle(cornerRadius: 10).stroke(
                    references.contains(item.id) ? AppColor.primary : .clear, lineWidth: 3))
            }.buttonStyle(.plain).accessibilityLabel(item.label)
              .accessibilityAddTraits(references.contains(item.id) ? .isSelected : [])
          }
        }.padding(3)
      }
    }
  }
  @ViewBuilder private func directorPanel(_ versions: [VideoMenu.Version]) -> some View {
    Section(copy("Ad director · local preview", "المخرج الإعلاني · معاينة محلية")) {
      TextField(editID == nil ? copy("What are you advertising?", "شو حابب تعلن عنه؟") : copy("What should change?", "شو حابب تغيّر؟"), text: $note, axis: .vertical)
      if editID == nil {
        PhotosPicker(selection: $directorPicker, matching: .any(of: [.images, .videos])) {
          Label(directorPicker == nil ? copy("Optional photo or clip", "صورة أو فيديو اختياري") : copy("Change attachment","تغيير المرفق"), systemImage: "photo")
        }
        Button(copy("Optional voice track","تعليق صوتي اختياري")) { importVoice = true }
      } else {
        Button(copy("Cancel edit","إلغاء التعديل")) { note = ""; editID = nil }
      }
      Button(editID == nil ? copy("Create a preview","أنشئ المعاينة") : copy("Save new version","حفظ نسخة جديدة")) {
        Task { await direct(editID, editing: editID != nil) }
      }.disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || directorBusy)
      ForEach(versions) { version in
        VStack(alignment: .leading, spacing: 10) {
          Text(version.prompt).font(.caption)
          if version.active { ProgressView(copy("Preparing your film…","جارٍ إخراج الإعلان…")) }
          if let idea = version.idea { Text(idea) }
          if version.state == "review" { Text(copy("Review required","تحتاج مراجعة")).bold() }
          if let message = version.message { Text(message).font(.caption) }
          if version.preview == true {
            CreativeVideo(directorPreview: true, id: version.id, name: version.prompt)
            Button(copy("Edit","تعديل")) { editID = version.id; note = "" }
            Button(copy("Re-export","إعادة التصدير")) { Task { await direct(version.id, replay: true) } }
          }
          if version.state == "material", directorPicker != nil {
            Button(copy("Attach selection","إرفاق الملف المحدّد")) { Task { await direct(version.id, attach: true) } }
          }
          if !version.active && version.state != "failed" {
            Button(copy("Another idea","فكرة ثانية")) { Task { await direct(version.id) } }
          }
        }.buttonStyle(.borderless).disabled(directorBusy)
      }
    }.onChange(of: workspace) { _, _ in note = ""; editID = nil; directorPicker = nil }
      .task(id: versions.first(where: { $0.active })?.id) {
        while menu?.director?.contains(where: { $0.active }) == true && !Task.isCancelled {
          try? await Task.sleep(for: .seconds(4))
          if !Task.isCancelled { await refresh() }
        }
      }
  }
  private func direct(_ parent: String?, editing: Bool = false, attach: Bool = false, replay: Bool = false) async {
    guard !directorBusy, menu?.director != nil else { return }
    directorBusy = true
    defer { directorBusy = false }
    do {
      var body: [String: Any] = ["localOnly":true,"requestKey":UUID().uuidString.lowercased(),"businessId":workspace,"replay":replay]
      if let parent { body["parent"] = parent } else { body["prompt"] = note }
      if editing { body["edit"] = note }
      if parent == nil, let recording { body["voice"] = recording.base64EncodedString() }
      if (parent == nil || attach), let item = directorPicker {
        guard let data = try await item.loadTransferable(type: Data.self), data.count <= 12 * 1024 * 1024 else { throw APIError.message("12 MB max") }
        let original = UIImage(data: data)?.pngData() ?? data
        body["media"] = original.base64EncodedString()
      }
      _ = try await model.api.data("POST", path, body: body, query: [URLQueryItem(name:"mode",value:"director")])
      note = ""; directorPicker = nil; editID = nil
      await refresh()
    } catch { self.error = error.localizedDescription }
  }
  private func refresh() async {
    do {
      var state: VideoMenu = try await model.api.send("GET", path)
      if state.businesses.isEmpty {
        workspace = try await model.ensurePersonalWorkspace(unnamed: true)
        state = try await model.api.send("GET", path)
      }
      guard !Task.isCancelled else { return }
      if !state.businesses.contains(where: { $0.id == workspace }) {
        workspace = state.businesses.first?.id ?? ""
      }
      if state.jobs.contains(where: { job in
        job.status == "ready" && !model.campaigns.contains(where: { $0.id == job.campaignId })
      }) {
        await model.refreshLists()
      }
      if menu == nil {
        guard let option = state.options.first(where: { $0.id == tier }) ?? state.options.first else {
          error = copy("No video models are available right now.", "لا توجد نماذج فيديو متاحة حاليًا.")
          return
        }
        tier = option.id
        if !option.durations.contains(duration) { duration = option.durations.first ?? duration }
        if !option.resolutions.contains(resolution) { resolution = option.resolutions.last ?? resolution }
        if !option.aspects.contains(aspect) { aspect = option.aspects.first ?? aspect }
        error = ""
      }
      menu = state
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  private func add(_ item: PhotosPickerItem, limit: Int) async {
    guard !busy else { return }
    busy = true
    error = ""
    defer {
      busy = false
      upload = nil
    }
    do {
      guard let data = try await item.loadTransferable(type: Data.self),
        let image = UIImage(data: data), let jpeg = data.starts(with: [137, 80, 78, 71]) ? image.pngData() : image.jpegData(compressionQuality: 0.92)
      else { throw APIError.message(copy("Choose a photo", "اختر صورة")) }
      let id = try await model.uploadProductPhoto(
        businessId: workspace, data: jpeg, filename: jpeg.starts(with: [137, 80, 78, 71]) ? "video-product.png" : "video-product.jpg")
      references = Array(references.prefix(limit - 1)) + [id]
      await refresh()
    } catch { self.error = error.localizedDescription }
  }
  @ViewBuilder private func editControls(_ state: VideoMenu) -> some View {
    if let takes = state.takes {
      Toggle(copy("Automatic editing and titles", "مونتاج وعناوين تلقائية"), isOn: $directed)
        .onChange(of: directed) { _, enabled in
          clips = []
          separateOpening = false
          if !enabled && !baseTake.isEmpty { baseTake = ""; duration = 5 }
          if !enabled && duration > 10 { duration = 10 }
          if !enabled && tier == "basic" { references = Array(references.prefix(1)) }
        }
      if directed && state.smartDirector == true {
        if canDirect {
          Toggle(copy("Smart director","المخرج الإعلاني الذكي"),isOn:$smart)
          if smart && tier != "basic" {
            Text(copy("Prepare a concept with OpenAI using your brief, relevant business details and selected photos. Video generation needs separate price approval.","يستخدم OpenAI فكرتك ومعلومات النشاط ذات الصلة والصور التي تختارها لإعداد الخطة. توليد الفيديو يحتاج موافقة منفصلة على السعر.")).appFont(.caption)
          }
        } else {
          Text(copy("AI direction is unavailable. Choose a product or enter your idea for manual review.","المخرج غير متاح حاليًا. اختر منتجًا أو أدخل فكرتك للمراجعة اليدوية.")).appFont(.caption)
        }
      }
      if directed {
        DisclosureGroup(copy("Edit scene titles","تعديل عناوين المشاهد")) {
          TextField(copy("Opening · automatic","الافتتاحية · تلقائي"),text:$hook)
            .onChange(of: hook) { _, v in if v.count > 42 { hook = String(v.prefix(42)) } }
          TextField(copy("Details · automatic","التفاصيل · تلقائي"),text:$detailTitle)
            .onChange(of: detailTitle) { _, v in if v.count > 42 { detailTitle = String(v.prefix(42)) } }
        }
        if !clips.isEmpty && !separateOpening {
          Picker(copy("First scene to replace","أول مشهد للاستبدال"), selection: $clipStart) {
            Text(copy("Opening","الافتتاحية")).tag(0)
            Text(copy("Detail","التفاصيل")).tag(1)
            if clips.count == 1 { Text(copy("Reveal","العرض")).tag(2) }
          }.onChange(of: clips.count) { _, n in clipStart = min(clipStart, 3-n) }
        }
        Toggle(copy("Music and timed effects · free", "موسيقى ومؤثرات متزامنة · مجانًا"), isOn: $soundtrack)
        if (tier == "professional" || tier == "premium") && !lockProduct {
          Toggle(copy("Separate opening · two paid requests", "افتتاحية مستقلة · طلبان مدفوعان"), isOn: $separateOpening)
            .onChange(of: separateOpening) { _, enabled in if enabled { clips = Array(clips.prefix(1)) } }
        }
        let maxTakes = separateOpening ? 1 : 2
        if separateOpening {
          Text(copy("Both prices require approval. The opening is silent.", "السعران يتطلبان موافقتك. اللقطة الافتتاحية صامتة.")).appFont(.caption)
        } else {
        Text(tier == "basic" ? copy("Use up to three photos and saved clips. No AI purchases.", "استخدم حتى ٣ صور ولقطات محفوظة دون شراء توليد.") : copy("One generation after approval. Reuse your clips at no extra cost.", "طلب توليد واحد بعد الموافقة. إضافة لقطاتك المحفوظة مجانًا.")).appFont(.caption)
        }
        let available = takes.filter { $0.businessId == workspace && $0.id != baseTake }
        if !available.isEmpty {
          DisclosureGroup(copy("Previous raw footage", "لقطات سابقة قبل المونتاج") + " · \(clips.count)/\(maxTakes)") {
            ForEach(available) { item in
              Toggle(item.label + " · " + String(item.createdAt.prefix(10)), isOn: Binding(
                get: { clips.contains(item.id) }, set: { selected in
                  if selected && clips.count < maxTakes { clips.append(item.id) }
                  else { clips.removeAll { $0 == item.id } }
                }))
                .disabled(clips.count == maxTakes && !clips.contains(item.id))
            }
          }
        }
      }
    }
  }
  @ViewBuilder private func contextControls(_ state: VideoMenu) -> some View {
    let chats = (state.conversations ?? []).filter { $0.businessId == workspace }
    Picker(copy("Use details from", "مصدر تفاصيل الإعلان"), selection: $context) {
      Text(copy("Workspace or photos", "المتجر أو الصور")).tag("")
      if workspace == initialWorkspace && initialContext.hasPrefix("campaign:") {
        Text(copy("Current ad", "الإعلان الحالي")).tag(initialContext)
      }
      if workspace == initialWorkspace && initialContext.hasPrefix("conversation:")
        && !chats.contains(where: { "conversation:" + $0.id == initialContext }) {
        Text(copy("Current conversation", "المحادثة الحالية")).tag(initialContext)
      }
      ForEach((state.products ?? []).filter { $0.businessId == workspace }) { item in
        Text(copy("Product · ", "منتج · ") + item.label).tag("product:" + item.id)
      }
      ForEach(chats) { item in
        Text(copy("Chat · ", "محادثة · ") + item.label).tag("conversation:" + item.id)
      }
    }.onChange(of: context) { _, _ in
      headline = ""
      offer = ""
    }
  }
  @ViewBuilder private func craftLine(_ label: String, _ value: String) -> some View {
    if !value.isEmpty {
      VStack(alignment: .leading, spacing: 4) {
        Text(label).appFont(.caption).foregroundStyle(AppColor.primary)
        Text(value).appFont(.secondary)
      }
    }
  }

  @ViewBuilder private func reviewControls(_ proposal: Draft) -> some View {
    Section(proposal.idea ?? copy("Review video prompt", "مراجعة برومبت الفيديو")) {
      if let proof = proposal.proof {
        Text(copy("What the viewer will see","كيف تظهر فائدة المنتج؟")).bold()
        Text(proof)
        Text(copy("One continuous shot. The timings below guide the edit. Review the offer, facts and voice before approval.","لقطة متصلة. التوقيت أدناه للمونتاج. راجع المعلومات والعرض والتعليق قبل الموافقة.")).appFont(.caption)
      }
      if let craft = proposal.craft {
        DisclosureGroup(copy("Camera, lighting and effects","التصوير والإضاءة والمؤثرات")) {
          craftLine(copy("Camera","الكاميرا"), craft.camera)
          craftLine(copy("Lighting","الإضاءة"), craft.lighting)
          craftLine(copy("Transition","الانتقال"), craft.transition)
          craftLine(copy("Keep consistent","عناصر ثابتة"), craft.continuity)
          craftLine(copy("Sound cue","المؤثر الصوتي"), craft.soundCue)
        }
      }
      if let sound = proposal.sound { Text(sound).appFont(.secondary) }
      if let voice = proposal.narration, !voice.isEmpty { Text(voice).bold() }
      if let maximum = proposal.maximumCost {
        Text(copy("Maximum","الحد الأقصى") + String(format:" $%.3f", maximum)).appFont(.secondary)
      }
      if tier != "basic" {
      Text(copy("Edit the exact instructions below. Only a separate price approval starts generation.",
        "عدّل النص الذي سيصل إلى مولّد الفيديو. لن يبدأ التوليد إلا بعد موافقة منفصلة على السعر.")).appFont(.caption)
      }
      if let scenes = proposal.scenes, let cuts = proposal.cuts, let titles = proposal.titles,
         cuts.count == scenes.count + 1, titles.count == scenes.count {
        ForEach(scenes.indices,id: \.self) { i in
          VStack(alignment:.leading,spacing:4) {
            if let thumbs = proposal.thumbs, thumbs.indices.contains(i),
               let bytes = Data(base64Encoded:thumbs[i]), let image = UIImage(data:bytes) {
              Image(uiImage:image).resizable().scaledToFit().frame(width:76,height:76).clipShape(RoundedRectangle(cornerRadius:9))
            }
            Text(String(format:"%.1f–%.1fs",cuts[i],cuts[i+1])).appFont(.caption).foregroundStyle(AppColor.primary)
            Text(scenes[i]).appFont(.secondary)
            if !titles[i].isEmpty { Text(titles[i]).bold() }
          }
        }
      }
      if tier == "basic" {
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        AppButton(copy("Approve edit · Free","اعتماد المونتاج مجانًا"),isLoading:busy,isEnabled:!busy) {
          var body = pendingBody
          body["reviewKey"] = proposal.reviewKey
          body["approvePlan"] = true
          Task { await submit(body) }
        }
      } else {
      if proposal.opening != nil {
        Text(copy("Independent opening", "الافتتاحية المستقلة")).bold()
        TextEditor(text: $approvedOpening).frame(minHeight: 130)
      }
      Text(copy("Main video", "الفيديو الرئيسي")).bold()
      TextEditor(text: $approvedText).frame(minHeight: 260)
      if !error.isEmpty { Text(error).foregroundStyle(.red).appFont(.caption) }
      if approvedText.utf16.count > 2000 || approvedOpening.utf16.count > 2000 {
        Text(copy("Maximum 2,000 characters per prompt", "الحد الأقصى ٢٠٠٠ حرف لكل نص")).foregroundStyle(.red)
      }
      AppButton(copy("Approve prompt and review price", "أوافق على النص وأراجع السعر"), isLoading: busy,
        isEnabled: !busy && validPrompt(approvedText) && (proposal.opening == nil || validPrompt(approvedOpening))) {
        var body = pendingBody
        body["approvePrompt"] = true
        body["reviewKey"] = proposal.reviewKey
        body["approvedPrompt"] = approvedText
        if proposal.opening != nil { body["approvedOpening"] = approvedOpening }
        Task { await price(body) }
      }
      }
      Button(copy("Back to settings", "العودة للإعدادات")) { clearDraft() }
    }.disabled(busy)
  }
  private func validPrompt(_ text: String) -> Bool {
    text.utf16.count <= 2000 && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  private func clearDraft() {
    error = ""
    draft = nil
    pendingBody = [:]
    approvedText = ""
    approvedOpening = ""
  }
  private func prepare(preview: Bool = false) async {
    guard !busy, let state = menu, missing(state) == nil else { return }
    var body: [String: Any] = [
      "style": style, "lockProduct": imageMode && tier != "basic" && lockProduct,
      "voiceover": scripted ? voiceover : "",
      "tier": tier, "businessId": workspace, "prompt": prompt,
      "inputMode": !baseTake.isEmpty ? "footage" : imageMode ? "images" : "text", "references": imageMode ? references : [],
      "headline": headline, "offer": offer, "adContact": contact.payload, "aspect": aspect, "duration": duration,
      "resolution": resolution, "audio": audio, "requestKey": UUID().uuidString.lowercased(),
    ]
    body["language"] = model.language == "ar" ? "ar" : "en"
    if tier != "basic" {
      guard menu?.promptReview == true else {
        error = copy("Refresh Studio first.", "حدّث الاستوديو أولاً.")
        return
      }
      let parts = context.split(separator: ":")
      if parts.count == 2 { body[String(parts[0]) + "Id"] = String(parts[1]) }
    }
    if !baseTake.isEmpty { body["baseTake"] = baseTake }
    if directed && menu?.takes != nil {
      body["directed"] = true
      body["smartDirector"] = autoEdit
      body["planWithAI"] = autoEdit && tier != "basic"
      body["autoNarrate"] = autoNarrate
      body["separateOpening"] = separateOpening
      body["soundtrack"] = soundtrack
      body["clips"] = clips
      body["clipStart"] = clips.isEmpty || separateOpening ? 0 : min(clipStart,3-clips.count)
      body["hook"] = hook
      body["detailTitle"] = detailTitle
    }
    if scripted && recording == nil && (autoNarrate || !voiceover.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
      body["speaker"] = speaker
      body["dialect"] = dialect
    }
    if let recording { body["recording"] = recording.base64EncodedString() }
    if preview {
      guard directed && menu?.takes != nil else { return }
      busy = true
      error = ""
      defer { busy = false }
      body["previewOnly"] = true
      do {
        let plan: Plan = try await model.api.send("POST", path, body: body)
        let names = model.language == "ar" ? ["البداية","التفاصيل","المنتج","الختام"] : ["Hook","Detail","Reveal","Final"]
        var lines: [String] = []
        for i in names.indices where i < plan.cuts.count && i < plan.titles.count {
          let text = plan.titles[i]
          let scene = plan.scenes.flatMap { $0.indices.contains(i) ? $0[i] : nil } ?? names[i]
          lines.append(String(format:"%.1fs · ",plan.cuts[i]) + scene + (text.isEmpty ? "" : " — " + text))
        }
        lines.append(copy("Maximum", "الحد الأقصى") + String(format:" $%.2f", plan.maximumCost))
        previewText = lines.joined(separator:"\n")
      } catch { self.error = error.localizedDescription }
      return
    }
    if tier == "basic" && !autoEdit {
      await submit(body)
      return
    }
    busy = true
    error = ""
    defer { busy = false }
    do {
      var request = body
      request[tier == "basic" ? "previewOnly" : "draftOnly"] = true
      let result: Draft = try await model.api.send("POST", path, body: request)
      guard !result.reviewKey.isEmpty, (tier == "basic" ? (result.maximumCost == 0) : !result.prompt.isEmpty),
        (result.opening != nil) == (body["separateOpening"] as? Bool == true) else {
        throw APIError.message(copy("Incomplete prompt", "نص الفيديو غير مكتمل"))
      }
      pendingBody = body
      approvedText = result.prompt
      approvedOpening = result.opening ?? ""
      draft = result
    } catch { self.error = error.localizedDescription }
  }
  private func price(_ body: [String: Any]) async {
    guard !busy else { return }
    busy = true
    error = ""
    defer { busy = false }
    do {
      var request = body
      request["quoteOnly"] = true
      let quote: ServerMediaQuote = try await model.api.send("POST", path, body: request)
      if quote.budget.paused == true {
        throw APIError.message(copy("Paid generation is paused","التوليد المدفوع متوقف"))
      }
      guard quote.budget.covers(quote.maximumCost) else {
        throw APIError.message(
          copy("Insufficient balance", "الرصيد غير كافٍ") + " · "
            + String(format: "$%.2f", quote.maximumCost))
      }
      var details: String?
      if request["separateOpening"] as? Bool == true {
        guard let first = quote.openingCost, let second = quote.mainCost, quote.quoteId.contains(".") else {
          throw APIError.message(copy("Two quotes required.", "يلزم عرضا سعر."))
        }
        details = copy("Two independent generations. No retries.", "طلبا توليد مستقلان دون إعادة تلقائية.") + "\n" + copy("Opening", "الافتتاحية") + String(format:" $%.2f", first) + " + " + copy("Main", "الرئيسي") + String(format:" $%.2f", second)
      }
      confirmation = Approval(body: body, quote: quote, details: details)
    } catch { self.error = error.localizedDescription }
  }
  private func submit(_ body: [String: Any]) async {
    guard !busy else { return }
    busy = true
    error = ""
    defer {
      busy = false
      poll = UUID()
    }
    do {
      _ = try await model.api.data("POST", path, body: body)
      clearDraft()
      showLibrary = true
    } catch {
      self.error = error.localizedDescription
    }
  }
}

private struct StudioThumb: View {
  @EnvironmentObject private var model: AppModel
  let item: VideoMenu.Source
  @State private var image: UIImage?
  var body: some View {
    Group {
      if let image {
        Image(uiImage: image).resizable().scaledToFit()
      } else {
        Image(systemName: "photo")
      }
    }.task(id: item.id) {
      do {
        let bytes: Data
        if item.kind == "asset" {
          bytes = try await model.assistantAsset(item.id)
        } else {
          bytes = try await model.creativeData(item.id)
        }
        image = UIImage(data: bytes)?.preparingThumbnail(of: CGSize(width: 200, height: 200))
      } catch { image = nil }
    }
  }
}

private struct StudioResult: View {
  @EnvironmentObject private var model: AppModel
  let job: VideoMenu.Job
  @State private var caption = ""
  @State private var confirm = false
  @State private var message = ""
  @State private var requested = false
  private var pendingPublication: Bool {
    guard let status = job.publication else { return false }
    return !["withdrawn", "declined"].contains(status)
  }
  private func copy(_ en: String, _ ar: String) -> String {
    Copy.text(en, ar, language: model.language)
  }
  var body: some View {
    VStack(alignment: .leading, spacing: AppSpacing.sm) {
      Text(job.headline.isEmpty ? job.tier.capitalized : job.headline).appFont(.fieldLabel)
      if job.pending {
        ProgressView(
          copy(
            "Creating video… You can leave this screen.", "جارٍ إنشاء الفيديو… يمكنك مغادرة الشاشة.")
        )
      }
      if let review = job.review, !review.isEmpty {
        if review.hasPrefix("blend-") {
          Text(copy("Check for overlapping images near ","راجع احتمال تداخل صورتين عند الثانية ") + String(review.dropFirst(6)) + copy("s.","")).appFont(.caption)
        } else if let n = review.split(separator:"-").last, review.contains("-") {
          Text(copy("Check scene ","راجع المشهد ") + String(n) + " · " +
               (review.hasPrefix("identity") ? copy("Compare shape, packaging and colors with the original.","قارن الشكل والتغليف والألوان بالأصل.") :
                review.hasPrefix("empty") ? copy("The subject may be missing.","قد يكون المنتج غائبًا.") : copy("Check for still shots.","تحقق من الحركة."))).appFont(.caption)
        } else {
        Text(review == "motion" ? copy("Check still shots before publishing.", "راجع اللقطات الساكنة قبل النشر.") : review == "color" ? copy("Check product colors.", "قارن ألوان المنتج بالأصل.") : copy("Check dark footage.", "راجع اللقطات الداكنة.")).appFont(.caption)
        }
      }
      if job.status == "failed" { Text(copy("Video processing failed.", "تعذّر تجهيز الفيديو.")) }
      if job.status == "uncertain" {
        Text(
          copy("Charge under review. Do not submit again.", "التكلفة قيد المراجعة. لا تكرر الطلب."))
      }
      if let creative = job.creativeId, let campaign = job.campaignId {
        DisclosureGroup(copy("Play, save or share", "تشغيل أو حفظ أو مشاركة")) {
          CreativeVideo(id: creative, name: job.headline)
        }
        TextField(copy("Instagram caption", "تعليق إنستغرام"), text: $caption)
        Button(
          job.publication == "published"
            ? copy("Published", "منشور")
            : pendingPublication
              ? copy("Sent for review", "أُرسل للمراجعة")
              : copy("Request Instagram Reel", "طلب نشر ريل على إنستغرام")
        ) { confirm = true }.disabled(requested || pendingPublication)
          .alert(
            copy(
              "Approve this video for Instagram review?",
              "الموافقة على إرسال الفيديو لمراجعة النشر على إنستغرام؟"), isPresented: $confirm
          ) {
            Button(copy("Approve", "موافقة")) {
              requested = true
              Task {
                do {
                  _ = try await model.api.data(
                    "POST", "/api/campaigns/\(campaign)/approve",
                    body: [
                      "creativeId": creative, "caption": caption.isEmpty ? job.headline : caption,
                    ])
                  message = copy("Sent for administrator review", "أُرسل لمراجعة الإدارة")
                } catch {
                  message = error.localizedDescription
                  requested = false
                }
              }
            }
            Button(copy("Cancel", "إلغاء"), role: .cancel) {}
          }
        if !message.isEmpty { Text(message).appFont(.caption) }
      }
    }
  }
}

struct SaveVideoButton: View {
  @EnvironmentObject private var model: AppModel
  let file: URL
  @State private var saved = false
  @State private var error = false
  var body: some View {
    Button(
      Copy.text(
        saved ? "Saved" : "Save to Photos", saved ? "تم الحفظ" : "حفظ في الصور",
        language: model.language)
    ) {
      Task {
        guard await PHPhotoLibrary.requestAuthorization(for: .addOnly) == .authorized else {
          error = true
          return
        }
        do {
          try await PHPhotoLibrary.shared().performChanges {
            _ = PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: file)
          }
          saved = true
        } catch { self.error = true }
      }
    }.disabled(saved).alert(
      Copy.text("Could not save video", "تعذر حفظ الفيديو", language: model.language),
      isPresented: $error
    ) { Button("OK") {} }
  }
}
