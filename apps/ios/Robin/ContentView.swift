import SwiftUI
import UIKit
import WebKit
import UserNotifications
import LocalAuthentication
import Security

enum RobinAddress {
    static var origin: URL {
        #if DEBUG
        if let localURL = Bundle.main.object(forInfoDictionaryKey: "RobinLocalPortalURL") as? String,
           localURL.hasPrefix("http"), let url = URL(string: localURL) {
            return url
        }
        #endif
        #if DEBUG && targetEnvironment(simulator)
        return URL(string: "http://localhost:8888")!
        #else
        return URL(string: "https://project-robin.com")!
        #endif
    }

    static let start: URL = {
        #if DEBUG
        if origin.path.hasPrefix("/portal") { return origin }
        #endif
        return origin.appending(path: "/portal/")
    }()

    static func isInternalSite(_ url: URL) -> Bool {
        if url.scheme == "https" && (url.host == "project-robin.com" || url.host == "www.project-robin.com") {
            return true
        }
        #if DEBUG
        if let localValue = Bundle.main.object(forInfoDictionaryKey: "RobinLocalPortalURL") as? String,
           let localURL = URL(string: localValue), localURL.scheme == url.scheme,
           localURL.host == url.host, localURL.port == url.port {
            return true
        }
        #if targetEnvironment(simulator)
        return url.scheme == "http" && url.host == "localhost" && url.port == 8888
        #endif
        return false
        #else
        return false
        #endif
    }

    static func isTrustedPortal(_ url: URL) -> Bool {
        return isInternalSite(url) && (url.path == "/login" || url.path == "/portal" || url.path.hasPrefix("/portal/"))
    }
}

