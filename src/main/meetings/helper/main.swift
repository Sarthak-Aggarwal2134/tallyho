// "Tallyho Calendar": reads the Mac's calendar for Tallyho, as macOS lets only an app ask for it that says why.
// It prints one line of JSON and ends. It changes nothing: there is no call here that saves or removes. Of the notes and the place of an
// event only the links in them are printed, and of the guests only whether there is another person.
import EventKit
import Foundation

func finish(_ answer: [String: Any]) -> Never {
  if let line = try? JSONSerialization.data(withJSONObject: answer) { FileHandle.standardOutput.write(line) }
  exit(0)
}

func state() -> String {
  switch EKEventStore.authorizationStatus(for: .event) {
  case .fullAccess: return "allowed"
  case .notDetermined: return "not-asked"
  default: return "refused"
  }
}

func links(in text: String?) -> [String] {
  guard let text, let pattern = try? NSRegularExpression(pattern: "https://[^\\s<>\"')\\]]+", options: .caseInsensitive) else { return [] }
  let all = pattern.matches(in: text, range: NSRange(text.startIndex..., in: text))
  return all.prefix(20).compactMap { Range($0.range, in: text).map { String(text[$0]) } }
}

func answer(of event: EKEvent) -> String {
  guard let me = event.attendees?.first(where: { $0.isCurrentUser }) else { return "yes" }
  switch me.participantStatus {
  case .accepted, .delegated, .completed, .inProcess: return "yes"
  case .tentative: return "maybe"
  case .declined: return "no"
  default: return "open"
  }
}

func isOther(_ guest: EKParticipant) -> Bool {
  !guest.isCurrentUser && guest.participantType != .room && guest.participantType != .resource
}

func shown(_ event: EKEvent) -> [String: Any] {
  let start = Int(event.startDate.timeIntervalSince1970)
  return [
    // Each time of a meeting that repeats has the same identifier.
    "id": "\(event.eventIdentifier ?? "")/\(start)",
    "calendar": event.calendar.calendarIdentifier,
    "title": event.title ?? "",
    "start": start,
    "end": Int(event.endDate.timeIntervalSince1970),
    "isAllDay": event.isAllDay,
    "isCancelled": event.status == .canceled,
    "answer": answer(of: event),
    "hasOthers": event.attendees?.contains(where: isOther) ?? false,
    "links": (event.url.map { [$0.absoluteString] } ?? []) + links(in: event.location) + links(in: event.notes)
  ]
}

func shown(_ calendar: EKCalendar) -> [String: Any] {
  let kinds: [EKCalendarType: String] = [.local: "local", .calDAV: "caldav", .exchange: "exchange", .subscription: "subscription", .birthday: "birthday"]
  return ["id": calendar.calendarIdentifier, "name": calendar.title, "account": calendar.source?.title ?? "", "kind": kinds[calendar.type] ?? "other"]
}

guard let asked = wish(of: Array(CommandLine.arguments.dropFirst())) else {
  FileHandle.standardError.write(Data("Not one of the commands of this helper.\n".utf8))
  exit(2)
}

// It never stays: whoever started it may be gone. A person may take a while to answer macOS.
let patience: Double = asked == .ask ? 300 : 20
DispatchQueue.global().asyncAfter(deadline: .now() + patience) { exit(3) }

switch asked {
case .state:
  finish(["state": state()])
case .ask:
  EKEventStore().requestFullAccessToEvents { _, _ in finish(["state": state()]) }
  dispatchMain()
case .events(let from, let to):
  guard state() == "allowed" else { finish(["state": state()]) }
  let store = EKEventStore()
  let stretch = store.predicateForEvents(withStart: Date(timeIntervalSince1970: Double(from)), end: Date(timeIntervalSince1970: Double(to)), calendars: nil)
  finish(["state": "allowed", "calendars": store.calendars(for: .event).map(shown), "events": store.events(matching: stretch).map(shown)])
}
