import SwiftUI
import UIKit

enum RobinStyle {
    static let navy = Color(red: 45.0 / 255, green: 58.0 / 255, blue: 100.0 / 255)
    static let gold = Color(red: 236.0 / 255, green: 180.0 / 255, blue: 80.0 / 255)
    static let canvas = Color(red: 254.0 / 255, green: 251.0 / 255, blue: 229.0 / 255)
    static let paper = Color(red: 255.0 / 255, green: 253.0 / 255, blue: 245.0 / 255)
    static let soft = Color(red: 246.0 / 255, green: 243.0 / 255, blue: 224.0 / 255)
    static let border = Color(red: 237.0 / 255, green: 236.0 / 255, blue: 219.0 / 255)
    static let muted = Color(red: 104.0 / 255, green: 112.0 / 255, blue: 136.0 / 255)
    static let danger = Color(red: 180.0 / 255, green: 66.0 / 255, blue: 79.0 / 255)
    static let tabCream = Color(red: 251.0 / 255, green: 247.0 / 255, blue: 236.0 / 255)
    static let tabNavy = Color(red: 33.0 / 255, green: 55.0 / 255, blue: 101.0 / 255)
    static let paperUIColor = UIColor(red: 255.0 / 255, green: 253.0 / 255, blue: 245.0 / 255, alpha: 1)
    static let display = "RobinDisplay-Medium"
    static let displayBold = "RobinDisplay-Bold"
    static let subtitle = "RobinSubtitle-Regular"
    static let text = "RobinText-Regular"
    static let textSemibold = "RobinText-Semibold"

    static func initials(for name: String?) -> String {
        let parts = (name ?? "R").split(whereSeparator: \.isWhitespace)
        let value = parts.prefix(2).compactMap(\.first).map(String.init).joined()
        return value.isEmpty ? "R" : value.uppercased()
    }
}

struct RobinBrandHeader: View {
    var personName: String? = nil
    var personAction: (() -> Void)? = nil
    var trailingSymbol: String? = nil
    var trailingAction: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 12) {
            Image("RobinWordmark")
                .resizable()
                .scaledToFit()
                .frame(width: 88, height: 40)
                .accessibilityLabel("Robin")
            Spacer()
            if let trailingSymbol, let trailingAction {
                Button(action: trailingAction) {
                    Image(systemName: trailingSymbol)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(RobinStyle.navy)
                        .frame(width: 44, height: 44)
                        .background(RobinStyle.paper, in: Circle())
                        .overlay(Circle().stroke(RobinStyle.border, lineWidth: 1))
                }
                .accessibilityLabel(trailingSymbol == "bell" ? "Abrir avisos" : "Abrir cuenta")
            }
            if let personName {
                if let personAction {
                    Button(action: personAction) {
                        accountAvatar(for: personName)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Abrir cuenta de \(personName)")
                } else {
                    accountAvatar(for: personName)
                        .accessibilityLabel("Cuenta de \(personName)")
                }
            }
        }
        .frame(height: 44)
    }

    private func accountAvatar(for name: String) -> some View {
        Text(RobinStyle.initials(for: name))
            .font(.custom(RobinStyle.displayBold, size: 14))
            .foregroundStyle(RobinStyle.navy)
            .frame(width: 44, height: 44)
            .background(RobinStyle.soft, in: Circle())
    }
}

struct RobinPageHeading: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(.custom(RobinStyle.display, size: 34))
                .foregroundStyle(RobinStyle.navy)
                .fixedSize(horizontal: false, vertical: true)
            Text(subtitle)
                .font(.custom(RobinStyle.text, size: 15))
                .lineSpacing(3)
                .foregroundStyle(RobinStyle.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct RobinSectionHeading: View {
    let title: String
    var trailing: String? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.custom(RobinStyle.subtitle, size: 19)).foregroundStyle(RobinStyle.navy)
            Spacer()
            if let trailing { Text(trailing).font(.custom(RobinStyle.text, size: 13)).foregroundStyle(RobinStyle.muted) }
        }
    }
}

struct RobinProductLogo: View {
    let product: RobinProduct
    var size: CGFloat = 52
    var showsBackground = true