struct ContentView: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var service = RobinService()
    @State private var activeTab: RobinTab = .home
    @State private var activeAdminTab: RobinAdminTab = .home
    @State private var selectedProductURL: URL?
    @State private var activeProduct: RobinProduct?
    @State private var didResolveInitialSession = false
    @State private var didStartInitialSessionCheck = false
    @State private var sessionRetryCount = 0
    @State private var activeAdminDestination: RobinAdminDestination?
    @State private var nativeSections: [RobinNativeSection] = []
    @State private var activeNativeSection = ""
    @State private var pendingNotificationURL: URL?
    @State private var error: String?
    @State private var reloadNumber = 0
    @State private var isAdminWebView = false
    @State private var pendingCredential: RobinCredential?
    @State private var showsSavePrompt = false
    @State private var authenticationError: String?
    @State private var destinationError: String?
    @State private var authenticating = false
    @State private var webViewBox = WeakWebViewBox()

    var body: some View {
        Group {
            if !didResolveInitialSession {
                ZStack {
                    RobinWebView(
                        startURL: RobinAddress.start,
                        onLoaded: handleWebViewLoaded,
                        onError: {
                            error = $0.localizedDescription
                            didResolveInitialSession = true
                        },
                        onCreated: { webViewBox.value = $0 },
                        onAuthMessage: handleAuthMessage
                    )
                    .opacity(0.01)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)

                    Color.white.ignoresSafeArea()
                    Image("RobinWordmark")
                        .resizable().scaledToFit().frame(width: 100, height: 46)
                        .accessibilityLabel("Robin")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.white)
            } else if let url = selectedProductURL {
                VStack(spacing: 0) {
                    ZStack {
                        HStack {
                            Button { closeProduct() } label: {
                                Label("Inicio", systemImage: "chevron.left")
                                    .font(.custom(RobinStyle.textSemibold, size: 14))
                                    .frame(minHeight: 44)
                            }
                            .tint(RobinStyle.navy)
                            Spacer()
                            Button { reloadNumber += 1 } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.system(size: 16, weight: .medium))
                                    .frame(width: 44, height: 44)
                            }
                            .tint(RobinStyle.navy)
                            .accessibilityLabel("Recargar")
                        }

                        VStack(spacing: 0) {
                            Image("RobinWordmark")
                                .resizable().scaledToFit().frame(width: 70, height: 30)
                                .accessibilityLabel("Robin")
                            if let title = activeAdminDestination?.title ?? activeProduct?.title {
                                Text(title)
                                    .font(.custom(RobinStyle.subtitle, size: 15))
                                    .foregroundStyle(RobinStyle.navy)
                                    .lineLimit(1).minimumScaleFactor(0.8)
                                    .accessibilityAddTraits(.isHeader)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .allowsHitTesting(false)
                    }
                    .padding(.horizontal, 16).padding(.vertical, 5)
                    Rectangle().fill(RobinStyle.border).frame(height: 1)
                    RobinWebView(
                        startURL: url,
                        onLoaded: handleWebViewLoaded,
                        onError: { error = $0.localizedDescription },
                        onCreated: { webViewBox.value = $0 },
                        onAuthMessage: handleAuthMessage
                    )
                    .id(reloadNumber)
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if !nativeSections.isEmpty {
                        RobinProductTabBar(sections: nativeSections, activeKey: activeNativeSection,
                                           onSelect: selectNativeSection)
                            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 10)
                    }
                }
            } else if service.snapshot.isApplicationAdmin {
                Group {
                    switch activeAdminTab {
                    case .home:
                        RobinAdminHomeView(
                            profile: service.snapshot.profile,
                            events: service.adminEvents,
                            isLoading: service.isLoading,
                            onOpen: { destination in Task { await openAdminDestination(destination) } },
                            onOpenCalendar: { activeAdminTab = .calendar },
                            onRefresh: { Task { await refreshSession() } }
                        )
                    case .calendar:
                        RobinAdminCalendarView(accountID: service.snapshot.profile?.id ?? "admin", events: service.adminEvents,
                                               isLoading: service.isLoading || service.adminCalendarLoading,
                                               hasError: service.adminCalendarError,
                                               onCreate: { title, start, end, allDay in
                                                   await service.createAdminEvent(title: title, start: start, end: end, allDay: allDay)
                                               },
                                               onUpdate: { event, title, start, end, allDay in
                                                   await service.changeAdminEvent(event, title: title, start: start, end: end, allDay: allDay)
                                               },
                                               onDelete: { event in
                                                   await service.changeAdminEvent(event, title: nil, start: nil, end: nil, allDay: nil, delete: true)
                                               },
                                               onSelectMonth: { date in Task { await service.loadAdminCalendar(for: date) } },
                                               onRefresh: { Task { await refreshSession() } })
                    case .account:
                        RobinAccountView(profile: service.snapshot.profile, activeProduct: nil, isAdmin: true,
                                         onUploadAvatar: { await service.uploadAvatar($0) },
                                         onReportProblem: openReportProblem,
                                         onRefresh: { Task { await refreshSession() } },
                                         onLogout: logout)
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    RobinAdminTabBar(selection: $activeAdminTab)
                        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 10)
                }
                .background(RobinStyle.canvas)
            } else if let profile = service.snapshot.profile {
                Group {
                    switch activeTab {
                    case .home:
                    RobinHomeView(snapshot: service.snapshot, isLoading: service.isLoading, lastProduct: service.lastProduct,
                                  onRefresh: { Task { await refreshSession() } },
                                  onOpenProduct: { product in Task { await openProduct(product) } },
                                  onOpenInbox: { activeTab = .inbox },
                                  onReportProblem: openReportProblem)
                    case .inbox:
                        RobinInboxView(snapshot: service.snapshot, isLoading: service.isLoading,
                                   onRefresh: { await refreshSession() },
                                   onOpenNotice: { notice in Task { await openNotice(notice) } })
                    case .account:
                        RobinAccountView(profile: profile, activeProduct: activeProduct, isAdmin: false,
                                     onUploadAvatar: { await service.uploadAvatar($0) },
                                     onReportProblem: openReportProblem,
                                     onRefresh: { Task { await refreshSession() } },
                                     onLogout: logout)
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    RobinTabBar(selection: $activeTab, pendingCount: service.snapshot.notices.filter(\.isPending).count)
                        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 10)
                }
                .background(RobinStyle.canvas)
            } else {
                VStack(spacing: 0) {
                    if isAdminWebView || service.snapshot.isApplicationAdmin { adminWebToolbar }
                    ZStack {
                        RobinWebView(
                            startURL: RobinAddress.start,
                            onLoaded: handleWebViewLoaded,
                            onError: { error = $0.localizedDescription },
                            onCreated: { webViewBox.value = $0 },
                            onAuthMessage: handleAuthMessage
                        )
                        .id(reloadNumber)
                        if let error {
                            VStack(spacing: 16) {
                                Image("RobinMascot").resizable().scaledToFit().frame(width: 140, height: 120)
                                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                    .accessibilityHidden(true)
                                Text("No se ha podido abrir Robin")
                                    .font(.custom(RobinStyle.display, size: 28)).foregroundStyle(RobinStyle.navy)
                                    .multilineTextAlignment(.center)
                                Text(error).font(.custom(RobinStyle.text, size: 15))
                                    .foregroundStyle(RobinStyle.muted).multilineTextAlignment(.center)
                                Button("Reintentar") { self.error = nil; reloadNumber += 1 }
                                    .font(.custom(RobinStyle.textSemibold, size: 15))
                                    .foregroundStyle(RobinStyle.canvas)
                                    .padding(.horizontal, 22).padding(.vertical, 12)
                                    .background(RobinStyle.navy, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                            .padding(28).frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(RobinStyle.canvas)
                        }
                    }
                }
            }
        }
        .background(RobinStyle.paper.ignoresSafeArea())
        .overlay {
            if scenePhase != .active {
                RobinStyle.paper.ignoresSafeArea()
                    .overlay {
                        Image("RobinWordmark").resizable().scaledToFit().frame(width: 100, height: 48)
                            .accessibilityLabel("Robin")
                    }
            }
        }
        .onAppear {
            PushRegistration.active?.onOpenNotification = { url in
                DispatchQueue.main.async {
                    guard validateNoticeURL(url) != nil else { return }
                    if service.snapshot.profile == nil { pendingNotificationURL = url }
                    else { Task { await openURL(url) } }
                }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active && didResolveInitialSession {
                Task { await refreshSession() }
            }
        }
        .alert("Guardar contraseña en este iPhone", isPresented: $showsSavePrompt) {
            Button("Ahora no", role: .cancel) { pendingCredential = nil }
            Button("Guardar") { savePendingCredential() }
        } message: {
            Text("Robin protegerá la contraseña en el llavero del iPhone. Podrás entrar con Face ID o Touch ID la próxima vez que cierres sesión.")
        }
        .alert("No se pudo usar la biometría", isPresented: Binding(
            get: { authenticationError != nil },
            set: { if !$0 { authenticationError = nil } }
        )) {
            Button("Aceptar", role: .cancel) { authenticationError = nil }
        } message: {
            Text(authenticationError ?? "Vuelve a entrar con tu contraseña.")
        }
        .alert("No se pudo abrir el producto", isPresented: Binding(
            get: { destinationError != nil },
            set: { if !$0 { destinationError = nil } }
        )) {
            Button("Aceptar", role: .cancel) { destinationError = nil }
        } message: {
            Text(destinationError ?? "Vuelve a intentarlo.")
        }
    }

    @MainActor private func refreshSession(resolvingInitialSession: Bool = false) async {
        await service.refresh()
        switch service.sessionState {
        case .authenticated, .signedOut:
            didResolveInitialSession = true
            sessionRetryCount = 0
        case .unavailable, .unresolved:
            guard resolvingInitialSession, !didResolveInitialSession else { return }
            guard sessionRetryCount < 4 else {
                didResolveInitialSession = true
                break
            }
            sessionRetryCount += 1
            try? await Task.sleep(for: .milliseconds(350))
            guard !didResolveInitialSession else { return }
            await refreshSession(resolvingInitialSession: true)
            return
        }
        PushRegistration.active?.sessionValidated(isSignedIn: service.snapshot.profile != nil && !service.snapshot.isApplicationAdmin)
        if !service.snapshot.isApplicationAdmin, service.snapshot.profile != nil, activeProduct == nil { activeProduct = service.lastProduct }
        if !service.snapshot.isApplicationAdmin, service.snapshot.profile != nil, let pendingNotificationURL {
            self.pendingNotificationURL = nil
            await openURL(pendingNotificationURL)
        } else if service.snapshot.profile == nil && !service.snapshot.isApplicationAdmin {
            selectedProductURL = nil
            activeProduct = nil
        }
    }

    @MainActor private func authenticateWithBiometrics() {
        guard !authenticating else { return }
        authenticating = true
        Task {
            defer { authenticating = false }
            do {
                let context = LAContext()
                var policyError: NSError?
                guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &policyError) else {
                    throw RobinCredentialStore.Failure.biometryUnavailable
                }
                try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,
                                                 localizedReason: "Entrar en Robin con la contraseña guardada")
                let credential = try RobinCredentialStore.load(using: context)
                guard let webView = webViewBox.value else { throw RobinCredentialStore.Failure.serviceUnavailable }
                let result = try await webView.callAsyncJavaScript("""
                    const response = await fetch('/portal/api/auth/login', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ username, password })
                    });
                    return response.status;
                    """, arguments: ["username": credential.username, "password": credential.password],
                    in: nil, contentWorld: .page)
                let status = result as? Int ?? 0
                guard (200..<300).contains(status) else {
                    if status == 401 {
                        RobinCredentialStore.delete()
                        UserDefaults.standard.removeObject(forKey: RobinCredentialStore.savedUsernameKey)
                        throw RobinCredentialStore.Failure.loginRejected
                    }
                    throw RobinCredentialStore.Failure.serviceUnavailable
                }
                PushRegistration.active?.attach(webView)
                await refreshSession()
            } catch {
                if case RobinCredentialStore.Failure.keychain(errSecItemNotFound) = error {
                    UserDefaults.standard.removeObject(forKey: RobinCredentialStore.savedUsernameKey)
                }
                authenticationError = error.localizedDescription
            }
        }
    }

    @MainActor private func closeProduct() {
        selectedProductURL = nil
        nativeSections = []
        activeNativeSection = ""
        if service.snapshot.isApplicationAdmin {
            activeAdminDestination = nil
            activeAdminTab = .home
        } else {
            activeProduct = service.lastProduct
            activeTab = .home
        }
        Task { await refreshSession() }
    }

    @MainActor private func openAdminDestination(_ destination: RobinAdminDestination) async {
        guard service.snapshot.isApplicationAdmin else { return }
        var url = RobinAddress.origin.appending(path: String(destination.path.dropFirst()))
        if let product = destination.robinProduct, product != .portal,
           !(await service.prepareProductSession(product)) {
            destinationError = "No se ha podido validar el acceso a \(product.title)."
            return
        }
        if destination == .robinjr {
            guard let ticket = await service.issueRobinJrTicket(),
                  var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
                destinationError = "No se ha podido validar el acceso a Robin Jr."
                return
            }
            components.queryItems = [URLQueryItem(name: "sso_ticket", value: ticket)]
            guard let ticketURL = components.url else { return }
            url = ticketURL
        }
        activeAdminDestination = destination
        activeProduct = nil
        nativeSections = []
        activeNativeSection = ""
        selectedProductURL = url
    }

    private func selectNativeSection(_ key: String) {
        guard nativeSections.contains(where: { $0.key == key }), let webView = webViewBox.value else { return }
        activeNativeSection = key
        Task { @MainActor in
            do {
                _ = try await webView.callAsyncJavaScript(
                    "window.dispatchEvent(new CustomEvent('robin-native-select-section', { detail: { key } })); return true;",
                    arguments: ["key": key], in: nil, contentWorld: .page)
            } catch {
                destinationError = "No se ha podido abrir esta sección. Vuelve a intentarlo."
            }
        }
    }

    private func handleWebViewLoaded() {
        error = nil
        if let view = webViewBox.value {
            PushRegistration.active?.attach(view)
            if let path = view.url?.path, path == "/admin" || path.hasPrefix("/admin/") {
                isAdminWebView = true
            }
        }
        // Wait until the portal has loaded before reading WebKit's cookie
        // store. This avoids treating cookies that have not been restored yet
        // as a signed-out session, while letting a real login screen appear.
        if !didResolveInitialSession && selectedProductURL == nil {
            guard !didStartInitialSessionCheck else { return }
            didStartInitialSessionCheck = true
            Task { await refreshSession(resolvingInitialSession: true) }
            return
        }
        if didResolveInitialSession && (selectedProductURL == nil || !service.snapshot.isApplicationAdmin) {
            Task { await refreshSession() }
        }
    }

    private var adminWebToolbar: some View {
        ZStack {
            HStack {
                Button {
                    if let webView = webViewBox.value, webView.canGoBack { webView.goBack() }
                    else { loadAdminPage("/") }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .tint(RobinStyle.navy)
                .accessibilityLabel("Volver")

                Spacer()

                Button { webViewBox.value?.reload() } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 16, weight: .medium))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .tint(RobinStyle.navy)
                .accessibilityLabel("Recargar")
            }

            Menu {
                Button("Inicio de admin", systemImage: "house") { loadAdminPage("/") }
                Button("CRM", systemImage: "person.2") { loadAdminPage("/crm") }
                Divider()
                Button("Portal del Alumno", systemImage: "graduationcap") { loadSitePage("/portal/") }
                Button("Robin Jr", systemImage: "sparkles") { openRobinJr() }
                Button("The Robin Plan", systemImage: "person.3") { loadSitePage("/therobinplan/") }
                Divider()
                Button("Cerrar sesión", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { logout() }
            } label: {
                HStack(spacing: 7) {
                    Image("RobinWordmark").resizable().scaledToFit().frame(width: 66, height: 28)
                    Text("Admin").font(.custom(RobinStyle.textSemibold, size: 14))
                    Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold))
                }
                .foregroundStyle(RobinStyle.navy)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Cambiar de portal o cerrar sesión")
        }
        .padding(.horizontal, 10)
        .background(RobinStyle.paper)
        .overlay(alignment: .bottom) { Rectangle().fill(RobinStyle.border).frame(height: 1) }
    }

    private func loadAdminPage(_ path: String) {
        loadSitePage("/admin" + path)
    }

    private func loadSitePage(_ path: String) {
        guard let webView = webViewBox.value else { return }
        let url = RobinAddress.origin.appending(path: String(path.dropFirst()))
        webView.load(URLRequest(url: url))
    }

    private func openRobinJr() {
        guard let webView = webViewBox.value else { return }
        Task { @MainActor in
            do {
                _ = try await webView.callAsyncJavaScript("""
                    const response = await fetch('/portal/api/auth/sso-ticket', {
                        method: 'POST', credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ target: 'robinjr' }), cache: 'no-store'
                    });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok || !result.ticket) throw new Error('No se ha podido validar el acceso a Robin Jr.');
                    window.location.assign('/robinjr/?sso_ticket=' + encodeURIComponent(result.ticket));
                    return true;
                    """, arguments: [:], in: nil, contentWorld: .page)
            } catch {
                self.error = "No se ha podido abrir Robin Jr. Vuelve a intentarlo."
            }
        }
    }

    @MainActor private func openProduct(_ product: RobinProduct) async {
        await refreshSession()
        guard service.snapshot.products.contains(product) else { return }
        service.lastProduct = product
        activeProduct = product
        nativeSections = []
        activeNativeSection = ""
        selectedProductURL = RobinAddress.origin.appending(path: String(product.path.dropFirst()))
    }

    @MainActor private func openNotice(_ notice: RobinNotice) async {
        await refreshSession()
        guard service.snapshot.products.contains(notice.product),
              let url = notice.product.noticeURL(id: notice.id, origin: RobinAddress.origin) else { return }
        service.lastProduct = notice.product
        activeProduct = notice.product
        nativeSections = []
        activeNativeSection = ""
        selectedProductURL = url
    }

    @MainActor private func openURL(_ url: URL) async {
        await refreshSession()
        guard let product = validateNoticeURL(url), service.snapshot.products.contains(product) else { return }
        activeProduct = product
        service.lastProduct = product
        nativeSections = []
        activeNativeSection = ""
        selectedProductURL = url
    }

    private func validateNoticeURL(_ url: URL) -> RobinProduct? {
        guard RobinAddress.isInternalSite(url),
              URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "notification" }).flatMap({ $0.value }).flatMap(UUID.init(uuidString:)) != nil else { return nil }
        return RobinProduct.allCases.first { url.path.hasPrefix($0.path) }
    }

    private func openReportProblem() {
        guard service.snapshot.isApplicationAdmin || service.snapshot.products.contains(.portal) else {
            if let url = URL(string: "mailto:hello@project-robin.com") { UIApplication.shared.open(url) }
            return
        }
        var components = URLComponents(url: RobinAddress.origin.appending(path: "/portal/"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "nativeAction", value: "report-problem")]
        if service.snapshot.isApplicationAdmin { activeAdminDestination = .portal }
        else { activeProduct = .portal }
        nativeSections = []
        activeNativeSection = ""
        selectedProductURL = components.url
    }

    private func logout() {
        let clearSession = {
            WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {
                Task { @MainActor in
                    service.reset()
                    selectedProductURL = nil
                    activeProduct = nil
                    activeAdminDestination = nil
                    activeAdminTab = .home
                    nativeSections = []
                    activeNativeSection = ""
                    error = nil
                    isAdminWebView = false
                    reloadNumber += 1
                }
            }
        }
        if let push = PushRegistration.active { push.logout(completion: clearSession) }
        else { clearSession() }
    }

    private func handleAuthMessage(_ message: WKScriptMessage, _ webView: WKWebView) {
        guard message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url,
              RobinAddress.isInternalSite(url),
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        if action == "adminShellDetected" {
            isAdminWebView = true
            return
        }
        if action == "nativeSections" {
            guard let rows = body["items"] as? [[String: Any]], rows.count <= 30 else { return }
            let sections = rows.compactMap { row -> RobinNativeSection? in
                guard let key = row["key"] as? String,
                      key.count <= 64, !key.isEmpty,
                      key.allSatisfy({ $0.isASCII && ($0.isLowercase || $0.isNumber || $0 == "-" || $0 == "_") }),
                      let label = row["label"] as? String,
                      !label.isEmpty, label.count <= 80 else { return nil }
                return RobinNativeSection(key: key, label: label)
            }
            nativeSections = sections
            activeNativeSection = body["active"] as? String ?? ""
            return
        }
        guard RobinAddress.isTrustedPortal(url) else { return }

        switch action {
        case "loginRequired":
            didResolveInitialSession = true
            sessionRetryCount = 0
        case "status":
            sendCredentialStatus(to: webView)
        case "loginSucceeded":
            guard let username = body["username"] as? String,
                  let password = body["password"] as? String,
                  !username.isEmpty, username.count <= 320,
                  !password.isEmpty, password.count <= 1024 else { return }
            let savedUsername = UserDefaults.standard.string(forKey: RobinCredentialStore.savedUsernameKey)
            if savedUsername == username {
                do {
                    try RobinCredentialStore.save(RobinCredential(username: username, password: password))
                } catch {
                    UserDefaults.standard.removeObject(forKey: RobinCredentialStore.savedUsernameKey)
                    authenticationError = error.localizedDescription
                }
            } else {
                let context = LAContext()
                guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return }
                pendingCredential = RobinCredential(username: username, password: password)
                showsSavePrompt = true
            }
            Task { await refreshSession() }
        case "authenticate":
            authenticateWithBiometrics()
        case "passwordChanged":
            guard let password = body["password"] as? String,
                  !password.isEmpty, password.count <= 1024,
                  let username = UserDefaults.standard.string(forKey: RobinCredentialStore.savedUsernameKey) else { return }
            do {
                try RobinCredentialStore.save(RobinCredential(username: username, password: password))
            } catch {
                UserDefaults.standard.removeObject(forKey: RobinCredentialStore.savedUsernameKey)
                authenticationError = error.localizedDescription
            }
        default:
            break
        }
    }

    private func sendCredentialStatus(to webView: WKWebView) {
        let saved = UserDefaults.standard.string(forKey: RobinCredentialStore.savedUsernameKey) != nil
        let context = LAContext()
        let available = saved && context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        let method = context.biometryType == .touchID ? "Touch ID" : "Face ID"
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('robin-native-auth-status', { detail: { available: \(available), method: '\(method)' } }))")
    }

    private func savePendingCredential() {
        guard let credential = pendingCredential else { return }
        pendingCredential = nil
        do {
            try RobinCredentialStore.save(credential)
            UserDefaults.standard.set(credential.username, forKey: RobinCredentialStore.savedUsernameKey)
            if let webView = webViewBox.value { sendCredentialStatus(to: webView) }
        } catch {
            UserDefaults.standard.removeObject(forKey: RobinCredentialStore.savedUsernameKey)
            authenticationError = error.localizedDescription
        }
    }
}

