import SwiftUI
import PhotosUI
import UIKit

enum ChatDraft {
    private static func location(_ scope: String) -> URL {
        URL.applicationSupportDirectory.appending(path: "AdPilot/ChatDrafts", directoryHint: .isDirectory)
            .appending(component: scope + ".txt")
    }

    static func read(_ scope: String) -> String {
        (try? String(contentsOf: location(scope), encoding: .utf8)) ?? ""
    }

    static func save(_ text: String, in scope: String) {
        let file = location(scope)
        if text.isEmpty {
            try? FileManager.default.removeItem(at: file)
        } else {
            do {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } catch {
                // The editor keeps the in-memory draft if local storage is temporarily unavailable.
            }
        }
    }
}

private func messageDirection(_ text: String, fallback: LayoutDirection) -> LayoutDirection {
    for scalar in text.unicodeScalars where CharacterSet.letters.contains(scalar) {
        switch scalar.value {
        case 0x0590...0x08FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF: return .rightToLeft
        default: return .leftToRight
        }
    }
    return fallback
}

struct ChatBubble: View {
    @Environment(\.layoutDirection) private var direction
    let text: String
    let isUser: Bool

    var body: some View {
        let readingDirection = messageDirection(text, fallback: direction)
        Text(text)
            .font(AppFont.body.font(arabic: readingDirection == .rightToLeft))
            .foregroundStyle(AppColor.foreground)
            .multilineTextAlignment(.leading)
            .environment(\.layoutDirection, readingDirection)
            .textSelection(.enabled)
            .lineSpacing(3)
            .padding(.horizontal, isUser ? AppSpacing.sm : 0)
            .padding(.vertical, isUser ? 9 : 3)
            .background(isUser ? AppColor.card : .clear, in: RoundedRectangle(cornerRadius: AppRadius.card))
            .padding(isUser ? .leading : .trailing, isUser ? AppSpacing.xl : AppSpacing.md)
            .frame(maxWidth: .infinity, alignment: isUser ? .trailing : .leading)
            .accessibilityElement(children: .combine)
    }
}

struct ChatMessages: View {
    let messages: [ChatMessage]
    let sending: Bool
    let language: String
    var showsSavedAds = false
    var reviewCampaignID: String? = nil
    var onReviewCampaign: (() -> Void)? = nil