    var body: some View {
        Image(product.assetName)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
            .padding(showsBackground ? size * 0.1 : 0)
            .background(showsBackground ? RobinStyle.soft : .clear,
                        in: RoundedRectangle(cornerRadius: size * 0.32, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct RobinTabBar: View {
    @Binding var selection: RobinTab
    let pendingCount: Int

    var body: some View {
        HStack(spacing: 4) {
            ForEach(RobinTab.allCases) { tab in
                Button { selection = tab } label: {
                    VStack(spacing: 5) {
                        ZStack(alignment: .topTrailing) {
                            Image(systemName: selection == tab ? selectedSymbol(tab) : tab.symbol)
                                .font(.system(size: 18, weight: selection == tab ? .semibold : .regular))
                                .frame(width: 34, height: 22)
                            if tab == .inbox && pendingCount > 0 {
                                Text("\(min(pendingCount, 99))")
                                    .font(.custom(RobinStyle.textSemibold, size: 9))
                                    .foregroundStyle(RobinStyle.navy)
                                    .frame(minWidth: 16, minHeight: 16)
                                    .background(RobinStyle.gold, in: Circle())
                                    .offset(x: 3, y: -5)
                            }
                        }
                        Text(tab.rawValue).font(.custom(selection == tab ? RobinStyle.textSemibold : RobinStyle.text, size: 12))
                    }
                    .foregroundStyle(selection == tab ? RobinStyle.tabNavy : RobinStyle.muted)
                    .frame(maxWidth: .infinity).frame(height: 54)
                    .background(selection == tab ? RobinStyle.soft : .clear,
                                in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.rawValue)
                .accessibilityValue(tab == .inbox && pendingCount > 0 ? "\(pendingCount) avisos pendientes" : "")
                .accessibilityAddTraits(selection == tab ? .isSelected : [])
            }
        }
        .padding(6)
        .background(RobinStyle.tabCream, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 23).stroke(RobinStyle.border, lineWidth: 1) }
        .shadow(color: RobinStyle.navy.opacity(0.15), radius: 14, y: 5)
    }

    private func selectedSymbol(_ tab: RobinTab) -> String {
        switch tab {
        case .home: "house.fill"
        case .inbox: "bell.fill"
        case .account: "person.crop.circle.fill"
        }
    }
}

struct RobinAdminTabBar: View {
    @Binding var selection: RobinAdminTab

    var body: some View {
        HStack(spacing: 4) {
            ForEach(RobinAdminTab.allCases) { tab in
                Button { selection = tab } label: {
                    VStack(spacing: 5) {
                        Image(systemName: selection == tab ? selectedSymbol(tab) : tab.symbol)
                            .font(.system(size: 18, weight: selection == tab ? .semibold : .regular))
                            .frame(height: 22)
                        Text(tab.rawValue)
                            .font(.custom(selection == tab ? RobinStyle.textSemibold : RobinStyle.text, size: 12))
                    }
                    .foregroundStyle(selection == tab ? RobinStyle.tabNavy : RobinStyle.muted)
                    .frame(maxWidth: .infinity).frame(height: 54)
                    .background(selection == tab ? RobinStyle.soft : .clear,
                                in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.rawValue)
            }
        }
        .padding(6)
        .background(RobinStyle.tabCream, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 23).stroke(RobinStyle.border, lineWidth: 1) }
        .shadow(color: RobinStyle.navy.opacity(0.15), radius: 14, y: 5)
    }

    private func selectedSymbol(_ tab: RobinAdminTab) -> String {
        switch tab {
        case .home: "house.fill"
        case .calendar: "calendar"
        case .account: "person.crop.circle.fill"
        }
    }
}

struct RobinProductTabBar: View {
    let sections: [RobinNativeSection]
    let activeKey: String
    let onSelect: (String) -> Void

    private var primary: [RobinNativeSection] { Array(sections.prefix(3)) }
    private var remaining: [RobinNativeSection] { Array(sections.dropFirst(3)) }

    var body: some View {
        HStack(spacing: 4) {
            ForEach(primary) { section in
                Button { onSelect(section.key) } label: {
                    tabLabel(section.label, symbol: section.symbol, isActive: activeKey == section.key)
                }
                .frame(maxWidth: .infinity)
                .buttonStyle(.plain)
                .accessibilityAddTraits(activeKey == section.key ? .isSelected : [])
            }
            if !remaining.isEmpty {
                Menu {
                    ForEach(remaining) { section in
                        Button(section.label, systemImage: section.symbol) { onSelect(section.key) }
                    }
                } label: {
                    tabLabel("Más", symbol: "ellipsis.circle", isActive: remaining.contains(where: { $0.key == activeKey }))
                }
                .frame(maxWidth: .infinity)
                .accessibilityLabel("Más secciones")
                .accessibilityValue(remaining.first(where: { $0.key == activeKey })?.label ?? "")
            }
        }
        .padding(6)
        .background(RobinStyle.tabCream, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 23).stroke(RobinStyle.border, lineWidth: 1) }
        .shadow(color: RobinStyle.navy.opacity(0.15), radius: 14, y: 5)
    }

    private func tabLabel(_ title: String, symbol: String, isActive: Bool) -> some View {
        VStack(spacing: 5) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: isActive ? .semibold : .regular))
                .frame(height: 22)
            Text(title)
                .font(.custom(isActive ? RobinStyle.textSemibold : RobinStyle.text, size: 11))
                .lineLimit(1).minimumScaleFactor(0.75)
        }
        .foregroundStyle(isActive ? RobinStyle.tabNavy : RobinStyle.muted)
        .frame(maxWidth: .infinity).frame(height: 54)
        .background(isActive ? RobinStyle.soft : .clear,
                    in: RoundedRectangle(cornerRadius: 17, style: .continuous))
        .contentShape(Rectangle())
    }
}