private final class WeakWebViewBox {
    weak var value: WKWebView?
}

private struct RobinCredential {
    let username: String
    let password: String
}

private enum RobinCredentialStore {
    static let savedUsernameKey = "robin.savedUsername"
    private static let service = "com.projectrobin.ios.login"

    enum Failure: LocalizedError {
        case biometryUnavailable
        case loginRejected
        case serviceUnavailable
        case keychain(OSStatus)

        var errorDescription: String? {
            switch self {
            case .biometryUnavailable: "Configura Face ID o Touch ID en el iPhone, o entra con tu contraseña."
            case .loginRejected: "La contraseña guardada ya no es válida. Entra con tu contraseña actual."
            case .serviceUnavailable: "No se pudo iniciar sesión ahora. Inténtalo de nuevo más tarde."
            case .keychain: "No se pudo acceder al llavero del iPhone. Entra con tu contraseña."
            }
        }
    }

    static func save(_ credential: RobinCredential) throws {
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil,
            kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, &error) else {
            throw Failure.biometryUnavailable
        }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        let deleteStatus = SecItemDelete(query as CFDictionary)
        guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
            throw Failure.keychain(deleteStatus)
        }
        var attributes = query
        attributes[kSecAttrAccount as String] = credential.username
        attributes[kSecAttrAccessControl as String] = access
        attributes[kSecValueData as String] = Data(credential.password.utf8)
        let status = SecItemAdd(attributes as CFDictionary, nil)
        guard status == errSecSuccess else { throw Failure.keychain(status) }
    }

    static func load(using context: LAContext) throws -> RobinCredential {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecReturnAttributes as String: true,
            kSecReturnData as String: true,
            kSecUseAuthenticationContext as String: context,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess,
              let item = result as? [String: Any],
              let username = item[kSecAttrAccount as String] as? String,
              let data = item[kSecValueData as String] as? Data,
              let password = String(data: data, encoding: .utf8) else {
            throw Failure.keychain(status)
        }
        return RobinCredential(username: username, password: password)
    }

    static func delete() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

