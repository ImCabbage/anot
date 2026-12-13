// Locate a saved quote in Orca's native chat without taking over the pointer.
//
// Orca renders each message body as an Accessibility group with the
// "select-text" DOM class and exposes a per-turn jump rail
// ("第 12 条消息，共 52 条：…"). Pressing a rail button opens that turn, and
// AXScrollToVisible brings the matching paragraph into view. No global input
// events, mouse or keyboard synthesis is used, so the pointer stays usable.
//
// Read-only chat text cannot be selected through Accessibility: Chromium
// ignores AXSelectedTextMarkerRange unless the node is editable. The locator
// therefore scrolls to the exact paragraph instead of faking a selection.
//
// Usage: locate <anchor> <quote> [source-title] [question] [question-index]
// Output: one JSON object on stdout.

import AppKit
import ApplicationServices

let bundleId = "com.stablyai.orca"

func arg(_ index: Int) -> String {
    CommandLine.arguments.count > index ? CommandLine.arguments[index] : ""
}

let anchor = arg(1)
let quote = arg(2)
let sourceTitle = arg(3)
let question = arg(4)
let questionIndex = Int(arg(5)) ?? 0

func axValue(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func axString(_ element: AXUIElement, _ key: String) -> String? {
    guard let value = axValue(element, key) else { return nil }
    if let text = value as? String { return text }
    if let number = value as? NSNumber { return number.stringValue }
    return nil
}

func axChildren(_ element: AXUIElement) -> [AXUIElement] {
    axValue(element, kAXChildrenAttribute as String) as? [AXUIElement] ?? []
}

func axRole(_ element: AXUIElement) -> String {
    axString(element, kAXRoleAttribute as String) ?? ""
}

func axTitle(_ element: AXUIElement) -> String {
    axString(element, kAXTitleAttribute as String)
        ?? axString(element, kAXDescriptionAttribute as String)
        ?? ""
}

func axFrame(_ element: AXUIElement) -> CGRect? {
    guard let position = axValue(element, kAXPositionAttribute as String),
          let size = axValue(element, kAXSizeAttribute as String),
          CFGetTypeID(position) == AXValueGetTypeID(),
          CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    var area = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point),
          AXValueGetValue(size as! AXValue, .cgSize, &area) else { return nil }
    return CGRect(origin: point, size: area)
}

func axPress(_ element: AXUIElement) -> Bool {
    AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
}

func axScrollToVisible(_ element: AXUIElement) -> Bool {
    AXUIElementPerformAction(element, "AXScrollToVisible" as CFString) == .success
}

struct AXElementIdentity: Hashable {
    let element: AXUIElement
    private let hash: CFHashCode

    init(_ element: AXUIElement) {
        self.element = element
        self.hash = CFHash(element)
    }

    static func == (lhs: AXElementIdentity, rhs: AXElementIdentity) -> Bool {
        CFEqual(lhs.element, rhs.element)
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(hash)
    }
}

struct AXNode {
    let element: AXUIElement
    let role: String
    var subtree: Range<Int>
}

// Keep the tab, chat and navigation buttons in the same window.
func activeWindow(_ app: AXUIElement) -> AXUIElement? {
    let listed = axValue(app, "AXWindows") as? [AXUIElement] ?? []
    let candidates = Set((axChildren(app) + listed).map(AXElementIdentity.init))
    let windows = candidates.filter { axRole($0.element) == "AXWindow" }
    if let focused = axValue(app, "AXFocusedWindow"), !CFEqual(focused as CFTypeRef, app) {
        return windows.first { CFEqual($0.element, focused as CFTypeRef) }?.element
    }
    return windows.count == 1 ? windows.first?.element : nil
}

