import SwiftUI

private struct PlanPackage: Decodable, Identifiable {
    let id, name: String
    let aed, messages, accounts: Int
    let quotas: [Int]
}
private struct PlanMedium: Decodable, Identifiable {
    let id, label: String
}
private struct PlanEntry: Codable, Equatable {
    var day: Int
    var kind, goal: String
}
private struct PlanDraft: Codable, Equatable {
    var packageId, topic: String
    var entries: [PlanEntry]
}
private struct PlanMonth: Decodable {
    let packages: [PlanPackage]
    let media: [PlanMedium]
    let days: Int
    let revision: Int
    let draft: PlanDraft?
}
private struct PlanResult: Decodable {
    let revision: Int?
    let draft: PlanDraft
}
private struct PlanEdit: Identifiable {
    let id: Int
    let entry: PlanEntry
}

struct MonthlyPlanView: View {
    @EnvironmentObject private var model: AppModel
    private let endpoint = "/api/monthly-plan"
    private let calendar = Calendar(identifier: .gregorian)
    @State private var month: Date = {
        let c = Calendar(identifier: .gregorian)
        let first = c.dateInterval(of: .month, for: Date())!.start
        return c.date(byAdding: .month, value: 1, to: first)!
    }()
    @State private var loaded: PlanMonth?
    @State private var draft: PlanDraft?
    @State private var original: PlanDraft?
    @State private var revision = 0
    @State private var day = 1
    @State private var all = false
    @State private var busy = false
    @State private var error = ""
    @State private var nextMonth: Date?
    @State private var smaller: PlanPackage?
    @State private var edit: PlanEdit?
    @State private var remove: Int?