private struct RobinWebView: UIViewRepresentable {
    let startURL: URL
    let onLoaded: () -> Void
    let onError: (Error) -> Void
    let onCreated: (WKWebView) -> Void
    let onAuthMessage: (WKScriptMessage, WKWebView) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onLoaded: onLoaded, onError: onError, onAuthMessage: onAuthMessage)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.addUserScript(WKUserScript(
            source: """
                (() => {
                  const isPortalPath = /^\\/portal(?:\\/|$)/.test(window.location.pathname);
                  const applyNativeNavigation = () => {
                    document.documentElement.classList.add('robin-native-app');
                    const nav = document.querySelector('.robin-cross-nav');
                    if (nav) nav.style.setProperty('display', 'none', 'important');
                    const sectionNav = document.querySelector('.student-sidebar');
                    if (sectionNav && window.matchMedia('(max-width: 1023px)').matches) {
                      sectionNav.style.setProperty('top', '0px', 'important');
                    }
                    const adminNav = document.querySelector('.mobile-admin-nav');
                    if (adminNav) {
                      const adminTopBar = document.querySelector('.shell > .work > .top');
                      if (adminTopBar) adminTopBar.style.setProperty('display', 'none', 'important');
                      if (!document.documentElement.dataset.robinAdminShell) {
                        document.documentElement.dataset.robinAdminShell = 'true';
                        window.webkit.messageHandlers.robinAuth.postMessage({ action: 'adminShellDetected' });
                      }
                    }
                    return !!adminNav || (!!nav && (!isPortalPath || !!sectionNav));
                  };
                  const observer = new MutationObserver(() => {
                    if (applyNativeNavigation()) observer.disconnect();
                  });
                  observer.observe(document.documentElement, { childList: true, subtree: true });
                  if (applyNativeNavigation()) observer.disconnect();
                })();
                """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        configuration.userContentController.add(context.coordinator, name: "robinAuth")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        context.coordinator.webView = webView
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = RobinStyle.paperUIColor
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.load(URLRequest(url: startURL))
        onCreated(webView)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "robinAuth")
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        let onLoaded: () -> Void
        let onError: (Error) -> Void
        let onAuthMessage: (WKScriptMessage, WKWebView) -> Void
        weak var webView: WKWebView?

        init(onLoaded: @escaping () -> Void, onError: @escaping (Error) -> Void,
             onAuthMessage: @escaping (WKScriptMessage, WKWebView) -> Void) {
            self.onLoaded = onLoaded
            self.onError = onError
            self.onAuthMessage = onAuthMessage
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let webView else { return }
            onAuthMessage(message, webView)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            onLoaded()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            reportNavigationError(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            reportNavigationError(error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            if webView.url != nil {
                webView.reload()
            } else {
                webView.load(URLRequest(url: RobinAddress.start))
            }
        }

        private func reportNavigationError(_ error: Error) {
            let navigationError = error as NSError
            if navigationError.domain == NSURLErrorDomain && navigationError.code == NSURLErrorCancelled { return }
            onError(error)
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else {
                decisionHandler(.cancel)
                return
            }
            if RobinAddress.isInternalSite(url) {
                decisionHandler(.allow)
                return
            }
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if RobinAddress.isInternalSite(url) {
                    webView.load(action.request)
                } else {
                    UIApplication.shared.open(url)
                }
            }
            return nil
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let alert = UIAlertController(title: "Robin", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Aceptar", style: .default) { _ in completionHandler() })
            guard let presenter = webView.window?.rootViewController else {
                completionHandler()
                return
            }
            presenter.present(alert, animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let alert = UIAlertController(title: "Robin", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "Aceptar", style: .default) { _ in completionHandler(true) })
            guard let presenter = webView.window?.rootViewController else {
                completionHandler(false)
                return
            }
            presenter.present(alert, animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let alert = UIAlertController(title: "Robin", message: prompt, preferredStyle: .alert)
            alert.addTextField { $0.text = defaultText }
            alert.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in completionHandler(nil) })
            alert.addAction(UIAlertAction(title: "Aceptar", style: .default) { _ in
                completionHandler(alert.textFields?.first?.text)
            })
            guard let presenter = webView.window?.rootViewController else {
                completionHandler(nil)
                return
            }
            presenter.present(alert, animated: true)
        }
    }
}
