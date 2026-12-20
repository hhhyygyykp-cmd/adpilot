import PhotosUI
import SwiftUI

struct AccountView: View {
    @EnvironmentObject private var model: AppModel
    @AppStorage("adpilot.appearance") private var appearance = AppAppearance.dark
    @State private var showAccount = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: AppSpacing.md) {
                        let name = model.customer?.name ?? ""
                        if let first = name.first {
                            Text(String(first).uppercased())
                                .appFont(.section)
                                .foregroundStyle(AppColor.foreground)
                                .frame(width: 48, height: 48)
                                .background(AppColor.card, in: Circle())
                                .accessibilityHidden(true)
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(name).appFont(.section).accessibilityAddTraits(.isHeader)
                            Text(model.customer?.email ?? "")
                                .environment(\.layoutDirection, .leftToRight)
                                .appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                                .textSelection(.enabled)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, AppSpacing.sm)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                }
                Section(copy("Workspace", "مساحة العمل")) {
                    if model.customer?.usesPersonalWorkspace == true {
                        NavigationLink {
                            WorkspaceSettingsView(businessID: nil)
                        } label: {
                            WorkspaceRow(icon: "person.text.rectangle", title: copy("Personal workspace", "مساحة العمل الشخصية"))
                        }
                    } else {
                        ForEach(model.businesses) { business in
                            NavigationLink {
                                WorkspaceSettingsView(businessID: business.id)
                            } label: {
                                WorkspaceRow(icon: "building.2", title: business.name.isEmpty ? copy("New business", "نشاط جديد") : business.name,
                                             detail: business.isActive ? copy("Active workspace", "مساحة العمل النشطة") : nil)
                            }
                        }
                        NavigationLink {
                            BusinessTab()
                        } label: {
                            WorkspaceRow(icon: "square.stack", title: copy("Manage businesses", "إدارة الأنشطة التجارية"))
                        }
                    }
                }
                .listRowBackground(AppColor.card)

                Section(copy("Preferences", "التفضيلات")) {
                    Picker(copy("Language", "اللغة"), selection: Binding(get: { model.language }, set: { value in
                        Task { await model.saveLanguage(value) }
                    })) {
                        ForEach(Copy.languages, id: \.self) { code in
                            Text(Copy.names[code] ?? code).tag(code)
                        }
                    }
                    Picker(copy("Appearance", "المظهر"), selection: $appearance) {
                        ForEach(AppAppearance.allCases) { option in
                            Text(option.label(model.language)).tag(option)
                        }
                    }
                }
                .listRowBackground(AppColor.card)

                Section(copy("Account", "الحساب")) {
                    Button { showAccount = true } label: {
                        WorkspaceRow(icon: "person.crop.circle", title: copy("Account settings", "إعدادات الحساب"), showsDisclosure: true)
                    }.buttonStyle(.plain)

                    if model.customer?.isAdmin == true {
                        Button { model.showAdmin = true } label: {
                            WorkspaceRow(icon: "checkmark.shield", title: copy("Admin dashboard", "لوحة الإدارة"), showsDisclosure: true)
                        }.buttonStyle(.plain)
                    }
                    if let error = model.errorMessage, !error.isEmpty {
                        Text(error).appFont(.caption).foregroundStyle(AppColor.destructive)
                    }
                }
                .listRowBackground(AppColor.card)
            }
            .appFont(.body)
            .scrollContentBackground(.hidden)
            .background(AppColor.background)
            .foregroundStyle(AppColor.foreground)
            .navigationTitle(copy("Profile", "الملف"))
            .sheet(isPresented: $showAccount) { AccountEditor() }
            .refreshable { await model.refreshLists() }
            .task(id: model.tab) { if model.tab == 4 { await model.refreshLists() } }
        }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

struct WorkspaceSettingsView: View {
    @EnvironmentObject private var model: AppModel
    let businessID: String?
    @State private var workspace: Business?
    @State private var showPreferences = false
    @State private var error: String?