// In preorder each subtree is a contiguous slice. Close it at the next sibling
// or ancestor so title, message and viewport lookup never reread AXChildren.
func readTree(_ app: AXUIElement, limit: Int = 100_000) -> ArraySlice<AXNode> {
    guard let root = activeWindow(app) else { return [] }
    var nodes: [AXNode] = []
    var path: [Int] = []
    var pending = [(root, 0)]
    var seenElements: Set<AXElementIdentity> = [AXElementIdentity(app)]
    while let (element, depth) = pending.popLast(), nodes.count < limit {
        let identity = AXElementIdentity(element)
        guard seenElements.insert(identity).inserted else { continue }
        while path.count > depth {
            let start = path.removeLast()
            nodes[start].subtree = start..<nodes.count
        }
        path.append(nodes.count)
        nodes.append(AXNode(element: element, role: axRole(element), subtree: 0..<0))
        for child in axChildren(element).reversed() { pending.append((child, depth + 1)) }
    }
    for start in path { nodes[start].subtree = start..<nodes.count }
    return nodes[...]
}

// Orca accessibility labels are localized by the host UI. Keep selectors as data.
let chatRootLabels = ["对话", "Conversation", "Chat"]
let closeTabLabels = ["关闭选项卡", "Close tab"]
let loadEarlierLabels = ["加载更早的消息", "Load earlier messages"]
// Preserve an AX text-node boundary so omitted separators stay optional only there.
let axNodeBoundary: Character = "\u{E000}"

func hasAnyLabel(_ value: String, _ labels: [String]) -> Bool {
    labels.contains { value.contains($0) }
}

