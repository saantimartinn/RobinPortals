import Foundation
import Combine
import WebKit
import UIKit

struct RobinProfile {
    let id: String
    let name: String
    let email: String?
    let avatarURL: URL?
}

struct RobinAdminEvent: Identifiable {
    let id: String
    let googleID: String
    let calendar: String
    let title: String
    let startAt: Date
    let endAt: Date
    let allDay: Bool
    let recurring: Bool
}

struct RobinSnapshot {
    let profile: RobinProfile?
    let products: [RobinProduct]
    let notices: [RobinNotice]
    let noticeErrors: Set<RobinProduct>
    let sessionExpired: Bool
    let isApplicationAdmin: Bool
}

enum RobinSessionState {
    case unresolved
    case authenticated
    case signedOut
    case unavailable
}

@MainActor
final class RobinService: ObservableObject {
    @Published private(set) var snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: false, isApplicationAdmin: false)
    @Published private(set) var isLoading = true
    @Published private(set) var sessionState = RobinSessionState.unresolved
    @Published private(set) var adminEvents: [RobinAdminEvent] = []
    @Published private(set) var adminCalendarError = false
    @Published private(set) var adminCalendarLoading = false
    private var adminCalendarMonth = Calendar.current.dateComponents([.year, .month], from: Date())
    @Published var lastProduct: RobinProduct? {
        didSet {
            if let value = lastProduct?.rawValue { UserDefaults.standard.set(value, forKey: "robin.lastProduct") }
            else { UserDefaults.standard.removeObject(forKey: "robin.lastProduct") }
        }
    }

    init() {
        if let value = UserDefaults.standard.string(forKey: "robin.lastProduct") {
            lastProduct = RobinProduct(rawValue: value)
        }
    }

    func refresh() async {
        isLoading = true
        sessionState = .unresolved
        defer { isLoading = false }
        let cookieStore = WKWebsiteDataStore.default().httpCookieStore
        let cookies = await withCheckedContinuation { continuation in
            cookieStore.getAllCookies { continuation.resume(returning: $0) }
        }
        guard let host = RobinAddress.origin.host else {
            snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: true, isApplicationAdmin: false)
            sessionState = .unavailable
            return
        }
        let hostCookies = cookies.filter { cookie in
            let domain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            let host = host.lowercased()
            return host == domain || host.hasSuffix("." + domain)
        }
        guard hostCookies.contains(where: { $0.name == "robin_portal_session" }) else {
            snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: true, isApplicationAdmin: false)
            // WKHTTPCookieStore can be empty briefly while iOS restores its
            // persistent website data at cold launch. Missing-at-first-read is
            // therefore not proof that the user signed out.
            sessionState = .unavailable
            return
        }

        let portalResponse = await getPortalSession(cookies: hostCookies)
        guard case let .success(portalData) = portalResponse else {
            snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: true, isApplicationAdmin: false)
            sessionState = portalResponse == .signedOut ? .signedOut : .unavailable
            return
        }
        guard let portal = try? JSONSerialization.jsonObject(with: portalData) as? [String: Any] else {
            snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: true, isApplicationAdmin: false)
            sessionState = .unavailable
            return
        }
        if portal["is_application_admin"] as? Bool == true {
            snapshot = RobinSnapshot(profile: profile(from: portal), products: [], notices: [], noticeErrors: [], sessionExpired: false, isApplicationAdmin: true)
            sessionState = .authenticated
            await fetchAdminCalendar(cookies: hostCookies)
            return
        }
        adminEvents = []
        adminCalendarError = false
        guard let profile = profile(from: portal) else {
            snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: true, isApplicationAdmin: false)
            sessionState = .unavailable
            return
        }

        // Each product issues its own session cookie. The app previously queried
        // their `/api/me` routes with only the Portal cookie, so linked products
        // looked unavailable until the user had opened them manually.
        _ = await prepareProductSession(.robinjr, cookies: hostCookies)
        _ = await prepareProductSession(.community, cookies: hostCookies)
        let productCookies = await cookiesForRobinHost()
        async let jr = get("/robinjr/api/me", cookies: productCookies)
        async let plan = get("/therobinplan/api/me", cookies: productCookies)
        let (jrData, planData) = await (jr, plan)
        let portalAvailable: Bool
        if portal["auth_source"] as? String == "external_client" {
            portalAvailable = (portal["available_portals"] as? [String] ?? []).contains("portal")
        } else {
            portalAvailable = true
        }
        var products: [RobinProduct] = portalAvailable ? [.portal] : []
        if let jrData, let value = try? JSONSerialization.jsonObject(with: jrData) as? [String: Any],
           value["is_application_admin"] as? Bool != true,
           value["role"] as? String != "application_admin" {
            products.append(.robinjr)
        }
        if let planData, let value = try? JSONSerialization.jsonObject(with: planData) as? [String: Any] {
            let role = value["role"] as? String
            let status = value["subscription_status"] as? String
            let communityAccess = value["community_access"] as? String
            if role == "subscriber", ["active", "trialing"].contains(status ?? "") || communityAccess == "arrival" {
                products.append(.community)
            }
        }

        let noticeResults = await withTaskGroup(of: (RobinProduct, Data?).self) { group in
            for product in products {
                group.addTask { [hostCookies] in
                    (product, await self.get("\(product.path)api/notifications?native=1", cookies: hostCookies))
                }
            }
            var results: [(RobinProduct, Data?)] = []
            for await result in group { results.append(result) }
            return results
        }
        var notices: [RobinNotice] = []
        var errors: Set<RobinProduct> = []
        for (product, data) in noticeResults {
            guard let data else { errors.insert(product); continue }
            notices += RobinNotice.summaries(from: data, product: product)
        }
        notices.sort { $0.createdAt > $1.createdAt }
        snapshot = RobinSnapshot(profile: profile, products: products, notices: notices, noticeErrors: errors, sessionExpired: false, isApplicationAdmin: false)
        sessionState = .authenticated
    }

    func reset() {
        snapshot = RobinSnapshot(profile: nil, products: [], notices: [], noticeErrors: [], sessionExpired: true, isApplicationAdmin: false)
        sessionState = .signedOut
        adminEvents = []
        adminCalendarError = false
    }

    func loadAdminCalendar(for date: Date) async {
        adminCalendarMonth = Calendar.current.dateComponents([.year, .month], from: date)
        let cookies = await withCheckedContinuation { continuation in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { continuation.resume(returning: $0) }
        }
        guard let host = RobinAddress.origin.host else { return }
        await fetchAdminCalendar(cookies: cookies.filter {
            let domain = $0.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return host == domain || host.hasSuffix("." + domain)
        })
    }

    private func fetchAdminCalendar(cookies: [HTTPCookie]) async {
        guard let year = adminCalendarMonth.year, let month = adminCalendarMonth.month else { return }
        adminCalendarLoading = true
        let path = String(format: "/portal/api/admin/calendar?month=%04d-%02d", year, month)
        let data = await get(path, cookies: cookies)
        guard adminCalendarMonth.year == year && adminCalendarMonth.month == month else { return }
        adminCalendarLoading = false
        if let data,
           let calendar = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            adminEvents = parseAdminEvents(calendar)
            adminCalendarError = false
        } else {
            adminCalendarError = true
            adminEvents = []
        }
    }

    func createAdminEvent(title: String, start: Date, end: Date, allDay: Bool) async -> Bool {
        guard snapshot.isApplicationAdmin, let url = URL(string: "/portal/api/admin/calendar", relativeTo: RobinAddress.origin)?.absoluteURL else { return false }
        let cookies = await withCheckedContinuation { continuation in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { continuation.resume(returning: $0) }
        }
        guard let host = RobinAddress.origin.host else { return false }
        let hostCookies = cookies.filter {
            let domain = $0.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return host == domain || host.hasSuffix("." + domain)
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.httpShouldHandleCookies = false
        request.setValue(hostCookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RobinAddress.origin.absoluteString, forHTTPHeaderField: "Origin")
        var body: [String: Any] = ["title": title, "allDay": allDay, "calendar": "personal"]
        if allDay {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd"
            body["start"] = formatter.string(from: start)
            body["end"] = formatter.string(from: Calendar.current.date(byAdding: .day, value: 1, to: end) ?? end)
        } else {
            body["start"] = start.ISO8601Format()
            body["end"] = end.ISO8601Format()
        }
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              let response = response as? HTTPURLResponse, response.statusCode == 201 else { return false }
        await refresh()
        return true
    }

    func changeAdminEvent(_ event: RobinAdminEvent, title: String?, start: Date?, end: Date?, allDay: Bool?, delete: Bool = false) async -> Bool {
        guard snapshot.isApplicationAdmin,
              let url = URL(string: "/portal/api/admin/calendar", relativeTo: RobinAddress.origin)?.absoluteURL,
              let host = RobinAddress.origin.host else { return false }
        let cookies = await withCheckedContinuation { continuation in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { continuation.resume(returning: $0) }
        }
        let header = cookies.filter {
            let domain = $0.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return host == domain || host.hasSuffix("." + domain)
        }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
        var body: [String: Any] = ["id": event.googleID, "calendar": event.calendar]
        if !delete, let title, let start, let end, let allDay {
            body["title"] = title
            body["allDay"] = allDay
            if allDay {
                let formatter = DateFormatter()
                formatter.dateFormat = "yyyy-MM-dd"
                body["start"] = formatter.string(from: start)
                body["end"] = formatter.string(from: Calendar.current.date(byAdding: .day, value: 1, to: end) ?? end)
            } else {
                body["start"] = start.ISO8601Format()
                body["end"] = end.ISO8601Format()
            }
        }
        var request = URLRequest(url: url)
        request.httpMethod = delete ? "DELETE" : "PATCH"
        request.timeoutInterval = 20
        request.httpShouldHandleCookies = false
        request.setValue(header, forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RobinAddress.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              let response = response as? HTTPURLResponse,
              (200..<300).contains(response.statusCode) else { return false }
        await refresh()
        return true
    }

    func uploadAvatar(_ imageData: Data) async -> Bool {
        guard snapshot.profile != nil, let image = UIImage(data: imageData),
              let jpeg = image.jpegData(compressionQuality: 0.75), jpeg.count <= 5 * 1024 * 1024,
              let url = URL(string: "/portal/api/profile/avatar", relativeTo: RobinAddress.origin)?.absoluteURL,
              let host = RobinAddress.origin.host else { return false }
        let cookies = await withCheckedContinuation { continuation in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { continuation.resume(returning: $0) }
        }
        let header = cookies.filter {
            let domain = $0.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return host == domain || host.hasSuffix("." + domain)
        }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
        func post(_ body: [String: Any]) async -> [String: Any]? {
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.timeoutInterval = 20
            request.httpShouldHandleCookies = false
            request.setValue(header, forHTTPHeaderField: "Cookie")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(RobinAddress.origin.absoluteString, forHTTPHeaderField: "Origin")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
            guard let (data, response) = try? await URLSession.shared.data(for: request),
                  let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else { return nil }
            return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        }
        let descriptor: [String: Any] = ["file_filename": "avatar.jpg", "file_mime": "image/jpeg", "file_size": jpeg.count]
        guard let ticket = await post(descriptor.merging(["action": "upload_ticket"]) { _, new in new }),
              let upload = ticket["upload"] as? [String: Any],
              let path = upload["path"] as? String,
              let signed = upload["signed_url"] as? String,
              let signedURL = URL(string: signed) else { return false }
        var uploadRequest = URLRequest(url: signedURL)
        uploadRequest.httpMethod = "PUT"
        uploadRequest.timeoutInterval = 30
        uploadRequest.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
        uploadRequest.setValue("no-store", forHTTPHeaderField: "cache-control")
        uploadRequest.setValue("false", forHTTPHeaderField: "x-upsert")
        guard let (_, uploadResponse) = try? await URLSession.shared.upload(for: uploadRequest, from: jpeg),
              let uploadResponse = uploadResponse as? HTTPURLResponse,
              (200..<300).contains(uploadResponse.statusCode) else { return false }
        guard await post(descriptor.merging(["action": "commit", "file_path": path]) { _, new in new })?["ok"] as? Bool == true else { return false }
        await refresh()
        return true
    }

    private func parseAdminEvents(_ calendar: [String: Any]) -> [RobinAdminEvent] {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let withoutFraction = ISO8601DateFormatter()
        withoutFraction.formatOptions = [.withInternetDateTime]
        let dayOnly = DateFormatter()
        dayOnly.dateFormat = "yyyy-MM-dd"
        dayOnly.locale = Locale(identifier: "en_US_POSIX")
        dayOnly.timeZone = .current
        return (calendar["events"] as? [[String: Any]] ?? []).enumerated().compactMap { index, row in
            guard let rawStart = row["start"] as? String,
                  let rawEnd = row["end"] as? String,
                  let start = withFraction.date(from: rawStart) ?? withoutFraction.date(from: rawStart) ?? dayOnly.date(from: rawStart),
                  let end = withFraction.date(from: rawEnd) ?? withoutFraction.date(from: rawEnd) ?? dayOnly.date(from: rawEnd) else { return nil }
            let googleID = row["id"] as? String ?? "\(index)-\(rawStart)"
            let source = row["calendar"] as? String ?? "personal"
            return RobinAdminEvent(id: "\(source):\(googleID)", googleID: googleID, calendar: source, title: row["title"] as? String ?? "Sin título",
                                   startAt: start, endAt: end, allDay: row["allDay"] as? Bool ?? false,
                                   recurring: row["recurring"] as? Bool ?? false)
        }.sorted { $0.startAt < $1.startAt }
    }

    private func profile(from value: [String: Any]) -> RobinProfile? {
        guard let id = value["id"] as? String else { return nil }
        let name = [value["nombre"] as? String, value["apellidos"] as? String]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        return RobinProfile(id: id, name: name.isEmpty ? (value["username"] as? String ?? "") : name,
                            email: value["email"] as? String,
                            avatarURL: (value["avatar_url"] as? String).flatMap(URL.init(string:)))
    }

    func issueRobinJrTicket() async -> String? {
        let cookies = await cookiesForRobinHost()
        return await issueRobinJrTicket(cookies: cookies)
    }

    func prepareProductSession(_ product: RobinProduct) async -> Bool {
        await prepareProductSession(product, cookies: cookiesForRobinHost())
    }

    private func prepareProductSession(_ product: RobinProduct, cookies: [HTTPCookie]) async -> Bool {
        let ready: Bool
        switch product {
        case .portal:
            return true
        case .robinjr:
            if let ticket = await issueRobinJrTicket(cookies: cookies) {
                ready = await exchangeProductSession(
                    "/robinjr/api/auth/sso",
                    body: ["ticket": ticket],
                    cookies: cookies
                )
            } else {
                ready = false
            }
            if !ready { await deleteProductCookie(named: "robinjr_session") }
        case .community:
            ready = await exchangeProductSession(
                "/therobinplan/api/auth/sso",
                body: [:],
                cookies: cookies
            )
            if !ready { await deleteProductCookie(named: "robin_subscription_session") }
        }
        return ready
    }

    private func issueRobinJrTicket(cookies: [HTTPCookie]) async -> String? {
        guard let url = URL(string: "/portal/api/auth/sso-ticket", relativeTo: RobinAddress.origin)?.absoluteURL else { return nil }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.httpShouldHandleCookies = false
        request.setValue(cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RobinAddress.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.httpBody = Data("{\"target\":\"robinjr\"}".utf8)
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let response = response as? HTTPURLResponse,
              (200..<300).contains(response.statusCode),
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return result["ticket"] as? String
    }

    private func exchangeProductSession(_ path: String, body: [String: String], cookies: [HTTPCookie]) async -> Bool {
        guard let url = URL(string: path, relativeTo: RobinAddress.origin)?.absoluteURL else { return false }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.httpShouldHandleCookies = false
        request.setValue(cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RobinAddress.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              let response = response as? HTTPURLResponse,
              (200..<300).contains(response.statusCode) else { return false }

        let headers = Dictionary(response.allHeaderFields.map {
            (String(describing: $0.key), String(describing: $0.value))
        }, uniquingKeysWith: { first, _ in first })
        guard let host = RobinAddress.origin.host else { return true }
        let newCookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: url).filter { cookie in
            let domain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return host == domain || host.hasSuffix("." + domain)
        }
        let cookieStore = WKWebsiteDataStore.default().httpCookieStore
        for cookie in newCookies {
            await withCheckedContinuation { continuation in
                cookieStore.setCookie(cookie) { continuation.resume() }
            }
        }
        return true
    }

    private func cookiesForRobinHost() async -> [HTTPCookie] {
        let cookies = await withCheckedContinuation { continuation in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { continuation.resume(returning: $0) }
        }
        guard let host = RobinAddress.origin.host?.lowercased() else { return [] }
        return cookies.filter { cookie in
            let domain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return host == domain || host.hasSuffix("." + domain)
        }
    }

    private func deleteProductCookie(named name: String) async {
        let cookies = await cookiesForRobinHost().filter { $0.name == name }
        let cookieStore = WKWebsiteDataStore.default().httpCookieStore
        for cookie in cookies {
            await withCheckedContinuation { continuation in
                cookieStore.delete(cookie) { continuation.resume() }
            }
        }
    }

    private func get(_ path: String, cookies: [HTTPCookie]) async -> Data? {
        guard let url = URL(string: path, relativeTo: RobinAddress.origin)?.absoluteURL else { return nil }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = 15
        request.httpShouldHandleCookies = false
        request.setValue(cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else { return nil }
            return data
        } catch { return nil }
    }

    private enum PortalSessionResponse: Equatable {
        case success(Data)
        case signedOut
        case unavailable
    }

    private func getPortalSession(cookies: [HTTPCookie]) async -> PortalSessionResponse {
        guard let url = URL(string: "/portal/api/me", relativeTo: RobinAddress.origin)?.absoluteURL else { return .unavailable }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = 15
        request.httpShouldHandleCookies = false
        request.setValue(cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let response = response as? HTTPURLResponse else { return .unavailable }
            if response.statusCode == 401 || response.statusCode == 403 { return .signedOut }
            return (200..<300).contains(response.statusCode) ? .success(data) : .unavailable
        } catch {
            return .unavailable
        }
    }
}