    var body: some View {
        Group {
            if let workspace {
                List {
                    Section(copy("Workspace", "مساحة العمل")) {
                        NavigationLink {
                            BusinessDetailsView(business: workspace)
                        } label: {
                            WorkspaceRow(icon: "building.2", title: copy("Workspace information", "معلومات مساحة العمل"))
                        }
                        NavigationLink {
                            WorkspaceCatalogView(businessID: workspace.id)
                        } label: {
                            WorkspaceRow(icon: "square.grid.2x2", title: copy("Product catalog", "كتالوج المنتجات"))
                        }
                        NavigationLink {
                            BrandAssetsView(businessID: workspace.id)
                        } label: {
                            WorkspaceRow(icon: "photo.on.rectangle", title: copy("Brand assets", "مواد العلامة"))
                        }
                        Button { showPreferences = true } label: {
                            WorkspaceRow(icon: "person.text.rectangle", title: copy("Saved preferences", "التفضيلات المحفوظة"), showsDisclosure: true)
                        }
                        .buttonStyle(.plain)
                        if workspace.personalWorkspace != true && !workspace.isActive {
                            Button(copy("Use this workspace", "استخدم مساحة العمل هذه")) {
                                Task { await model.activateBusiness(workspace.id); await load() }
                            }
                            .frame(minHeight: 44)
                        }
                    }
                    .listRowBackground(AppColor.card)
                    if model.localTestMode == nil, workspace.personalWorkspace != true {
                        Section(copy("Connections", "الروابط")) {
                            NavigationLink {
                                WorkspaceInstagramView(businessID: workspace.id)
                            } label: {
                                WorkspaceRow(icon: "camera", title: copy("Instagram", "إنستغرام"))
                            }
                        }
                        .listRowBackground(AppColor.card)
                    }
                }
                .scrollContentBackground(.hidden)
                .sheet(isPresented: $showPreferences) { AssistantMemoryView(businessID: workspace.id) }
            } else if let error {
                AppEmptyState(systemImage: "building.2", message: error, actionTitle: copy("Try again", "حاول مجدداً")) {
                    Task { await load() }
                }.padding(AppSpacing.lg)
            } else { ProgressView() }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AppColor.background)
        .navigationTitle(workspace?.name.isEmpty == false ? workspace?.name ?? "" : copy("Workspace", "مساحة العمل"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            let id: String
            if let businessID { id = businessID }
            else { id = try await model.ensurePersonalWorkspace() }
            workspace = try await model.assistantBusiness(id)
        } catch { self.error = copy("The workspace couldn’t be opened.", "تعذّر فتح مساحة العمل.") }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

private struct BusinessDetailsView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let business: Business
    @State private var fields: [String: String] = [:]
    @State private var saving = false

    var body: some View {
        ScrollView {
            VStack(spacing: AppSpacing.md) {
                AppCard {
                    field("name", copy("Workspace name", "اسم مساحة العمل"))
                    field("category", copy("Industry", "القطاع"))
                    field("description", copy("About the workspace", "نبذة عن مساحة العمل"))
                    field("website", copy("Website", "الموقع الإلكتروني"))
                    field("targetCustomers", copy("Target customers", "العملاء المستهدفون"))
                    field("brandPersonality", copy("Brand voice", "أسلوب العلامة"))
                    field("marketingGoals", copy("Marketing goals", "الأهداف التسويقية"))
                }
                AppButton(copy("Save changes", "احفظ التغييرات"), isLoading: saving,
                          isEnabled: !(fields["name"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
                    Task {
                        saving = true
                        let result = await model.updateBusinessProfile(business.id, fields: fields)
                        saving = false
                        if result != nil { dismiss() }
                    }
                }
                if let error = model.errorMessage { Text(error).appFont(.caption).foregroundStyle(AppColor.destructive) }
            }
            .padding(AppSpacing.lg)
        }
        .background(AppColor.background)
        .navigationTitle(copy("Workspace information", "معلومات مساحة العمل"))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            fields = ["name": business.name, "category": business.category, "description": business.description,
                      "website": business.website, "targetCustomers": business.targetCustomers,
                      "brandPersonality": business.brandPersonality, "marketingGoals": business.marketingGoals]
        }
    }

    private func field(_ key: String, _ label: String) -> some View {
        AppTextField(label: label, text: Binding(get: { fields[key] ?? "" }, set: { fields[key] = $0 }))
    }
    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

struct WorkspaceCatalogView: View {
    @EnvironmentObject private var model: AppModel
    let businessID: String
    @State private var products: [CatalogProduct] = []
    @State private var loading = true
    @State private var error: String?
    @State private var editing: CatalogProduct?
    @State private var adding = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                if loading {
                    AppSkeleton(rows: 3)
                } else if let error {
                    AppEmptyState(systemImage: "square.grid.2x2", message: error, actionTitle: copy("Reload catalog", "أعد تحميل الكتالوج")) {
                        Task { await load() }
                    }
                } else if products.isEmpty {
                    AppEmptyState(systemImage: "square.grid.2x2", message: copy("Add a product to use it in your ads.", "أضف منتجاً لاستخدامه في إعلاناتك."),
                                  actionTitle: copy("Add product", "أضف منتجاً")) { adding = true }
                } else {
                    ForEach(products) { product in
                        Button { editing = product } label: {
                            CatalogProductRow(product: product)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(AppSpacing.lg)
        }
        .background(AppColor.background)
        .navigationTitle(copy("Product catalog", "كتالوج المنتجات"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Image(systemName: "plus") }
                    .accessibilityLabel(copy("Add product", "أضف منتجاً"))
            }
        }
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) {
            CatalogProductEditor(businessID: businessID, product: nil)
        }
        .sheet(item: $editing, onDismiss: { Task { await load() } }) { product in
            CatalogProductEditor(businessID: businessID, product: product)
        }
    }

    private func load() async {
        error = nil
        defer { loading = false }
        do { products = try await model.assistantCatalog(businessID) }
        catch { self.error = copy("The catalog couldn’t be opened.", "تعذّر فتح الكتالوج.") }
    }
    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

struct CatalogProductRow: View {
    let product: CatalogProduct
    var selected = false

    var body: some View {
        HStack(spacing: AppSpacing.md) {
            ZStack {
                AppColor.muted
                if let id = product.photoAssetId {
                    AssistantAssetPhoto(id: id, name: product.name)
                } else {
                    Image(systemName: "photo").foregroundStyle(AppColor.mutedForeground)
                }
            }
            .frame(width: 66, height: 76)
            .clipShape(RoundedRectangle(cornerRadius: AppRadius.field))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: AppSpacing.xs) {
                Text(product.name).appFont(.fieldLabel).foregroundStyle(AppColor.foreground)
                if !product.description.isEmpty {
                    Text(product.description).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                }
            }
            Spacer(minLength: AppSpacing.xs)
            Image(systemName: selected ? "checkmark.circle.fill" : "chevron.forward")
                .font(.subheadline)
                .foregroundStyle(selected ? AppColor.primary : AppColor.mutedForeground)
                .accessibilityHidden(true)
        }
        .padding(AppSpacing.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AppColor.card, in: RoundedRectangle(cornerRadius: AppRadius.card))
        .overlay(RoundedRectangle(cornerRadius: AppRadius.card).strokeBorder(selected ? AppColor.ring : AppColor.border))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct CatalogProductEditor: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let businessID: String
    let product: CatalogProduct?
    @State private var added: CatalogProduct?
    @State private var name = ""
    @State private var description = ""
    @State private var facts = ""
    @State private var picker: PhotosPickerItem?
    @State private var photo: Data?
    @State private var uploadedID: String?
    @State private var busy = false
    @State private var error: String?

    private var existing: CatalogProduct? { added ?? product }
    private var verified: [String] { facts.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: AppSpacing.md) {
                    AppCard {
                        if let existing {
                            Text(existing.name).appFont(.section)
                            if !existing.description.isEmpty { Text(existing.description).appFont(.secondary).foregroundStyle(AppColor.mutedForeground) }
                        } else {
                            AppTextField(label: copy("Product name", "اسم المنتج"), text: $name)
                            AppTextField(label: copy("Description", "الوصف"), text: $description)
                        }
                        if let photo, let image = UIImage(data: photo) {
                            Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 220)
                                .accessibilityLabel(copy("Selected product photo", "صورة المنتج المختارة"))
                        } else if let id = existing?.photoAssetId {
                            AssistantAssetPhoto(id: id, name: existing?.name ?? "").frame(maxHeight: 220)
                        }
                        PhotosPicker(selection: $picker, matching: .images) {
                            Label(copy("Choose product photo", "اختر صورة المنتج"), systemImage: "photo")
                                .appFont(.button).frame(minHeight: 44)
                        }
                        Text(copy("Verified facts, one per line", "الحقائق الموثّقة، حقيقة في كل سطر")).appFont(.fieldLabel)
                        TextField(copy("For example, bottle size", "مثل حجم العبوة"), text: $facts, axis: .vertical)
                            .lineLimit(2...8).appFont(.body)
                    }
                    if let error { Text(error).appFont(.caption).foregroundStyle(AppColor.destructive) }
                    AppButton(copy("Save product", "احفظ المنتج"), isLoading: busy,
                              isEnabled: existing != nil || !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
                        Task { await save() }
                    }
                }
                .padding(AppSpacing.lg)
            }
            .background(AppColor.background)
            .navigationTitle(product == nil ? copy("Add product", "أضف منتجاً") : copy("Product evidence", "معلومات المنتج الموثّقة"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button(copy("Close", "إغلاق")) { dismiss() }.disabled(busy)
            }}
            .task { facts = product?.verifiedFacts?.joined(separator: "\n") ?? "" }
            .task(id: picker) {
                guard let picker else { return }
                guard let bytes = try? await picker.loadTransferable(type: Data.self),
                      let image = UIImage(data: bytes), let jpeg = image.jpegData(compressionQuality: 0.87), !Task.isCancelled else { return }
                photo = jpeg
                uploadedID = nil
            }
        }
    }