func closeTabRemainder(_ title: String) -> String? {
    for label in closeTabLabels {
        if let range = title.range(of: label) {
            let part = String(title[range.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            return part.isEmpty ? nil : (part.components(separatedBy: ", ").first ?? part)
        }
    }
    return nil
}

func currentChatTitle(_ app: ArraySlice<AXNode>) -> String? {
    let buttons = app.filter { $0.role == "AXButton" }
    var tabs = buttons.filter {
        (axValue($0.element, "AXDOMClassList") as? [String])?.contains("bg-tab-active") == true
    }
    if tabs.isEmpty {
        tabs = buttons.filter { hasAnyLabel(axTitle($0.element), closeTabLabels) }
    }
    guard tabs.count == 1, let active = tabs.first else { return nil }
    for node in app[active.subtree] where node.role == "AXStaticText" {
        guard let text = axString(node.element, kAXValueAttribute as String),
              !text.isEmpty, !hasAnyLabel(text, closeTabLabels) else { continue }
        return text.components(separatedBy: ", ").first
    }
    if let part = closeTabRemainder(axTitle(active.element)) { return part }
    // Bot main chats carry their title in the tab description and have no
    // close button. The first comma-separated component is the chat title.
    let raw = axTitle(active.element)
    if let first = raw.components(separatedBy: ", ").first?
        .trimmingCharacters(in: .whitespacesAndNewlines), !first.isEmpty {
        return first
    }
    return nil
}

func currentChatTitle(_ app: AXUIElement) -> String? {
    currentChatTitle(readTree(app))
}

func sourceChatStillActive(_ app: ArraySlice<AXNode>) -> Bool {
    guard !sourceTitle.isEmpty else { return true }
    guard let title = currentChatTitle(app) else { return false }
    return title == sourceTitle
}

func sourceChatStillActive(_ app: AXUIElement) -> Bool {
    guard !sourceTitle.isEmpty else { return true }
    guard let title = currentChatTitle(app) else { return false }
    return title == sourceTitle
}

func findChatRoot(_ app: ArraySlice<AXNode>) -> AXNode? {
    var candidates = app.filter {
        $0.role != "AXButton" && $0.role != "AXStaticText" && chatRootLabels.contains(axTitle($0.element))
    }
    if candidates.isEmpty {
        candidates = app.filter {
            (axValue($0.element, "AXDOMClassList") as? [String])?.contains("native-chat-appearance") == true
        }
    }
    func textCount(_ node: AXNode) -> Int {
        app[node.subtree].lazy.filter { $0.role == "AXStaticText" }.count
    }
    return candidates.max { textCount($0) < textCount($1) }
}

struct WindowSnapshot {
    let elements: ArraySlice<AXNode>
    let chat: ArraySlice<AXNode>
    let groups: [MessageGroup]
    let viewport: CGRect?
    private var cachedRails: [RailButton]?

    init(elements: ArraySlice<AXNode>, chat: ArraySlice<AXNode>, groups: [MessageGroup], viewport: CGRect?) {
        self.elements = elements
        self.chat = chat
        self.groups = groups
        self.viewport = viewport
    }

    var rails: [RailButton] {
        mutating get {
            if let cachedRails { return cachedRails }
            let buttons = railButtons(chat)
            let result = buttons.isEmpty ? railButtons(elements) : buttons
            cachedRails = result
            return result
        }
    }
}

func readWindow(_ app: AXUIElement) -> WindowSnapshot? {
    let elements = readTree(app)
    guard sourceChatStillActive(elements) else {
        emit(["ok": false, "error": "The source chat is no longer active."])
        exit(5)
    }
    guard let root = findChatRoot(elements) else { return nil }
    let chat = elements[root.subtree]
    return WindowSnapshot(elements: elements, chat: chat, groups: messageGroups(chat),
        viewport: chatViewport(root.element, elements: chat))
}

func chatViewport(_ chat: AXUIElement, elements: ArraySlice<AXNode>) -> CGRect? {
    guard let outer = axFrame(chat), outer.width > 0, outer.height > 0 else { return nil }
    let candidates = elements.compactMap { node -> CGRect? in
        guard node.role == "AXGroup", let frame = axFrame(node.element),
              frame.width >= outer.width - 1, frame.height > 1,
              frame.height < outer.height - 1,
              abs(frame.minX - outer.minX) < 1,
              abs(frame.minY - outer.minY) < 1 else { return nil }
        return frame
    }
    if let viewport = candidates.max(by: { $0.height < $1.height }) { return viewport }
    // With a padded message column no inner group shares the scroll
    // container's full width; the container itself is the visible viewport.
    return outer
}

func isVisible(_ element: AXUIElement, in viewport: CGRect) -> Bool {
    guard let frame = axFrame(element), frame.width > 0, frame.height > 1 else { return false }
    let visible = frame.intersection(viewport)
    return visible.width > 0 && visible.height > 1
}

func sameMessageContent(_ lhs: WindowSnapshot, _ rhs: WindowSnapshot) -> Bool {
    lhs.groups.elementsEqual(rhs.groups) { $0.joined == $1.joined }
}

func pressAndRead(_ button: AXUIElement, in app: AXUIElement, previous: WindowSnapshot) -> (WindowSnapshot, FoundText?)? {
    let pressed = axPress(button)
    var last = previous
    for attempt in 0..<8 {
        if attempt > 0 { usleep(50_000) }
        guard let next = readWindow(app) else { return nil }
        // A first render can be blank or incomplete. A changed page settles on its second identical scan.
        if !sameMessageContent(last, next) {
            if let found = locateQuote(next.groups, anchor: anchor, quote: quote) { return (next, found) }
        } else if !next.groups.isEmpty && !sameMessageContent(previous, next) {
            return (next, nil)
        }
        if !pressed { return (next, nil) }
        last = next
    }
    return (last, nil)
}

func revealFoundText(_ app: AXUIElement, initial: WindowSnapshot, found: FoundText) -> FoundText? {
    guard let viewport = initial.viewport else { return nil }
    if isVisible(found.element, in: viewport) { return found }

    var target = found
    for _ in 0..<3 {
        let scrolled = axScrollToVisible(target.element)
        // Even a rejected scroll can mean that virtualization replaced the node.
        var refreshedTarget: FoundText?
        for attempt in 0..<4 {
            if attempt > 0 { usleep(50_000) }
            guard let window = readWindow(app) else { return nil }
            refreshedTarget = locateQuote(window.groups, anchor: anchor, quote: quote)
            guard let refreshed = refreshedTarget, let viewport = window.viewport else { continue }
            if isVisible(refreshed.element, in: viewport) { return refreshed }
            if !scrolled { break }
        }
        guard let refreshedTarget else { return nil }
        target = refreshedTarget
    }
    return nil
}

struct MappedText {
    let value: String
    let sourceOffsets: [Int]
    let nodeIndexes: [Int]
}

func normalizedMapped(_ value: String) -> MappedText {
    var output: [Character] = []
    var sourceOffsets: [Int] = []
    var nodeIndexes: [Int] = []
    var pendingWhitespace = false
    var pendingOffset = 0
    var nodeIndex = 0
    for (index, character) in value.enumerated() {
        if character == axNodeBoundary {
            if pendingWhitespace && !output.isEmpty && output.last != " " {
                output.append(" ")
                sourceOffsets.append(pendingOffset)
                nodeIndexes.append(nodeIndex)
            } else if !pendingWhitespace && !output.isEmpty && output.last != axNodeBoundary {
                output.append(axNodeBoundary)
                sourceOffsets.append(index)
                nodeIndexes.append(nodeIndex)
            }
            pendingWhitespace = false
            nodeIndex += 1
            continue
        }
        if character.isWhitespace {
            if !pendingWhitespace { pendingOffset = index }
            pendingWhitespace = true
            continue
        }
        if pendingWhitespace && !output.isEmpty {
            if output.last == axNodeBoundary {
                output.removeLast()
                sourceOffsets.removeLast()
                nodeIndexes.removeLast()
                output.append(" ")
                sourceOffsets.append(pendingOffset)
                nodeIndexes.append(nodeIndex)
            } else if output.last != " " {
                output.append(" ")
                sourceOffsets.append(pendingOffset)
                nodeIndexes.append(nodeIndex)
            }
        }
        output.append(character)
        sourceOffsets.append(index)
        nodeIndexes.append(nodeIndex)
        pendingWhitespace = false
    }
    return MappedText(value: String(output), sourceOffsets: sourceOffsets, nodeIndexes: nodeIndexes)
}

func normalized(_ value: String) -> String {
    normalizedMapped(value).value
}

struct TextMatch {
    let start: Int
    let end: Int
}

func matchRanges(_ needle: String, in haystack: String) -> [TextMatch] {
    let source = Array(haystack)
    let target = Array(needle)
    guard !target.isEmpty, !source.isEmpty else { return [] }
    var matches: [TextMatch] = []
    for start in source.indices where !source[start].isWhitespace && source[start] != axNodeBoundary {
        var sourceIndex = start
        var targetIndex = 0
        while sourceIndex < source.count && targetIndex < target.count {
            let sourceCharacter = source[sourceIndex]
            if sourceCharacter == axNodeBoundary {
                if target[targetIndex].isWhitespace { targetIndex += 1 }
                sourceIndex += 1
                continue
            }
            if sourceCharacter.isWhitespace {
                guard target[targetIndex].isWhitespace else { break }
                sourceIndex += 1
                targetIndex += 1
                continue
            }
            guard !target[targetIndex].isWhitespace,
                  sourceCharacter == target[targetIndex] else { break }
            sourceIndex += 1
            targetIndex += 1
        }
        if targetIndex == target.count { matches.append(TextMatch(start: start, end: sourceIndex)) }
    }
    return matches
}

func startsOf(_ needle: String, in haystack: String) -> [Int] {
    matchRanges(needle, in: haystack).map(\.start)
}

// Long quotes can cross inline code or bold runs, which Orca exposes as
// separate AX text nodes. Match a literal fragment inside one message instead.
func literalFragments(_ quote: String) -> [String] {
    var fragments = quote.split(whereSeparator: { $0.isWhitespace })
        .map(String.init)
        .filter { $0.count >= 12 }
    if fragments.isEmpty {
        let chars = Array(quote)
        var index = 0
        while index < chars.count {
            let end = min(index + 24, chars.count)
            if end - index >= 10 { fragments.append(String(chars[index..<end])) }
            index += 6
        }
    }
    var unique: [String] = []
    for fragment in fragments.sorted(by: { $0.count > $1.count }) where !unique.contains(fragment) {
        unique.append(fragment)
        if unique.count == 12 { break }
    }
    return unique
}

struct TextNode {
    let element: AXUIElement
    let text: String
}

struct MessageGroup {
    let element: AXUIElement
    let nodes: [TextNode]
    let joined: String
    let mapped: MappedText
}

struct FoundText {
    let element: AXUIElement
    let text: String
}

struct RailButton {
    let element: AXUIElement
    let index: Int
    let text: String
}

func messageGroups(_ chat: ArraySlice<AXNode>) -> [MessageGroup] {
    chat.compactMap { group in
        guard group.role == "AXGroup",
              let classes = axValue(group.element, "AXDOMClassList") as? [String],
              classes.contains("select-text") else { return nil }
        let nodes = chat[group.subtree].compactMap { node -> TextNode? in
            guard node.role == "AXStaticText",
                  let text = axString(node.element, kAXValueAttribute as String), !text.isEmpty else { return nil }
            return TextNode(element: node.element, text: text)
        }
        guard !nodes.isEmpty else { return nil }
        let joined = nodes.map(\.text).joined(separator: String(axNodeBoundary))
        return MessageGroup(element: group.element, nodes: nodes, joined: joined, mapped: normalizedMapped(joined))
    }
}

func locateQuote(_ groups: [MessageGroup], anchor: String, quote: String) -> FoundText? {
    let target = normalized(quote)
    guard !groups.isEmpty, !target.isEmpty else { return nil }
    let context = normalized(anchor)
    var anchors: [Int: [TextMatch]] = [:]

    func search(_ needle: String) -> (matched: Bool, unique: FoundText?) {
        var matched = false
        var found: FoundText?
        for (index, group) in groups.enumerated() {
            let text = group.mapped.value
            let occurrences = matchRanges(needle, in: text)
            guard !occurrences.isEmpty else { continue }
            matched = true
            let needsContext = !context.isEmpty
            if needsContext && anchors[index] == nil {
                anchors[index] = matchRanges(context, in: text)
            }
            // Both lists are sorted by start. Sweep the context ranges once, even for repeated words.
            var ranges = (anchors[index] ?? [])[...]
            var coveredEnd = 0
            for occurrence in occurrences {
                if needsContext {
                    while let range = ranges.first, range.start <= occurrence.start {
                        coveredEnd = max(coveredEnd, range.end)
                        ranges.removeFirst()
                    }
                    guard occurrence.end <= coveredEnd else { continue }
                }
                guard found == nil else { return (true, nil) }
                let node = group.mapped.nodeIndexes[occurrence.start]
                guard group.nodes.indices.contains(node) else { return (true, nil) }
                let text = group.nodes[node]
                found = FoundText(element: text.element, text: text.text)
            }
        }
        return (matched, found)
    }

    // An ambiguous or out-of-context full match must never fall back to a fragment.
    let exact = search(target)
    if exact.matched { return exact.unique }
    guard quote.count >= 12, !context.isEmpty else { return nil }
    for fragment in literalFragments(quote) {
        let part = normalized(fragment)
        if part != target, let found = search(part).unique { return found }
    }
    return nil
}

func railInfo(_ title: String) -> (index: Int, text: String)? {
    let patterns = [
        "第\\s*(\\d+)\\s*条消息\\s*[，,]\\s*共\\s*\\d+\\s*条\\s*[：:]\\s*(.*)",
        "(?i)message\\s+(\\d+)\\s+of\\s+\\d+\\s*[：:]\\s*(.*)"
    ]
    for pattern in patterns {
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: title, range: NSRange(title.startIndex..., in: title)),
              match.numberOfRanges >= 3,
              let indexRange = Range(match.range(at: 1), in: title),
              let textRange = Range(match.range(at: 2), in: title) else { continue }
        return (Int(title[indexRange]) ?? 0, title[textRange].trimmingCharacters(in: .whitespacesAndNewlines))
    }
    return nil
}

func railButtons(_ elements: ArraySlice<AXNode>) -> [RailButton] {
    elements.compactMap { node -> RailButton? in
        guard node.role == "AXButton", let info = railInfo(axTitle(node.element)) else { return nil }
        return RailButton(element: node.element, index: info.index, text: info.text)
    }.sorted { $0.index > $1.index }
}

// Longest shared run between an already-normalized question and a rail label.
// Rail labels are truncated, so compare their shared characters without making
// every candidate substring of a long question.
func sharedRunLength(_ normalizedLhs: String, _ rhs: String) -> Int {
    let normalizedRhs = normalized(rhs)
    guard !normalizedLhs.isEmpty, !normalizedRhs.isEmpty else { return 0 }
    let lhs = Array(normalizedLhs)
    let rhs = Array(normalizedRhs)
    if normalizedRhs.contains(normalizedLhs) { return lhs.count }
    var runs = Array(repeating: 0, count: rhs.count)
    var best = 0
    for left in lhs {
        var diagonal = 0
        for index in rhs.indices {
            let previous = runs[index]
            if left == rhs[index] {
                let length = diagonal + 1
                runs[index] = length
                best = max(best, length)
                if best == 32 { return best }
            } else {
                runs[index] = 0
            }
            diagonal = previous
        }
    }
    return min(best, 32)
}

func loadEarlierButton(_ chat: ArraySlice<AXNode>) -> AXUIElement? {
    chat.first { $0.role == "AXButton" && hasAnyLabel(axTitle($0.element), loadEarlierLabels) }?.element
}

// Prefer the best question match, then try nearby user-message indexes.
func orderedRails(_ rails: [RailButton]) -> [RailButton] {
    var ordered: [RailButton] = []
    let normalizedQuestion = normalized(question)
    if !normalizedQuestion.isEmpty {
        let scored = rails.compactMap { rail -> (RailButton, Int)? in
            let score = sharedRunLength(normalizedQuestion, rail.text)
            return score >= 8 ? (rail, score) : nil
        }
        if let best = scored.sorted(by: { lhs, rhs in
            if lhs.1 != rhs.1 { return lhs.1 > rhs.1 }
            return abs(lhs.0.index - questionIndex) < abs(rhs.0.index - questionIndex)
        }).first?.0 {
            ordered.append(best)
        }
    }

    var rest = rails
    if questionIndex > 0 {
        rest.sort { abs($0.index - questionIndex) < abs($1.index - questionIndex) }
    } else {
        rest.sort { $0.index > $1.index }
    }
    return ordered + rest
}

func searchMessages(_ app: AXUIElement, initial: WindowSnapshot) -> (FoundText, Int, WindowSnapshot)? {
    if let found = locateQuote(initial.groups, anchor: anchor, quote: quote) {
        return (found, 0, initial)
    }

    var window = initial
    var pending = orderedRails(window.rails)
    var pressed = Set<String>()
    var stalled = 0
    while let rail = pending.first {
        pending.removeFirst()
        let key = "\(rail.index):\(rail.text)"
        guard pressed.insert(key).inserted,
              let current = window.rails.first(where: { $0.index == rail.index && $0.text == rail.text }) else { continue }
        guard let (next, found) = pressAndRead(current.element, in: app, previous: window) else { return nil }
        if let found { return (found, rail.index, next) }
        stalled = sameMessageContent(window, next) ? stalled + 1 : 0
        window = next
        if stalled >= 2 { break }
        let known = Set(pending.map { "\($0.index):\($0.text)" }).union(pressed)
        pending.append(contentsOf: window.rails.filter {
            !known.contains("\($0.index):\($0.text)")
        })
    }

    // Older messages can be paged in even when the chat has no rail.
    for _ in 0..<10 {
        guard let load = loadEarlierButton(window.chat),
              let (next, found) = pressAndRead(load, in: app, previous: window) else { break }
        if let found { return (found, questionIndex, next) }
        if sameMessageContent(window, next) { break }
        window = next
    }
    return nil
}

// MARK: - Highlight step
//
// Locating is finished by this point. Highlighting is a separate, best-effort
// step: it borrows the pointer for a single drag, restores the cursor
// immediately, and retries with fresh geometry if the chat moved meanwhile.

func axBoundsForRange(_ element: AXUIElement, _ range: NSRange) -> CGRect? {
    var cfRange = CFRange(location: range.location, length: range.length)
    guard let value = AXValueCreate(.cfRange, &cfRange) else { return nil }
    var output: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(
        element, kAXBoundsForRangeParameterizedAttribute as CFString, value, &output
    ) == .success, let output, CFGetTypeID(output) == AXValueGetTypeID() else { return nil }
    var rect = CGRect.zero
    guard AXValueGetValue(output as! AXValue, .cgRect, &rect) else { return nil }
    return rect
}

func quoteRange(in text: String, quote: String) -> NSRange? {
    let source = text as NSString
    let exact = source.range(of: quote)
    if exact.location != NSNotFound { return exact }
    // Multiline selections and collapsed whitespace: match the words in order.
    let words = quote.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    guard !words.isEmpty else { return nil }
    var start = NSNotFound
    var end = 0
    var cursor = 0
    for word in words {
        let search = NSRange(location: cursor, length: source.length - cursor)
        let hit = source.range(of: word, options: [.caseInsensitive], range: search)
        guard hit.location != NSNotFound else { return nil }
        if start == NSNotFound { start = hit.location }
        cursor = hit.location + hit.length
        end = cursor
    }
    guard start != NSNotFound, end > start else { return nil }
    return NSRange(location: start, length: end - start)
}

func selectionRange(in text: String, quote: String) -> (range: NSRange, exact: Bool)? {
    if let range = quoteRange(in: text, quote: quote) { return (range, true) }
    // A quote split by inline formatting: highlight the longest literal
    // fragment that fits one node. The caller still reports partial.
    for fragment in literalFragments(quote) {
        if let range = quoteRange(in: text, quote: fragment) { return (range, false) }
    }
    let whole = NSRange(location: 0, length: (text as NSString).length)
    return whole.length > 0 ? (whole, false) : nil
}

func dragSelect(_ element: AXUIElement, range: NSRange) -> String {
    guard let bounds = axBoundsForRange(element, range) else { return "" }
    let saved = CGEvent(source: nil)?.location ?? .zero
    let source = CGEventSource(stateID: .hidSystemState)
    let multiline = bounds.height > 30
    let start = CGPoint(x: bounds.minX + 1, y: multiline ? bounds.minY + 3 : bounds.midY)
    let end = CGPoint(x: bounds.maxX - 1, y: multiline ? bounds.maxY - 3 : bounds.midY)
    func post(_ type: CGEventType, _ point: CGPoint) {
        guard let event = CGEvent(mouseEventSource: source, mouseType: type,
                                  mouseCursorPosition: point, mouseButton: .left) else { return }
        event.setIntegerValueField(.mouseEventClickState, value: 1)
        event.post(tap: .cghidEventTap)
    }
    post(.mouseMoved, start)
    post(.leftMouseDown, start)
    usleep(60_000)
    for step in 1...6 {
        let fraction = CGFloat(step) / 6
        post(.leftMouseDragged, CGPoint(x: start.x + (end.x - start.x) * fraction,
                                        y: start.y + (end.y - start.y) * fraction))
        usleep(25_000)
    }
    post(.leftMouseUp, end)
    // Borrow the pointer only for the drag, then put it back where it was.
    CGWarpMouseCursorPosition(saved)
    usleep(250_000)
    return (axString(element, "AXSelectedText") ?? "")
        .trimmingCharacters(in: .whitespacesAndNewlines)
}

func highlightQuote(_ app: AXUIElement, found: FoundText) -> (text: String, exact: Bool) {
    // A fresh read for geometry only. Unlike the locate step this never exits
    // when the active chat changed; highlighting is best-effort.
    func readHighlightWindow() -> WindowSnapshot? {
        let elements = readTree(app)
        guard sourceChatStillActive(elements), let root = findChatRoot(elements) else { return nil }
        let chat = elements[root.subtree]
        return WindowSnapshot(elements: elements, chat: chat, groups: messageGroups(chat),
            viewport: chatViewport(root.element, elements: chat))
    }

    var candidate = found
    for attempt in 0..<5 {
        if attempt > 0 {
            // Streaming or virtualization can move the paragraph after the
            // locate step; re-locate and re-measure before retrying.
            guard let window = readHighlightWindow(),
                  let refreshed = locateQuote(window.groups, anchor: anchor, quote: quote) else { break }
            candidate = refreshed
            if let viewport = window.viewport, !isVisible(candidate.element, in: viewport) {
                _ = axScrollToVisible(candidate.element)
                usleep(180_000)
                if let again = readHighlightWindow(),
                   let newest = locateQuote(again.groups, anchor: anchor, quote: quote) {
                    candidate = newest
                }
            }
        }
        guard let (range, exact) = selectionRange(in: candidate.text, quote: quote) else { break }
        let expected = (candidate.text as NSString).substring(with: range)
        let selected = dragSelect(candidate.element, range: range)
        if !selected.isEmpty && selected.contains(expected) { return (selected, exact) }
    }
    return ("", false)
}

func emit(_ payload: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
          let text = String(data: data, encoding: .utf8) else { return }
    print(text)
}

if CommandLine.arguments.contains("--check") {
    emit(["ok": true, "accessibility": AXIsProcessTrusted(), "platform": "darwin"])
    exit(0)
}

if CommandLine.arguments.contains("--current-title") {
    guard AXIsProcessTrusted() else {
        emit(["ok": false, "error": "Accessibility permission is required to read the active chat."])
        exit(6)
    }
    guard let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first else {
        emit(["ok": false, "error": "Orca is not running."])
        exit(2)
    }
    let app = AXUIElementCreateApplication(running.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 1.5)
    emit(["ok": true, "title": currentChatTitle(readTree(app)) ?? ""])
    exit(0)
}

guard AXIsProcessTrusted() else {
    emit(["ok": false, "error": "Accessibility permission is required to locate source text."])
    exit(6)
}

guard let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first else {
    emit(["ok": false, "error": "Orca is not running."])
    exit(2)
}
let app = AXUIElementCreateApplication(running.processIdentifier)
AXUIElementSetMessagingTimeout(app, 1.5)
guard let initial = readWindow(app) else {
    emit(["ok": false, "error": "Could not find the native chat view."])
    exit(3)
}
guard let (found, messageIndex, matchedWindow) = searchMessages(app, initial: initial) else {
    emit(["ok": false, "error": "Could not find the quoted text in the native chat."])
    exit(4)
}
guard let revealed = revealFoundText(app, initial: matchedWindow, found: found) else {
    emit(["ok": false, "error": "The matching paragraph did not become visible."])
    exit(7)
}

// Locating is complete. Highlighting is a separate best-effort step and never
// turns a successful locate into an error.
let highlighted = highlightQuote(app, found: revealed)
emit([
    "ok": true,
    "selected": highlighted.text,
    "partial": !highlighted.exact,
    "quote": quote,
    "anchor": anchor,
    "question": question,
    "questionIndex": questionIndex,
    "messageIndex": messageIndex,
    "matched": String(revealed.text.prefix(300)),
    "error": highlighted.exact ? "" : "Brought the matching paragraph into view, but could not restore the native selection."
])