    private func t(_ key: String) -> String { Copy.error(key, language: model.language) }
    private var key: String {
        String(format: "%04d-%02d", calendar.component(.year, from: month), calendar.component(.month, from: month))
    }
    private var start: Int {
        calendar.isDate(month, equalTo: Date(), toGranularity: .month) ? calendar.component(.day, from: Date()) : 1
    }
    private var rows: [PlanEntry] { draft?.entries ?? [] }
    private func used(_ id: String) -> Int { rows.filter { $0.kind == id }.count }
    private func dateLabel(_ d: Int) -> String {
        let date = calendar.date(byAdding: .day, value: d-1, to: month)!
        return date.formatted(.dateTime.locale(Locale(identifier: model.language)).weekday().month().day())
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 18) {
                monthBar
                Text(t("Draft only. No payment, generation or publishing."))
                    .font(.footnote).foregroundStyle(AppColor.mutedForeground)
                if busy { ProgressView() }
                if let data = loaded {
                    Text(t("Choose a package")).font(.headline)
                    ForEach(data.packages) { item in packageCard(item, data) }
                    Text(t("Video quotas exclude sound. Instagram features depend on availability."))
                        .font(.caption).foregroundStyle(AppColor.mutedForeground)
                    if let pack = data.packages.first(where: { $0.id == draft?.packageId }) {
                        controls(pack, data)
                        calendarGrid(data.days)
                        entryList(pack, data)
                    }
                }
                if !error.isEmpty {
                    Text(error).foregroundStyle(.red)
                    Button(t("Reload")) { move(to: month) }
                }
            }
            .padding()
            .disabled(busy)
        }
        .background(AppColor.background)
        .navigationTitle(t("Monthly plan"))
        .safeAreaInset(edge: .bottom) {
            if draft != nil {
                HStack {
                    Text(t(original == draft ? "Plan saved" : "Unsaved changes")).font(.footnote)
                    Spacer()
                    Button(t("Save plan")) { Task { await send("save") } }
                        .buttonStyle(.borderedProminent).disabled(busy || original == draft)
                }.padding().background(.regularMaterial)
            }
        }
        .task { if loaded == nil { await load() } }
        .alert(t("Discard unsaved edits?"), isPresented: showing($nextMonth)) {
            Button(t("Cancel"), role: .cancel) {}
            Button(t("Reload"), role: .destructive) {
                if let nextMonth { switchMonth(nextMonth) }
            }
        }
        .alert(t("This package is smaller. Clear entries and start again?"), isPresented: showing($smaller)) {
            Button(t("Cancel"), role: .cancel) {}
            Button(t("Apply"), role: .destructive) {
                if let smaller { select(smaller, entries: []) }
            }
        }
        .alert(t("Remove this ad from the plan?"), isPresented: showing($remove)) {
            Button(t("Cancel"), role: .cancel) {}
            Button(t("Remove"), role: .destructive) {
                if let remove { draft?.entries.remove(at: remove) }
            }
        }
        .sheet(item: $edit) { editor in
            if let data = loaded, let pack = data.packages.first(where: { $0.id == draft?.packageId }) {
                PlanEntryEditor(entry: editor.entry, index: editor.id, rows: rows, data: data,
                                pack: pack, label: dateLabel, t: t) { entry, swap in
                    var items = rows
                    if let swap { items[swap].kind = items[editor.id].kind }
                    if editor.id == items.count { items.append(entry) } else { items[editor.id] = entry }
                    draft?.entries = items
                    day = entry.day
                    edit = nil
                }
            }
        }
    }

    private func showing<Value>(_ value: Binding<Value?>) -> Binding<Bool> {
        Binding(get: { value.wrappedValue != nil }, set: { if !$0 { value.wrappedValue = nil } })
    }
    private var monthBar: some View {
        HStack {
            Button { step(-1) } label: { Image(systemName: "chevron.backward").frame(width: 44, height: 44) }
            Spacer()
            Text(month.formatted(.dateTime.locale(Locale(identifier: model.language)).month(.wide).year()))
                .font(.title3.bold())
            Spacer()
            Button { step(1) } label: { Image(systemName: "chevron.forward").frame(width: 44, height: 44) }
        }.buttonStyle(.bordered)
    }
    private func step(_ n: Int) {
        if let date = calendar.date(byAdding: .month, value: n, to: month),
           (2000...2099).contains(calendar.component(.year, from: date)) { move(to: date) }
    }
    private func move(to date: Date) {
        if draft != original { nextMonth = date } else { switchMonth(date) }
    }
    private func switchMonth(_ date: Date) {
        month = date
        loaded = nil
        draft = nil
        original = nil
        all = false
        Task { await load() }
    }
    private func select(_ item: PlanPackage, entries: [PlanEntry]) {
        draft = PlanDraft(packageId: item.id, topic: draft?.topic ?? "", entries: entries)
    }
    private func packageCard(_ item: PlanPackage, _ data: PlanMonth) -> some View {
        let chosen = draft?.packageId == item.id
        return Button {
            if data.media.indices.contains(where: { used(data.media[$0].id) > item.quotas[$0] }) {
                smaller = item
            } else { select(item, entries: rows) }
        } label: {
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Label(item.name, systemImage: chosen ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(chosen ? AppColor.primary : AppColor.foreground)
                    Spacer()
                    Text("\(item.aed) " + t("AED / month"))
                }.font(.headline)
                ForEach(data.media.indices, id: \.self) { i in
                    if item.quotas[i] > 0 {
                        Text("\(item.quotas[i]) × " + t(data.media[i].label)).font(.subheadline)
                    }
                }
                Text("\(item.messages) " + t("assistant messages") + " · \(item.accounts) " + t("Instagram accounts"))
                    .font(.caption).foregroundStyle(AppColor.mutedForeground)
            }
            .multilineTextAlignment(.leading).padding()
            .background(AppColor.card, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(chosen ? AppColor.primary : AppColor.border))
        }.buttonStyle(.plain)
    }
    private func controls(_ pack: PlanPackage, _ data: PlanMonth) -> some View {
        let total = pack.quotas.reduce(0,+)
        return VStack(alignment: .leading, spacing: 12) {
            TextField(t("Product or campaign theme"), text: Binding(get: { draft?.topic ?? "" },
                set: { draft?.topic = String($0.prefix(100)) })).textFieldStyle(.roundedBorder)
            Button(t(rows.isEmpty ? "Suggest a schedule" : "Suggest remaining ads")) {
                Task { await send("suggest") }
            }.buttonStyle(.borderedProminent).disabled(rows.count >= total)
            Text(t("Planned") + " \(rows.count) / \(total)").font(.headline)
            ForEach(data.media.indices, id: \.self) { i in
                if pack.quotas[i] > 0 {
                    HStack {
                        Text(t(data.media[i].label))
                        Spacer()
                        Text("\(used(data.media[i].id)) / \(pack.quotas[i])").monospacedDigit()
                    }.font(.footnote)
                }
            }
        }
    }
    private func calendarGrid(_ days: Int) -> some View {
        let offset = calendar.component(.weekday, from: month)-1
        let symbols = Locale(identifier: model.language)
        let weekdays = DateFormatter()
        weekdays.locale = symbols
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7)) {
            ForEach(0..<7, id: \.self) { i in Text(weekdays.veryShortStandaloneWeekdaySymbols[i]).font(.caption) }
            ForEach(0..<(offset + days), id: \.self) { i in
                if i < offset { Color.clear.frame(height: 44) }
                else {
                    let d = i-offset+1
                    let count = rows.filter { $0.day == d }.count
                    Button { day = d; all = false } label: {
                        VStack(spacing: 2) {
                            Text("\(d)").font(.subheadline)
                            Text(count > 0 ? "• \(count)" : " ").font(.caption2).foregroundStyle(AppColor.primary)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(day == d && !all ? AppColor.primary.opacity(0.16) : AppColor.card,
                                    in: RoundedRectangle(cornerRadius: 9))
                    }.buttonStyle(.plain).accessibilityLabel(dateLabel(d) + " · \(count)")
                }
            }
        }
    }
    @ViewBuilder private func entryList(_ pack: PlanPackage, _ data: PlanMonth) -> some View {
        HStack {
            Text(all ? t("All dates") : dateLabel(day)).font(.headline)
            Spacer()
            Button(t(all ? "Selected day" : "All dates")) { all.toggle() }
        }
        if let i = data.media.indices.first(where: { used(data.media[$0].id) < pack.quotas[$0] }) {
            Button { edit = PlanEdit(id: rows.count, entry: PlanEntry(day: day, kind: data.media[i].id, goal: "")) }
            label: { Label(t("Add ad"), systemImage: "plus") }
        }
        let indices = rows.indices.filter { all || rows[$0].day == day }.sorted { rows[$0].day < rows[$1].day }
        if indices.isEmpty { Text(t("No ads planned here yet")).foregroundStyle(AppColor.mutedForeground) }
        ForEach(indices, id: \.self) { i in
            let row = rows[i]
            VStack(alignment: .leading, spacing: 8) {
                Text((all ? dateLabel(row.day) + " · " : "") + t(data.media.first { $0.id == row.kind }?.label ?? row.kind))
                    .font(.subheadline.bold()).foregroundStyle(AppColor.primary)
                Text(row.goal)
                HStack {
                    Button(t("Edit")) { edit = PlanEdit(id: i, entry: row) }
                    Spacer()
                    Button(t("Remove"), role: .destructive) { remove = i }
                }.buttonStyle(.bordered)
            }.padding().background(AppColor.card, in: RoundedRectangle(cornerRadius: 16))
        }
    }
    private func load() async {
        guard !busy else { return }
        busy = true
        error = ""
        defer { busy = false }
        do {
            let data: PlanMonth = try await model.api.send("GET", endpoint, query: [URLQueryItem(name: "month", value: key)])
            guard data.days > 0, data.packages.allSatisfy({ $0.quotas.count == data.media.count }) else {
                throw APIError.message(t("Reload"))
            }
            loaded = data
            revision = data.revision
            draft = data.draft
            original = data.draft
            day = rows.map(\.day).min() ?? start
        } catch { self.error = error.localizedDescription }
    }
    private func send(_ action: String) async {
        guard !busy, let current = draft else { return }
        busy = true
        error = ""
        defer { busy = false }
        do {
            let payload = try JSONSerialization.jsonObject(with: JSONEncoder().encode(current))
            let body: [String: Any] = ["action": action, "month": key, "revision": revision,
                                       "draft": payload, "firstDay": start, "language": model.language]
            let response: PlanResult = try await model.api.send("POST", endpoint, body: body)
            draft = response.draft
            if let newRevision = response.revision {
                revision = newRevision
                original = response.draft
            } else {
                day = start
                all = false
            }
        } catch { self.error = error.localizedDescription }
    }
}

