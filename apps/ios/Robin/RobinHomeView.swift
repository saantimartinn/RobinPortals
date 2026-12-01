import SwiftUI
import UserNotifications

struct RobinHomeView: View {
    let snapshot: RobinSnapshot
    let isLoading: Bool
    let lastProduct: RobinProduct?
    let onRefresh: () -> Void
    let onOpenProduct: (RobinProduct) -> Void
    let onOpenInbox: () -> Void
    let onReportProblem: () -> Void

    private var pendingCount: Int { snapshot.notices.filter(\.isPending).count }
    private var greetingName: String { snapshot.profile?.name.split(separator: " ").first.map(String.init) ?? "" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 23) {
                RobinBrandHeader()

                VStack(alignment: .leading, spacing: 7) {
                    Text(greetingName.isEmpty ? "Hola" : "Hola, \(greetingName)")
                        .font(.custom(RobinStyle.display, size: 34))
                        .foregroundStyle(RobinStyle.navy)
                    Text("Tus productos y avisos, en un mismo lugar.")
                        .font(.custom(RobinStyle.subtitle, size: 17)).foregroundStyle(RobinStyle.muted)
                }
                .padding(.top, 6)

                if let lastProduct, snapshot.products.contains(lastProduct) {
                    Button { onOpenProduct(lastProduct) } label: {
                        HStack(spacing: 0) {
                            VStack(alignment: .leading, spacing: 12) {
                                Text("Continuar en:")
                                    .font(.custom(RobinStyle.text, size: 14))
                                    .foregroundStyle(RobinStyle.canvas.opacity(0.82))
                                Text(lastProduct.title)
                                    .font(.custom(RobinStyle.subtitle, size: 23))
                                    .multilineTextAlignment(.leading).foregroundStyle(RobinStyle.canvas)
                                Text("Abrir")
                                    .font(.custom(RobinStyle.textSemibold, size: 14))
                                    .foregroundStyle(RobinStyle.navy)
                                    .padding(.horizontal, 13).padding(.vertical, 8)
                                    .background(RobinStyle.gold, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.leading, 20).padding(.vertical, 18)
                            RobinProductLogo(product: lastProduct, size: 58)
                                .padding(.trailing, 16)
                        }
                        .frame(maxWidth: .infinity, minHeight: 142)
                        .background(RobinStyle.navy)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Abre \(lastProduct.title)")
                }

                VStack(alignment: .leading, spacing: 8) {
                    RobinSectionHeading(title: "Tus productos", trailing: "\(snapshot.products.count) disponible\(snapshot.products.count == 1 ? "" : "s")")
                    ForEach(snapshot.products) { product in
                        productCard(product)
                    }
                    if snapshot.products.isEmpty && !isLoading {
                        emptyProducts
                    }
                    if isLoading {
                        HStack(spacing: 10) {
                            ProgressView().tint(RobinStyle.navy)
                            Text("Buscando tus accesos")
                                .font(.custom(RobinStyle.text, size: 14)).foregroundStyle(RobinStyle.muted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 14)
                    }
                }

                HStack(spacing: 12) {
                    Image(systemName: pendingCount > 0 ? "bell.badge.fill" : "bell")
                        .font(.system(size: 21, weight: .regular)).foregroundStyle(RobinStyle.navy)
                        .frame(width: 28, height: 28)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(pendingCount == 0 ? "Todo al día" : "Tienes \(pendingCount) avisos")
                            .font(.custom(RobinStyle.textSemibold, size: 15)).foregroundStyle(RobinStyle.navy)
                        Text(pendingCount == 0 ? "Aquí aparecerán las novedades importantes." : "Revisa lo que tu equipo quiere contarte.")
                            .font(.custom(RobinStyle.text, size: 14)).foregroundStyle(RobinStyle.muted)
                    }
                    Spacer(minLength: 2)
                    Button(action: onOpenInbox) {
                        Image(systemName: "chevron.right").font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(RobinStyle.navy).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Ver avisos")
                }
                .padding(.vertical, 10)
                .background(pendingCount > 0 ? RobinStyle.gold.opacity(0.14) : RobinStyle.paper)
                .overlay(alignment: .bottom) { Rectangle().fill(RobinStyle.border).frame(height: 1) }

                Button(action: onReportProblem) {
                    HStack(spacing: 9) {
                        Image(systemName: "questionmark.circle")
                        Text("¿Necesitas ayuda?").font(.custom(RobinStyle.textSemibold, size: 15))
                        Spacer()
                        Text("Contactar").font(.custom(RobinStyle.textSemibold, size: 14))
                    }
                    .font(.custom(RobinStyle.text, size: 15)).foregroundStyle(RobinStyle.navy)
                    .padding(.horizontal, 14).padding(.vertical, 16)
                    .background(RobinStyle.soft.opacity(0.65), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(.plain)
                .padding(.bottom, 12)
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
        }
        .background(RobinStyle.canvas.ignoresSafeArea())
        .refreshable { onRefresh() }
    }

    private func productCard(_ product: RobinProduct) -> some View {
        Button { onOpenProduct(product) } label: {
            HStack(spacing: 13) {
                RobinProductLogo(product: product, size: 58)
                VStack(alignment: .leading, spacing: 5) {
                    Text(product.title).font(.custom(RobinStyle.textSemibold, size: 15)).foregroundStyle(RobinStyle.navy)
                    Text(product == lastProduct ? "Último producto abierto" : subtitle(for: product))
                        .font(.custom(RobinStyle.text, size: 14)).foregroundStyle(RobinStyle.muted)
                }
                Spacer(minLength: 3)
            }
            .padding(.vertical, 9)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) { Rectangle().fill(RobinStyle.border).frame(height: 1) }
        }
        .buttonStyle(.plain)
    }

    private var emptyProducts: some View {
        VStack(spacing: 9) {
            Image("RobinMascot").resizable().scaledToFit().frame(width: 116, height: 96).accessibilityHidden(true)
            Text("No hay productos disponibles").font(.custom(RobinStyle.subtitle, size: 19)).foregroundStyle(RobinStyle.navy)
            Text("Actualiza la sesión para comprobar tus accesos.").font(.custom(RobinStyle.text, size: 14)).foregroundStyle(RobinStyle.muted)
            Button("Actualizar") { onRefresh() }
                .font(.custom(RobinStyle.textSemibold, size: 14)).tint(RobinStyle.navy)
                .frame(minHeight: 44)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 22)
    }

    private func subtitle(for product: RobinProduct) -> String {
        switch product {
        case .portal: "Tu proceso de admisión"
        case .robinjr: "Orientación para tu futuro"
        case .community: "Tu comunidad en el extranjero"
        }
    }
}

struct RobinAdminHomeView: View {
    let profile: RobinProfile?
    let events: [RobinAdminEvent]
    let isLoading: Bool
    let onOpen: (RobinAdminDestination) -> Void
    let onOpenCalendar: () -> Void
    let onRefresh: () -> Void

    private var firstName: String {
        profile?.name.split(separator: " ").first.map(String.init) ?? "equipo"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 23) {
                RobinBrandHeader()
                VStack(alignment: .leading, spacing: 7) {
                    Text("Hola, \(firstName)")
                        .font(.custom(RobinStyle.display, size: 34)).foregroundStyle(RobinStyle.navy)
                    Text("Tu equipo y los productos Robin, en un mismo lugar.")
                        .font(.custom(RobinStyle.subtitle, size: 17)).foregroundStyle(RobinStyle.muted)
                }
                .padding(.top, 6)

                VStack(alignment: .leading, spacing: 8) {
                    RobinSectionHeading(title: "Áreas de trabajo")
                    ForEach(RobinAdminDestination.allCases) { destination in
                        Button { onOpen(destination) } label: {
                            HStack(spacing: 14) {
                                if let product = destination.robinProduct {
                                    RobinProductLogo(product: product, size: 36)
                                        .frame(width: 44, height: 44)
                                } else {
                                    Image(systemName: destination.symbol)
                                        .font(.system(size: 20, weight: .regular))
                                        .foregroundStyle(RobinStyle.navy)
                                        .frame(width: 44, height: 44)
                                        .background(RobinStyle.soft, in: RoundedRectangle(cornerRadius: 11))
                                }
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(destination.title)
                                        .font(.custom(RobinStyle.textSemibold, size: 15))
                                        .foregroundStyle(RobinStyle.navy)
                                    Text(destination.subtitle)
                                        .font(.custom(RobinStyle.text, size: 13))
                                        .foregroundStyle(RobinStyle.muted)
                                }
                                Spacer(minLength: 2)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(RobinStyle.muted)
                            }
                            .padding(.vertical, 9)
                            .contentShape(Rectangle())
                            .overlay(alignment: .bottom) { Rectangle().fill(RobinStyle.border).frame(height: 1) }
                        }
                        .buttonStyle(.plain)
                    }
                }

                Button(action: onOpenCalendar) {
                    HStack(spacing: 12) {
                        Image(systemName: "calendar")
                            .font(.system(size: 21)).frame(width: 28)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(isLoading ? "Cargando calendario…" : events.isEmpty ? "Calendario al día" : "\(events.count) eventos en tu calendario")
                                .font(.custom(RobinStyle.textSemibold, size: 15))
                            Text("Ver tu Google Calendar")
                                .font(.custom(RobinStyle.text, size: 13))
                                .foregroundStyle(RobinStyle.muted)
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(RobinStyle.navy)
                    .padding(15)
                    .background(RobinStyle.soft, in: RoundedRectangle(cornerRadius: 11))
                }
                .buttonStyle(.plain)
                .padding(.bottom, 12)
            }
            .padding(.horizontal, 20).padding(.top, 12)
        }
        .background(RobinStyle.canvas.ignoresSafeArea())
        .refreshable { onRefresh() }
    }
}

struct RobinAdminCalendarView: View {
    let accountID: String
    let events: [RobinAdminEvent]
    let isLoading: Bool
    let hasError: Bool
    let onCreate: (String, Date, Date, Bool) async -> Bool
    let onUpdate: (RobinAdminEvent, String, Date, Date, Bool) async -> Bool
    let onDelete: (RobinAdminEvent) async -> Bool
    let onSelectMonth: (Date) -> Void
    let onRefresh: () -> Void
    @State private var selectedDay = Date()
    @State private var showingNewEvent = false
    @State private var eventTitle = ""
    @State private var eventStart = Date()
    @State private var eventEnd = Date().addingTimeInterval(3600)
    @State private var eventAllDay = false
    @State private var editingEvent: RobinAdminEvent?
    @State private var confirmingDelete = false
    @State private var savingEvent = false
    @State private var saveError = false
    @State private var reminderIDs: Set<String> = []
    @State private var reminderRecords: [String: String] = [:]
    @State private var reminderError = false
    @State private var showPersonalCalendar = true
    @State private var showHelloCalendar = true

