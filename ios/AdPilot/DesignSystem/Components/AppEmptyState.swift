import SwiftUI

struct AppEmptyState: View {
    let systemImage: String
    let message: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(spacing: AppSpacing.md) {
            Image(systemName: systemImage)
                .font(.title2.weight(.medium))
                .frame(width: 64, height: 64)
                .background(AppColor.primary.opacity(0.10), in: Circle())
                .foregroundStyle(AppColor.primary)
                .accessibilityHidden(true)
            Text(message)
                .appFont(.secondary)
                .foregroundStyle(AppColor.mutedForeground)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let actionTitle, let action {
                AppButton(actionTitle, action: action)
            }
        }
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity)
        .padding(AppSpacing.xl)
        .accessibilityElement(children: .contain)
    }
}

#Preview("Empty") {
    AppEmptyState(
        systemImage: "house",
        message: "No ads yet. Start with a sentence about what you want to promote.",
        actionTitle: "Start from Home",
        action: {}
    )
}

#Preview("Dark") {
    AppEmptyState(systemImage: "building.2", message: "No businesses yet.", actionTitle: "Add", action: {})
        .padding(AppSpacing.lg)
        .background(AppColor.background)
        .preferredColorScheme(.dark)
}

#Preview("Large text") {
    AppEmptyState(systemImage: "text.bubble", message: "No saved briefs yet.", actionTitle: "Start from Home", action: {})
        .environment(\.dynamicTypeSize, .accessibility3)
}