private struct PlanEntryEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var entry: PlanEntry
    @State private var swap = -1
    let index: Int
    let rows: [PlanEntry]
    let data: PlanMonth
    let pack: PlanPackage
    let label: (Int) -> String
    let t: (String) -> String
    let apply: (PlanEntry, Int?) -> Void

    private func full(_ i: Int) -> Bool {
        rows.filter { $0.kind == data.media[i].id }.count >= pack.quotas[i]
    }
    private var needsSwap: Bool {
        guard rows.indices.contains(index), entry.kind != rows[index].kind,
              let i = data.media.firstIndex(where: { $0.id == entry.kind }) else { return false }
        return full(i)
    }
    var body: some View {
        NavigationStack {
            Form {
                Picker(t("Date"), selection: $entry.day) {
                    ForEach(1...data.days, id: \.self) { d in Text(label(d)).tag(d) }
                }
                Picker(t("Ad format"), selection: $entry.kind) {
                    ForEach(data.media.indices, id: \.self) { i in
                        if pack.quotas[i] > 0 && (index < rows.count || !full(i)) {
                            Text(t(data.media[i].label)).tag(data.media[i].id)
                        }
                    }
                }.onChange(of: entry.kind) { _, _ in swap = -1 }
                if needsSwap {
                    Picker(t("Quota full. Swap formats with"), selection: $swap) {
                        Text(t("Select an ad")).tag(-1)
                        ForEach(rows.indices, id: \.self) { i in
                            if rows[i].kind == entry.kind {
                                Text(label(rows[i].day) + " · " + rows[i].goal).tag(i)
                            }
                        }
                    }
                }
                Section(t("Goal of this ad")) {
                    TextField(t("Goal of this ad"), text: $entry.goal, axis: .vertical).lineLimit(3...8)
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(t("Apply")) { apply(entry, needsSwap ? swap : nil) }
                        .disabled(entry.goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                                  entry.goal.utf16.count > 240 || (needsSwap && swap < 0))
                }
            }
        }
    }
}
