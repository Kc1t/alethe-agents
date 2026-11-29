import AletheDesign
import AlethePluginKit
import SwiftUI

struct PluginsWebPanel: View {
    private enum Page { case installed, explore }
    private enum Filter: CaseIterable {
        case all, enabled, disabled, updates
        var title: LocalizedStringKey {
            if self == .enabled { return "settings.web.reference.market.stateEnabled" }
            if self == .disabled { return "settings.web.reference.market.stateDisabled" }
            return self == .updates ? "plugins.web.updates" : "plugins.web.all"
        }
    }

    @Environment(AppEnvironment.self) private var environment
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @FocusState private var searchFocused: Bool
    @State private var model = PluginCatalogWebModel()
    @State private var query = ""
    @State private var page = Page.installed
    @State private var filter = Filter.all
    @State private var showsUnavailable = false
    @State private var marketplace = false
    @State private var selectedID: String?
    @State private var loaded = false

    private var rows: [PluginCatalogWebModel.Row] {
        model.rows(environment.plugins).sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private func matches(_ row: PluginCatalogWebModel.Row) -> Bool {
        let text = ([row.name, row.id, row.description, row.author] + row.capabilities).joined(separator: " ")
        return query.split(whereSeparator: \.isWhitespace).allSatisfy { text.localizedStandardContains(String($0)) }
    }

    private func passesFilter(_ row: PluginCatalogWebModel.Row) -> Bool {
        if filter == .enabled { return row.enabled }
        if filter == .disabled { return !row.enabled }
        return filter == .all || row.update
    }

    var body: some View {
        let all = rows
        let installed = all.filter(\.installed)
        let unavailable = all.filter { !$0.installed && !$0.native && matches($0) }
        VStack(spacing: 0) {
            header
            tabs(installed: installed.count)
            if model.stale { status("settings.web.reference.market.stale") }
            ScrollView {
                LazyVStack(spacing: metrics.size(2)) {
                    if page == .installed {
                        installedPage(installed.filter { matches($0) && passesFilter($0) })
                    } else { explorePage(unavailable) }
                }
                .padding(metrics.size(8))
            }
            .webScrollStyle()
        }
        .background(theme[.bg]).accessibilityIdentifier("plugins.panel")
        .task { model.configure(environment); await model.reload(); loaded = true }
        .alert("plugins.web.operationError", isPresented: $model.error) { Button("plugins.web.ok", role: .cancel) {} }
        .sheet(isPresented: $marketplace) { PluginMarketplaceWebView(model: model, initialSelection: selectedID) }
    }

    private var header: some View {
        HStack(spacing: metrics.size(6)) {
            HStack(spacing: metrics.size(6)) {
                Image(systemName: "magnifyingglass").font(metrics.font(size: 11)).foregroundStyle(theme[.fgMuted])
                TextField("rightSidebar.plugins.search", text: $query).textFieldStyle(.plain)
                    .font(metrics.font(size: 12)).foregroundStyle(theme[.fg]).focused($searchFocused)
            }
            .padding(.horizontal, metrics.size(8)).frame(height: metrics.size(28))
            .background(theme[.bgElevated], in: RoundedRectangle(cornerRadius: metrics.radius(.sm)))
            .overlay(RoundedRectangle(cornerRadius: metrics.radius(.sm))
                .strokeBorder(theme[searchFocused ? .accent : .border], lineWidth: metrics.size(1)))
            if page == .installed { filterMenu }
            Button { Task { await model.reload(refresh: true) } } label: {
                Label("rightSidebar.plugins.refresh", systemImage: "arrow.clockwise").font(metrics.font(size: 13))
            }
            .buttonStyle(AletheAnimatedRightSidebarTabStyle(width: 26, height: 26))
            .disabled(model.loading)
            .help(Text("rightSidebar.plugins.refresh"))
            .accessibilityIdentifier("plugins.refresh")
        }
        .padding(.horizontal, metrics.size(10)).frame(height: metrics.size(44))
    }

    private var filterMenu: some View {
        WebMenu {
            ForEach(Filter.allCases, id: \.self) { option in
                Button { filter = option } label: {
                    WebMenuCheckRow(title: Text(option.title), symbol: "line.3.horizontal.decrease",
                                    selected: filter == option)
                }
                .buttonStyle(WebMenuButtonStyle())
            }
        } label: {
            Image(systemName: "line.3.horizontal.decrease").font(metrics.font(size: 13))
                .foregroundStyle(theme[filter == .all ? .fgMuted : .accent])
                .frame(width: metrics.size(26), height: metrics.size(26)).contentShape(Rectangle())
        }
        .help(Text("plugins.web.status"))
        .accessibilityLabel(Text("plugins.web.status"))
        .accessibilityIdentifier("plugins.filter")
    }

    private func tabs(installed: Int) -> some View {
        HStack(spacing: metrics.size(4)) {
            tab(.installed, "settings.web.reference.market.installed", count: installed)
            tab(.explore, "settings.web.reference.market.browse", count: nil)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, metrics.size(10)).padding(.bottom, metrics.size(8))
        .overlay(alignment: .bottom) { theme[.border].frame(height: metrics.size(1)) }
    }

    private func tab(_ value: Page, _ title: LocalizedStringKey, count: Int?) -> some View {
        Button { page = value } label: {
            HStack(spacing: metrics.size(5)) {
                Text(title)
                if let count { Text(verbatim: String(count)).foregroundStyle(theme[.fgFaint]) }
            }
            .font(metrics.font(size: 11.5, weight: .medium))
            .foregroundStyle(theme[page == value ? .fg : .fgMuted])
            .padding(.horizontal, metrics.size(10)).frame(height: metrics.size(24))
            .background(theme[.panelHover].opacity(page == value ? 1 : 0),
                        in: RoundedRectangle(cornerRadius: metrics.radius(.sm)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(page == value ? .isSelected : [])
    }

    @ViewBuilder private func installedPage(_ rows: [PluginCatalogWebModel.Row]) -> some View {
        if rows.isEmpty {
            status(query.isEmpty && filter == .all ? "rightSidebar.plugins.empty"
                : "settings.web.reference.market.emptySearch")
        }
        ForEach(rows) { row in
            PluginWebPanelRow(row: row, open: { open(row.id) }, toggle: row.native ? { toggle(row) } : nil)
        }
    }

    @ViewBuilder private func explorePage(_ unavailable: [PluginCatalogWebModel.Row]) -> some View {
        if !loaded || (model.loading && model.catalog.isEmpty) {
            status("settings.web.reference.market.loading")
        } else if model.failed && model.catalog.isEmpty {
            status("settings.web.reference.market.error")
            Button("settings.web.reference.market.retry") { Task { await model.reload(refresh: true) } }
                .buttonStyle(AletheButtonStyle(size: .small))
        } else if unavailable.isEmpty {
            status("settings.web.reference.market.emptySearch")
        } else {
            status("plugins.web.noneForMac")
            Button { showsUnavailable.toggle() } label: {
                Text(verbatim: showsUnavailable ? String(localized: "plugins.web.hideUnavailable")
                    : format("plugins.web.showUnavailable", unavailable.count))
            }
            .buttonStyle(AletheButtonStyle(size: .small))
            .accessibilityIdentifier("plugins.unavailable")
            if showsUnavailable {
                ForEach(unavailable) { row in PluginWebPanelRow(row: row, open: { open(row.id) }, toggle: nil) }
            }
        }
        Button("settings.web.reference.prefs.pluginsMarketplaceOpen") { open(nil) }
            .buttonStyle(AletheButtonStyle(size: .small))
            .padding(.top, metrics.size(8))
    }

    private func status(_ key: LocalizedStringKey) -> some View {
        Text(key).font(metrics.font(size: 11)).foregroundStyle(theme[.fgMuted])
            .multilineTextAlignment(.center).padding(metrics.size(12)).frame(maxWidth: .infinity)
    }

    private func open(_ id: String?) {
        selectedID = id
        marketplace = true
    }

    private func toggle(_ row: PluginCatalogWebModel.Row) {
        Task {
            do { try await environment.plugins?.setEnabled(!row.enabled, for: row.id) } catch { model.error = true }
        }
    }
}

private struct PluginWebPanelRow: View {
    let row: PluginCatalogWebModel.Row
    let open: () -> Void
    let toggle: (() -> Void)?
    @Environment(\.metrics) private var metrics
    @Environment(\.theme) private var theme
    @State private var hovering = false

    var body: some View {
        HStack(spacing: metrics.size(8)) {
            Button(action: open) {
                VStack(alignment: .leading, spacing: metrics.size(2)) {
                    HStack(spacing: metrics.size(6)) {
                        Text(verbatim: row.name).font(metrics.font(size: 12.5, weight: .medium))
                            .foregroundStyle(theme[toggle != nil && !row.enabled ? .fgMuted : .fg]).lineLimit(1)
                        Text(verbatim: row.version).font(metrics.monoFont(size: 10))
                            .foregroundStyle(theme[.fgFaint]).fixedSize()
                        if row.update {
                            Text("plugins.web.updates").font(metrics.font(size: 10))
                                .foregroundStyle(theme[.accent]).lineLimit(1)
                        }
                    }
                    if !row.description.isEmpty {
                        Text(verbatim: row.description).font(metrics.font(size: 11))
                            .foregroundStyle(theme[.fgMuted]).lineLimit(1)
                    }
                    if !row.native {
                        Text("plugins.web.unavailable").font(metrics.font(size: 10)).foregroundStyle(theme[.fgFaint])
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(Text(verbatim: row.description.isEmpty ? row.name : row.description))
            if let toggle {
                PluginWebToggle(name: row.name, isOn: row.enabled, action: toggle)
                    .accessibilityIdentifier("plugins.toggle.\(row.id)")
            }
        }
        .padding(.vertical, metrics.size(7)).padding(.horizontal, metrics.size(8))
        .background(theme[.panelHover].opacity(hovering ? 1 : 0),
                    in: RoundedRectangle(cornerRadius: metrics.radius(.sm)))
        .onHover { hovering = $0 }
    }
}