    var body: some View {
        LazyVStack(spacing: AppSpacing.md) {
            ForEach(messages.filter { $0.role == "customer" || $0.role == "agent" }) { message in
                ChatBubble(text: message.text, isUser: message.role == "customer")
                    .accessibilityLabel(Copy.text(message.role == "customer" ? "You" : "AdPilot",
                                                  message.role == "customer" ? "أنت" : "أدبايلوت", language: language)
                                        + ": " + message.text)
                    .id(message.id)
                if let id = message.reviewCampaignId, id == reviewCampaignID,
                   message.id == messages.last?.id, let onReviewCampaign {
                    Button(action: onReviewCampaign) {
                        Label(Copy.text("Open ad card", "افتح بطاقة الإعلان", language: language), systemImage: "rectangle.portrait")
                            .appFont(.secondary, weight: .semibold)
                    }
                    .buttonStyle(.bordered)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                if showsSavedAds, let advertisements = message.advertisements {
                    ForEach(advertisements) { preview in SavedAdCard(preview: preview) }
                }
            }
            if sending {
                HStack(spacing: AppSpacing.sm) {
                    ProgressView().controlSize(.small)
                    Text(Copy.text("AdPilot is responding…", "أدبايلوت يكتب الرد…", language: language))
                        .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                    Spacer()
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

struct ChatComposer: View {
    @Environment(\.layoutDirection) private var direction
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var model: AppModel
    @Binding var text: String
    @Binding var sending: Bool
    let language: String
    var picker: Binding<PhotosPickerItem?>? = nil
    var hasPhoto = false
    var attachmentPreview: Data? = nil
    var onRemovePhoto: (() -> Void)? = nil
    let onSend: (String) async throws -> Void
    @State private var issue: String?
    @State private var retryAt: Date?
    @State private var retryReason: ChatWaitReason?
    @State private var retryMessage = ""

    private var legacyRetryToCheck: Date? {
        guard APIEnvironment.isLocalSimulator, scenePhase == .active,
              retryReason?.isLegacyConversationLimit == true else { return nil }
        return retryAt
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let seconds = retryAt.map { max(0, Int(ceil($0.timeIntervalSince(context.date)))) } ?? 0
            let canSend = !sending && seconds == 0 && (hasPhoto || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                if let issue {
                    HStack(alignment: .top, spacing: AppSpacing.xs) {
                        Image(systemName: seconds > 0 ? "clock" : "exclamationmark.circle")
                        Text(seconds > 0 ? retryMessage + " " + waiting(seconds) : issue)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .appFont(.caption)
                    .foregroundStyle(AppColor.mutedForeground)
                    .accessibilityElement(children: .combine)
                }
                if hasPhoto, let onRemovePhoto {
                    HStack(spacing: AppSpacing.xs) {
                        if let attachmentPreview, let image = UIImage(data: attachmentPreview) {
                            Image(uiImage: image).resizable().scaledToFill()
                                .frame(width: 36, height: 36)
                                .clipShape(RoundedRectangle(cornerRadius: AppRadius.field))
                                .accessibilityHidden(true)
                        }
                        Text(label("Photo attached", "صورة مرفقة")).appFont(.caption)
                        Spacer()
                        Button(action: onRemovePhoto) {
                            Image(systemName: "xmark.circle").frame(width: 44, height: 44)
                        }
                        .disabled(sending)
                        .accessibilityLabel(label("Remove attached photo", "إزالة الصورة المرفقة"))
                    }
                    .padding(.leading, AppSpacing.xs)
                }
                HStack(alignment: .bottom, spacing: AppSpacing.xs) {
                    if let picker {
                        PhotosPicker(selection: picker, matching: .images) {
                            Image(systemName: "plus")
                                .font(.body.weight(.medium))
                                .foregroundStyle(AppColor.foreground)
                                .frame(width: 44, height: 44)
                        }
                        .accessibilityLabel(label("Attach a product photo", "إرفاق صورة للمنتج"))
                        .disabled(sending)
                    }
                    let placeholder = label("Message AdPilot", "راسل أدبايلوت")
                    TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(AppColor.mutedForeground), axis: .vertical)
                        .accessibilityLabel(placeholder)
                        .lineLimit(1...4)
                        .appFont(.body)
                        .foregroundStyle(AppColor.foreground)
                        .multilineTextAlignment(.leading)
                        .environment(\.layoutDirection, messageDirection(text, fallback: direction))
                        .padding(.horizontal, 4)
                        .padding(.vertical, 10)
                        .frame(minHeight: 44)

                    Button(action: submit) {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 18, weight: .semibold))
                            .frame(width: 44, height: 44)
                            .foregroundStyle(canSend ? AppColor.primaryForeground : AppColor.mutedForeground)
                            .background {
                                Circle().fill(canSend ? AppColor.violet : AppColor.muted)
                                    .padding(5)
                            }
                    }
                    .buttonStyle(.plain)
                    .disabled(!canSend)
                    .accessibilityLabel(label("Send message", "إرسال الرسالة"))
                }
                .padding(2)
                .background(AppColor.input, in: RoundedRectangle(cornerRadius: 24))
                .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(AppColor.border) }
            }
            .padding(.horizontal, AppSpacing.md)
            .padding(.vertical, AppSpacing.xs)
            .background(AppColor.background)

        }
        .task(id: legacyRetryToCheck) {
            guard let deadline = legacyRetryToCheck else { return }
            // Read only the local server's policy. A spent budget, provider throttle, or burst wait stays in force.
            while !Task.isCancelled && Date() < deadline {
                if let status = try? await model.api.liveBackendStatus(language: language),
                   !Task.isCancelled, legacyRetryToCheck == deadline, status.retires(retryReason) {
                    clearIssue()
                    return
                }
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
            }
        }
    }

    private func label(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: language) }

    private func waiting(_ seconds: Int) -> String {
        if seconds < 60 { return label("Try again in \(seconds) seconds.", "حاول مجدداً خلال \(seconds) ثانية.") }
        let minutes = (seconds + 59) / 60
        if minutes >= 60 {
            let hours = minutes / 60
            let remainder = minutes % 60
            return label("Try again in \(hours) hr \(remainder) min.", "حاول مجدداً خلال \(hours) ساعة و\(remainder) دقيقة.")
        }
        return label("Try again in \(minutes) min.", "حاول مجدداً خلال \(minutes) دقيقة.")
    }

    private func submit() {
        let draft = text
        let submitted = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !submitted.isEmpty || hasPhoto, !sending, retryAt.map({ $0 <= Date() }) != false else { return }
        sending = true
        clearIssue()
        Task {
            defer { sending = false }
            do {
                try await onSend(submitted)
                if text == draft { text = "" }
            } catch APIError.chatWait(let message, let retryAfter, let reason) {
                retryMessage = message
                issue = retryAfter == nil ? message : label("You can now try sending your message again.", "يمكنك الآن إعادة إرسال رسالتك.")
                retryReason = reason
                retryAt = retryAfter.map { Date().addingTimeInterval($0) }
            } catch {
                issue = error.localizedDescription + " " + label("Your message is still here. Tap Send to retry.", "رسالتك ما زالت هنا. اضغط إرسال للمحاولة مجدداً.")
            }
        }
    }

    private func clearIssue() {
        issue = nil
        retryAt = nil
        retryReason = nil
        retryMessage = ""
    }
}
