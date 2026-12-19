import Photos
import PhotosUI
import SwiftUI

private struct VideoMenu: Decodable {
  struct Workspace: Decodable, Identifiable { let id, name: String }
  struct Source: Decodable, Identifiable { let id, businessId, kind, label: String }
  struct Option: Decodable, Identifiable {
    let id, label: String
    let durations: [Int]
    let resolutions, aspects: [String]
    let audio: Bool
    let min, max: Int
  }
  struct Job: Decodable, Identifiable {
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
  var prompt: String = ""
  var home = false
  @State private var open = false
  var body: some View {
    Button {
      open = true
    } label: {
      if home {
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
        VideoStudio(campaign: campaign, source: source, workspace: workspace, prompt: prompt)
      }
  }
}

private struct VideoStudio: View {
  @EnvironmentObject private var model: AppModel
  @Environment(\.dismiss) private var dismiss
  @State private var menu: VideoMenu?
  @State private var workspace: String
  private let suggestedSource: String?
  @State private var references: [String] = []
  @State private var usePhotos = false
  private var imageMode: Bool { tier == "basic" || usePhotos }
  private var hasInput: Bool {
    imageMode ? !references.isEmpty : !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  @State private var prompt: String
  @State private var headline: String
  @State private var offer: String
  @State private var cta: String
  @State private var tier = "basic"
  @State private var duration = 5
  @State private var aspect = "9:16"
  @State private var resolution = "1080p"
  @State private var audio = false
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
  }
  init(campaign: Campaign?, source: String?, workspace: String?, prompt: String) {
    _workspace = State(initialValue: campaign?.businessId ?? workspace ?? "")
    let selected =
      source ?? campaign?.productPhotoAssetId ?? campaign?.referenceAssetIds.first
      ?? campaign?.creatives.first(where: { $0.kind == "image" })?.id
    suggestedSource = selected
    let finishedAd = campaign?.creatives.contains { $0.kind == "image" && $0.id == selected } == true
    let title = campaign?.assistantBrief?.headline ?? campaign?.productName ?? ""
    _headline = State(initialValue: finishedAd ? "" : String(title.prefix(70)))
    _offer = State(initialValue: finishedAd ? "" : String((campaign?.offer ?? "").prefix(52)))
    _cta = State(initialValue: finishedAd ? "" : String((campaign?.assistantBrief?.cta ?? "").prefix(44)))
    _prompt = State(initialValue: String((prompt.isEmpty ? campaign?.productName ?? "" : prompt).prefix(900)))
  }
  private func copy(_ en: String, _ ar: String) -> String {
    Copy.text(en, ar, language: model.language)
  }
  var body: some View {
    NavigationStack {
      List {
        if let menu, let option = menu.options.first(where: { $0.id == tier }) {
          controls(menu, option)
          Section(copy("My videos", "فيديوهاتي")) {
            if menu.jobs.isEmpty { Text(copy("No videos yet", "لا توجد فيديوهات بعد")) }
            ForEach(menu.jobs) { job in
              StudioResult(job: job)
            }
          }
        } else if error.isEmpty {
          ProgressView()
        }
        if menu == nil && !error.isEmpty { Text(error).foregroundStyle(.red) }
      }
      .scrollContentBackground(.hidden).background(AppColor.background)
      .navigationTitle(copy("Video Studio", "استوديو الفيديو")).navigationBarTitleDisplayMode(
        .inline
      )
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button(copy("Done", "تم")) { dismiss() } }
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
        return Alert(
          title: Text(copy("Approve up to ", "الموافقة على حد أقصى ") + value),
          message: Text(
            copy("One paid video. No automatic retry.", "فيديو مدفوع واحد دون إعادة تلقائية.")),
          primaryButton: .default(Text(copy("Approve", "موافقة"))) {
            var body = choice.body
            body["quoteId"] = choice.quote.quoteId
            body["maximumCost"] = choice.quote.maximumCost
            body["authorizePaid"] = true
            Task { await submit(body) }
          }, secondaryButton: .cancel())
      }
    }
  }
  @ViewBuilder private func controls(_ state: VideoMenu, _ option: VideoMenu.Option) -> some View {
    Section {
      if state.businesses.count > 1 {
        Picker(copy("Workspace", "مساحة العمل"), selection: $workspace) {
          ForEach(state.businesses) { Text($0.name).tag($0.id) }
        }.onChange(of: workspace) { _, _ in
          usePhotos = false
          references = []
        }
      }
      Picker(copy("Model", "النموذج"), selection: $tier) {
        ForEach(state.options) { Text($0.label).tag($0.id) }
      }.onChange(of: tier) { _, id in
        if let o = state.options.first(where: { $0.id == id }) {
          duration = o.durations[0]
          resolution = o.resolutions.last ?? "720p"
          if !o.aspects.contains(aspect) { aspect = "9:16" }
          usePhotos = false
          references = []
          audio = false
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
          .onChange(of: usePhotos) { _, _ in references = [] }
        if tier == "economy" {
          Text(imageMode ? "Kling 2.5 Turbo Standard" : "Kling 2.5 Turbo Pro").appFont(.caption)
        }
      }
      if imageMode {
        photoControls(state, option)
      } else {
        Text(copy("Describe the scene to create a video from scratch.", "صف المشهد لإنشاء فيديو من الصفر."))
          .appFont(.caption)
      }
      if tier != "basic" {
        if imageMode && !references.isEmpty {
          Text(copy(
            "Use clear product views. We use relevant catalog details and past campaigns to plan a new scene. Check details and logos before publishing.",
            "اختر صورًا واضحة للمنتج. نستفيد من الكتالوج وحملاتك السابقة عند توفرها لابتكار مشهد جديد. راجع التفاصيل والشعار قبل النشر."
          )).appFont(.caption)
        }
        TextField(
          copy("Example: A runner pulls up the hood and runs into the rain", "مثال: يرفع العدّاء غطاء سترته وينطلق تحت المطر"), text: $prompt, axis: .vertical)
      }
      TextField(copy("Headline", "عنوان الإعلان"), text: $headline)
      TextField(copy("Price or offer", "السعر أو العرض"), text: $offer)
      TextField(copy("Call to action", "دعوة للشراء"), text: $cta)
      Picker(copy("Length", "المدة"), selection: $duration) {
        ForEach(option.durations, id: \.self) { Text("\($0)s").tag($0) }
      }
      Picker(copy("Aspect", "الأبعاد"), selection: $aspect) {
        ForEach(option.aspects, id: \.self) { Text($0).tag($0) }
      }
      Picker(copy("Resolution", "الدقة"), selection: $resolution) {
        ForEach(option.resolutions, id: \.self) { Text($0).tag($0) }
      }
      if option.audio { Toggle(copy("Generate audio", "توليد الصوت"), isOn: $audio) }
      AppButton(
        tier == "basic"
          ? copy("Create video · Free", "إنشاء فيديو · مجاناً")
          : copy("Review maximum price", "راجع التكلفة القصوى"), isLoading: busy,
        isEnabled: !workspace.isEmpty && !busy && (tier == "basic" || state.paidEnabled)
          && hasInput
      ) {
        Task { await prepare() }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red).appFont(.caption) }
    }.disabled(busy)
  }
  @ViewBuilder private func photoControls(_ state: VideoMenu, _ option: VideoMenu.Option) -> some View {
    let sources = state.sources.filter { $0.businessId == workspace }
      .sorted { $0.id == suggestedSource && $1.id != suggestedSource }
    PhotosPicker(selection: $upload, matching: .images) {
      Label(copy("Upload a product photo", "رفع صورة المنتج"), systemImage: "photo.badge.plus")
    }.disabled(workspace.isEmpty || busy)
      .onChange(of: upload) { _, item in
        if let item { Task { await add(item, limit: option.max) } }
      }
    Text(
      copy("Select a photo or an existing ad", "اختر صورة أو إعلاناً محفوظاً")
        + " · \(references.count)/\(option.max)"
    ).appFont(.caption)
    ScrollView(.horizontal) {
      LazyHStack {
        ForEach(sources) { item in
          Button {
            if references.contains(item.id) {
              references.removeAll { $0 == item.id }
            } else {
              references = Array(references.prefix(option.max - 1)) + [item.id]
            }
          } label: {
            StudioThumb(item: item).frame(width: 86, height: 94)
              .overlay(
                RoundedRectangle(cornerRadius: 10).stroke(
                  references.contains(item.id) ? AppColor.primary : .clear, lineWidth: 3))
          }.buttonStyle(.plain).accessibilityLabel(item.label)
        }
      }.padding(3)
    }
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
        let image = UIImage(data: data), let jpeg = image.jpegData(compressionQuality: 0.92)
      else { throw APIError.message(copy("Choose a photo", "اختر صورة")) }
      let id = try await model.uploadProductPhoto(
        businessId: workspace, data: jpeg, filename: "video-product.jpg")
      references = Array(references.prefix(limit - 1)) + [id]
      await refresh()
    } catch { self.error = error.localizedDescription }
  }
  private func prepare() async {
    guard !busy, hasInput else { return }
    let body: [String: Any] = [
      "tier": tier, "businessId": workspace, "prompt": prompt,
      "inputMode": imageMode ? "images" : "text", "references": imageMode ? references : [],
      "headline": headline, "offer": offer, "cta": cta, "aspect": aspect, "duration": duration,
      "resolution": resolution, "audio": audio, "requestKey": UUID().uuidString.lowercased(),
    ]
    if tier == "basic" {
      await submit(body)
      return
    }
    busy = true
    error = ""
    defer { busy = false }
    do {
      var request = body
      request["quoteOnly"] = true
      let quote: ServerMediaQuote = try await model.api.send("POST", path, body: request)
      guard quote.budget.availableUsd >= quote.maximumCost else {
        throw APIError.message(
          copy("Insufficient balance", "الرصيد غير كافٍ") + " · "
            + String(format: "$%.2f", quote.maximumCost))
      }
      confirmation = Approval(body: body, quote: quote)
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
    do { _ = try await model.api.data("POST", path, body: body) } catch {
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