    private func save() async {
        guard verified.count <= 8, verified.allSatisfy({ $0.count <= 160 }) else {
            error = copy("Use up to eight short facts.", "اكتب ثماني حقائق قصيرة كحد أقصى.")
            return
        }
        busy = true
        error = nil
        defer { busy = false }
        do {
            if existing == nil {
                let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
                let catalog: CatalogPayload = try await model.api.send("POST", "/api/businesses/\(businessID)/catalog",
                    body: ["action": "add", "name": title, "description": description])
                added = catalog.products.first { $0.name == title }
            }
            guard let existing else { throw APIError.message(copy("The product couldn’t be found.", "تعذّر العثور على المنتج.")) }
            if uploadedID == nil, let photo {
                uploadedID = try await model.uploadProductPhoto(businessId: businessID, data: photo, filename: "catalog-product.jpg")
            }
            if photo != nil || verified != (existing.verifiedFacts ?? []) {
                let asset = uploadedID ?? existing.photoAssetId
                let _: CatalogPayload = try await model.api.send("POST", "/api/businesses/\(businessID)/catalog",
                    body: ["action": "setProductEvidence", "productId": existing.id,
                           "photoAssetId": asset.map { $0 as Any } ?? NSNull(), "verifiedFacts": verified])
            }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

private struct WorkspaceAsset: Decodable, Identifiable {
    let id: String
    let kind: String
    let originalName: String
}

private struct BrandAssetsView: View {
    @EnvironmentObject private var model: AppModel
    let businessID: String
    @State private var assets: [WorkspaceAsset] = []
    @State private var picker: PhotosPickerItem?
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                PhotosPicker(selection: $picker, matching: .images) {
                    Label(copy("Upload brand logo", "ارفع شعار العلامة"), systemImage: "square.and.arrow.up")
                        .appFont(.button).frame(minHeight: 44)
                }
                .disabled(loading)
                if loading { AppSkeleton(rows: 2) }
                if let error { Text(error).appFont(.caption).foregroundStyle(AppColor.destructive) }
                if assets.isEmpty && !loading && error == nil {
                    Text(copy("Your brand logo and product photos will appear here.", "سيظهر شعار علامتك وصور منتجاتك هنا."))
                        .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                }
                ForEach(assets) { asset in
                    AppCard {
                        HStack(spacing: AppSpacing.md) {
                            AssistantAssetPhoto(id: asset.id, name: asset.originalName).frame(width: 56, height: 56)
                            VStack(alignment: .leading, spacing: AppSpacing.xxs) {
                                Text(asset.kind == "logo" ? copy("Logo", "الشعار") : copy("Product photo", "صورة منتج"))
                                    .appFont(.fieldLabel)
                                Text(asset.originalName).appFont(.caption).foregroundStyle(AppColor.mutedForeground)
                            }
                        }
                    }
                }
            }
            .padding(AppSpacing.lg)
        }
        .background(AppColor.background)
        .navigationTitle(copy("Brand assets", "مواد العلامة"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .task(id: picker) {
            guard let picker else { return }
            loading = true
            error = nil
            defer { loading = false; self.picker = nil }
            do {
                guard let bytes = try await picker.loadTransferable(type: Data.self),
                      let png = UIImage(data: bytes)?.pngData() else { throw APIError.message(copy("Photo couldn’t be read.", "تعذّرت قراءة الصورة.")) }
                try await model.uploadLogo(businessId: businessID, data: png)
                await load()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func load() async {
        struct Payload: Decodable { let assets: [WorkspaceAsset] }
        error = nil
        defer { loading = false }
        do {
            let payload: Payload = try await model.api.send("GET", "/api/businesses/\(businessID)/assets")
            assets = payload.assets
        } catch { self.error = error.localizedDescription }
    }
    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}

private struct WorkspaceInstagramView: View {
    @EnvironmentObject private var model: AppModel
    let businessID: String
    @State private var loading = true

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: AppSpacing.md) {
                if loading {
                    AppSkeleton(rows: 2)
                } else if model.customerInstagram == nil || model.customerInstagram?.status == "not_configured" {
                    AppEmptyState(systemImage: "link", message: copy("Instagram is unavailable right now. You can still create ads.", "ربط إنستغرام غير متاح حاليًا. يمكنك متابعة إنشاء الإعلانات."),
                                  actionTitle: copy("Try again", "حاول مجددًا")) {
                        Task { await refresh() }
                    }
                } else if let instagram = model.customerInstagram, instagram.status == "connected" {
                    Text(instagram.username.map { "@\($0)" } ?? copy("Connected", "متصل")).appFont(.section)
                    AppButton(copy("Analyze profile", "حلّل الملف"), role: .outline) {
                        Task { await model.analyzeCustomerInstagram(businessID) }
                    }
                    AppButton(copy("Disconnect", "افصل الحساب"), role: .ghost) {
                        Task { await model.disconnectCustomerInstagram(businessID) }
                    }
                } else {
                    Text(copy("Connect your professional account for insights. We won’t post from your account.", "اربط حسابك الاحترافي لتحليل أدائه. لن ننشر من حسابك."))
                        .appFont(.secondary).foregroundStyle(AppColor.mutedForeground)
                    AppButton(copy("Connect Instagram", "اربط إنستغرام")) {
                        Task { await model.connectCustomerInstagram(businessID) }
                    }
                }
            }
            .padding(AppSpacing.lg)
        }
        .background(AppColor.background)
        .navigationTitle(copy("Instagram", "إنستغرام"))
        .task(id: businessID) { await refresh() }
    }

    private func refresh() async {
        loading = true
        await model.loadCustomerInstagram(businessID)
        if !Task.isCancelled { loading = false }
    }

    private func copy(_ en: String, _ ar: String) -> String { Copy.text(en, ar, language: model.language) }
}
