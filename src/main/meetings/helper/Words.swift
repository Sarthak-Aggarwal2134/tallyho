// What the helper can be asked. Anything else is refused before it looks at the calendar.
import Foundation

enum Wish: Equatable {
  /** Says the state of the permission. It asks nothing and reads nothing. */
  case state
  /** Has macOS ask the user for the permission. */
  case ask
  /** Prints the events between two times, in Unix seconds. */
  case events(from: Int, to: Int)
}

let longestStretch = 14 * 24 * 60 * 60

/** The three commands to the letter: `state`, `ask`, or `events` with two times of ten digits, the first before the second. */
func wish(of words: [String]) -> Wish? {
  switch words {
  case ["state"]: return .state
  case ["ask"]: return .ask
  default:
    guard words.count == 3, words[0] == "events", let from = seconds(words[1]), let to = seconds(words[2]) else { return nil }
    return from < to && to - from <= longestStretch ? .events(from: from, to: to) : nil
  }
}

private func seconds(_ word: String) -> Int? {
  let digits = word.utf8
  return digits.count == 10 && digits.allSatisfy { $0 >= 48 && $0 <= 57 } ? Int(word) : nil
}