    private var reminderStoreKey: String { "robin.calendar.reminders.\(accountID)" }
    private var reminderRecordsKey: String { "robin.calendar.reminderRecords.\(accountID)" }
    private func reminderIdentifier(_ event: RobinAdminEvent) -> String { "robin-calendar-\(accountID)-\(event.id)" }
    private func reminderRecord(_ event: RobinAdminEvent) -> String { "\(event.startAt.timeIntervalSince1970)|\(event.title)" }

    private func removeReminder(_ eventID: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["robin-calendar-\(accountID)-\(eventID)"])
        reminderIDs.remove(eventID)
        reminderRecords.removeValue(forKey: eventID)
        UserDefaults.standard.set(Array(reminderIDs), forKey: reminderStoreKey)
        UserDefaults.standard.set(reminderRecords, forKey: reminderRecordsKey)
    }

    private func toggleReminder(for event: RobinAdminEvent) {
        let identifier = reminderIdentifier(event)
        if reminderIDs.contains(event.id) {
            removeReminder(event.id)
            return
        }
        let fireDate = event.startAt.addingTimeInterval(-300)
        guard fireDate > Date() else { reminderError = true; return }
        Task {
            let center = UNUserNotificationCenter.current()
            guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else {
                reminderError = true
                return
            }
            let content = UNMutableNotificationContent()
            content.title = "Robin · Tu próximo evento"
            content.body = "\(event.title) empieza en 5 minutos."
            content.sound = .default
            let components = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: fireDate)
            let request = UNNotificationRequest(identifier: identifier, content: content,
                                                trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false))
            do {
                try await center.add(request)
                reminderIDs.insert(event.id)
                reminderRecords[event.id] = reminderRecord(event)
                UserDefaults.standard.set(Array(reminderIDs), forKey: reminderStoreKey)
                UserDefaults.standard.set(reminderRecords, forKey: reminderRecordsKey)
            } catch { reminderError = true }
        }
    }

    private func reconcileReminders() {
        guard !hasError && !isLoading else { return }
        let byID = Dictionary(uniqueKeysWithValues: events.map { ($0.id, $0) })
        for id in reminderIDs {
            if let event = byID[id] {
                if event.startAt.addingTimeInterval(-300) <= Date() {
                    removeReminder(id)
                } else if reminderRecords[id] != reminderRecord(event) {
                    removeReminder(id)
                    if event.startAt.addingTimeInterval(-300) > Date() { toggleReminder(for: event) }
                }
            } else if let stored = reminderRecords[id]?.split(separator: "|").first,
                      let seconds = Double(stored),
                      Calendar.current.isDate(Date(timeIntervalSince1970: seconds), equalTo: selectedDay, toGranularity: .month) {
                removeReminder(id)
            }
        }
    }

    private func openEditor(_ event: RobinAdminEvent) {
        editingEvent = event
        eventTitle = event.title
        eventStart = event.startAt
        eventEnd = event.allDay ? (Calendar.current.date(byAdding: .day, value: -1, to: event.endAt) ?? event.endAt) : event.endAt
        eventAllDay = event.allDay
        saveError = false
        showingNewEvent = true
    }

    private var selectedEvents: [RobinAdminEvent] {
        events.filter { event in
            guard (event.calendar == "hello" ? showHelloCalendar : showPersonalCalendar) else { return false }
            let start = event.allDay ? Calendar.current.startOfDay(for: event.startAt) : event.startAt
            return start < Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: selectedDay))!
                && event.endAt > Calendar.current.startOfDay(for: selectedDay)
        }
    }

    private var calendarGridDays: [Date?] {
        let calendar = Calendar.current
        guard let monthStart = calendar.date(from: calendar.dateComponents([.year, .month], from: selectedDay)),
              let dayRange = calendar.range(of: .day, in: .month, for: monthStart) else { return [] }
        let leadingDays = (calendar.component(.weekday, from: monthStart) - calendar.firstWeekday + 7) % 7
        return Array(repeating: nil, count: leadingDays) + dayRange.compactMap { day in
            calendar.date(byAdding: .day, value: day - 1, to: monthStart)
        }.map(Optional.some)
    }

    private var weekdaySymbols: [String] {
        let symbols = Calendar.current.veryShortStandaloneWeekdaySymbols
        let first = Calendar.current.firstWeekday - 1
        return Array(symbols[first...] + symbols[..<first])
    }

    private func visibleCalendarSources(on day: Date) -> [String] {
        let start = Calendar.current.startOfDay(for: day)
        guard let end = Calendar.current.date(byAdding: .day, value: 1, to: start) else { return [] }
        let sources = Set(events.compactMap { event -> String? in
            guard event.startAt < end && event.endAt > start else { return nil }
            if event.calendar == "hello" { return showHelloCalendar ? "hello" : nil }
            return showPersonalCalendar ? "personal" : nil
        })
        return ["personal", "hello"].filter { sources.contains($0) }
    }

    private func calendarColor(_ source: String) -> Color {
        source == "hello" ? Color(red: 184.0 / 255, green: 88.0 / 255, blue: 28.0 / 255) : RobinStyle.navy
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                RobinBrandHeader()
                RobinPageHeading(title: "Tu calendario", subtitle: "Los eventos de tu cuenta Google.")
                HStack(spacing: 10) {
                    calendarToggle(title: "Mi calendario", color: calendarColor("personal"), isOn: showPersonalCalendar) { showPersonalCalendar.toggle() }
                    calendarToggle(title: "hello@project-robin.com", color: calendarColor("hello"), isOn: showHelloCalendar) { showHelloCalendar.toggle() }
                }
                Button {
                    eventStart = Calendar.current.date(bySettingHour: 10, minute: 0, second: 0, of: selectedDay) ?? selectedDay
                    eventEnd = eventStart.addingTimeInterval(3600)
                    eventTitle = ""
                    eventAllDay = false
                    editingEvent = nil
                    saveError = false
                    showingNewEvent = true
                } label: {
                    Label("Añadir evento", systemImage: "plus")
                        .font(.custom(RobinStyle.textSemibold, size: 15))
                        .frame(maxWidth: .infinity, minHeight: 48)
                }
                .buttonStyle(.plain)
                .foregroundStyle(RobinStyle.paper)
                .background(RobinStyle.navy, in: RoundedRectangle(cornerRadius: 11))
                HStack {
                    Button { shiftMonth(-1) } label: { Label("Mes anterior", systemImage: "chevron.left").labelStyle(.iconOnly) }
                    Spacer()
                    Text(selectedDay.formatted(.dateTime.month(.wide).year()))
                        .font(.custom(RobinStyle.subtitle, size: 18))
                    Spacer()
                    Button { shiftMonth(1) } label: { Label("Mes siguiente", systemImage: "chevron.right").labelStyle(.iconOnly) }
                }
                .foregroundStyle(RobinStyle.navy)
                VStack(spacing: 8) {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 4) {
                        ForEach(Array(weekdaySymbols.enumerated()), id: \.offset) { _, symbol in
                            Text(symbol.uppercased())
                                .font(.custom(RobinStyle.textSemibold, size: 10))
                                .foregroundStyle(RobinStyle.muted)
                                .frame(maxWidth: .infinity, minHeight: 24)
                        }
                        ForEach(Array(calendarGridDays.enumerated()), id: \.offset) { _, date in
                            if let date {
                                Button { selectedDay = date } label: {
                                    VStack(spacing: 3) {
                                        Text(date.formatted(.dateTime.day()))
                                            .font(.custom(RobinStyle.textSemibold, size: 13))
                                            .foregroundStyle(Calendar.current.isDate(date, inSameDayAs: selectedDay) ? RobinStyle.paper : RobinStyle.navy)
                                            .frame(maxWidth: .infinity, minHeight: 22)
                                            .background {
                                                if Calendar.current.isDate(date, inSameDayAs: selectedDay) {
                                                    Circle().fill(RobinStyle.navy).frame(width: 30, height: 30)
                                                }
                                            }
                                        HStack(spacing: 3) {
                                            ForEach(visibleCalendarSources(on: date), id: \.self) { source in
                                                Circle().fill(calendarColor(source)).frame(width: 4, height: 4)
                                            }
                                        }
                                        .frame(height: 4)
                                    }
                                    .frame(maxWidth: .infinity, minHeight: 36)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(date.formatted(date: .complete, time: .omitted))
                            } else {
                                Color.clear.frame(maxWidth: .infinity, minHeight: 36)
                            }
                        }
                    }
                }
                .padding(12)
                .background(RobinStyle.paper, in: RoundedRectangle(cornerRadius: 16))

                VStack(alignment: .leading, spacing: 10) {
                    RobinSectionHeading(title: selectedDay.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                    if isLoading {
                        ProgressView("Cargando calendario…").tint(RobinStyle.navy)
                    } else if hasError {
                        Text("No se ha podido actualizar el calendario. Desliza hacia abajo para reintentar.")
                            .font(.custom(RobinStyle.text, size: 14)).foregroundStyle(RobinStyle.muted)
                    } else if selectedEvents.isEmpty {
                        Text("No hay eventos para este día.")
                            .font(.custom(RobinStyle.text, size: 14)).foregroundStyle(RobinStyle.muted)
                            .padding(.vertical, 15)
                    }
                    ForEach(selectedEvents) { event in
                        HStack(alignment: .top, spacing: 14) {
                            Text(event.allDay ? "Todo el día" : event.startAt.formatted(.dateTime.hour().minute()))
                                .font(.custom(RobinStyle.textSemibold, size: 14))
                                .foregroundStyle(calendarColor(event.calendar))
                                .frame(width: 54, alignment: .leading)
                            VStack(alignment: .leading, spacing: 5) {
                                Text(event.title)
                                    .font(.custom(RobinStyle.textSemibold, size: 15))
                                    .foregroundStyle(calendarColor(event.calendar))
                                Text(event.calendar == "hello" ? "Consultas · hello@project-robin.com" : "Mi calendario")
                                    .font(.custom(RobinStyle.text, size: 11))
                                    .foregroundStyle(RobinStyle.muted)
                                Text(event.allDay ? "Evento de día completo" : "Hasta las \(event.endAt.formatted(.dateTime.hour().minute()))")
                                    .font(.custom(RobinStyle.text, size: 13))
                                    .foregroundStyle(RobinStyle.muted)
                            }
                            Spacer(minLength: 0)
                            Button { openEditor(event) } label: {
                                Image(systemName: "pencil")
                                    .font(.system(size: 17))
                                    .foregroundStyle(RobinStyle.navy)
                                    .frame(width: 44, height: 44)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Editar \(event.title)")
                            Button { toggleReminder(for: event) } label: {
                                Image(systemName: reminderIDs.contains(event.id) ? "bell.fill" : "bell")
                                    .font(.system(size: 18))
                                    .foregroundStyle(reminderIDs.contains(event.id) ? RobinStyle.navy : RobinStyle.muted)
                                    .frame(width: 44, height: 44)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(reminderIDs.contains(event.id) ? "Desactivar aviso de \(event.title)" : "Avisarme de \(event.title) cinco minutos antes")
                        }
                        .padding(15)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RobinStyle.paper, in: RoundedRectangle(cornerRadius: 12))
                    }
                }
                .padding(.bottom, 15)
            }
            .padding(.horizontal, 20).padding(.top, 12)
        }
        .background(RobinStyle.canvas.ignoresSafeArea())
        .refreshable { onRefresh() }
        .onAppear {
            reminderIDs = Set(UserDefaults.standard.stringArray(forKey: reminderStoreKey) ?? [])
            reminderRecords = UserDefaults.standard.dictionary(forKey: reminderRecordsKey) as? [String: String] ?? [:]
            reconcileReminders()
        }
        .onChange(of: events.map { "\($0.id)-\($0.startAt.timeIntervalSince1970)-\($0.title)" }) { _, _ in
            reconcileReminders()
        }
        .onChange(of: isLoading) { _, loading in if !loading { reconcileReminders() } }
        .onChange(of: selectedDay) { old, new in
            if !Calendar.current.isDate(old, equalTo: new, toGranularity: .month) { onSelectMonth(new) }
        }
        .alert("No se pudo activar el aviso", isPresented: $reminderError) {
            Button("Aceptar", role: .cancel) {}
        } message: {
            Text("El evento debe empezar dentro de más de cinco minutos y Robin necesita permiso para mostrar notificaciones.")
        }
        .sheet(isPresented: $showingNewEvent) {
            NavigationStack {
                Form {
                    Section("Evento") {
                        TextField("Título", text: $eventTitle)
                            .textInputAutocapitalization(.sentences)
                        if editingEvent == nil { Toggle("Todo el día", isOn: $eventAllDay) }
                        DatePicker("Empieza", selection: $eventStart, displayedComponents: eventAllDay ? [.date] : [.date, .hourAndMinute])
                        DatePicker("Termina", selection: $eventEnd, displayedComponents: eventAllDay ? [.date] : [.date, .hourAndMinute])
                    }
                    if editingEvent != nil {
                        Section {
                            Button("Eliminar evento", role: .destructive) { confirmingDelete = true }
                                .disabled(savingEvent)
                        }
                    }
                    if saveError {
                        Text("No se pudo guardar en Google Calendar. Comprueba la conexión e inténtalo de nuevo.")
                            .foregroundStyle(RobinStyle.danger)
                    }
                }
                .confirmationDialog(editingEvent?.recurring == true ? "¿Eliminar solo esta fecha de la serie?" : "¿Eliminar este evento de Google Calendar?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                    Button("Eliminar evento", role: .destructive) {
                        guard let event = editingEvent else { return }
                        savingEvent = true
                        Task {
                            let deleted = await onDelete(event)
                            savingEvent = false
                            if deleted {
                                removeReminder(event.id)
                                showingNewEvent = false
                            } else { saveError = true }
                        }
                    }
                }
                .navigationTitle(editingEvent == nil ? "Nuevo evento" : "Editar evento")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancelar") { showingNewEvent = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(savingEvent ? "Guardando…" : "Guardar") {
                            savingEvent = true
                            saveError = false
                            Task {
                                let title = eventTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                                let saved: Bool
                                if let editingEvent {
                                    saved = await onUpdate(editingEvent, title, eventStart, eventEnd, eventAllDay)
                                } else {
                                    saved = await onCreate(title, eventStart, eventEnd, eventAllDay)
                                }
                                savingEvent = false
                                if saved {
                                    if let editingEvent, reminderIDs.contains(editingEvent.id) {
                                        removeReminder(editingEvent.id)
                                        let updated = RobinAdminEvent(id: editingEvent.id, googleID: editingEvent.googleID, calendar: editingEvent.calendar,
                                                                     title: title, startAt: eventStart,
                                                                     endAt: eventEnd, allDay: eventAllDay, recurring: editingEvent.recurring)
                                        if updated.startAt.addingTimeInterval(-300) > Date() { toggleReminder(for: updated) }
                                    }
                                    showingNewEvent = false; selectedDay = eventStart
                                }
                                else { saveError = true }
                            }
                        }
                        .disabled(savingEvent || eventTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                  || (eventAllDay ? Calendar.current.startOfDay(for: eventEnd) < Calendar.current.startOfDay(for: eventStart)
                                      : eventEnd <= eventStart || eventEnd.timeIntervalSince(eventStart) > 86400))
                    }
                }
            }
        }
    }

    private func shiftMonth(_ amount: Int) {
        guard let next = Calendar.current.date(byAdding: .month, value: amount, to: selectedDay) else { return }
        selectedDay = next
    }

    private func calendarToggle(title: String, color: Color, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 7) {
                Circle().fill(isOn ? color : RobinStyle.border).frame(width: 7, height: 7)
                Text(title)
                .font(.custom(RobinStyle.textSemibold, size: 12))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .foregroundStyle(isOn ? RobinStyle.navy : RobinStyle.muted)
            }
            .frame(maxWidth: .infinity, minHeight: 42)
            .background(RobinStyle.paper, in: RoundedRectangle(cornerRadius: 11))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}
