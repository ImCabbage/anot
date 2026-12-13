struct SelectionClipboard {
    private(set) var generation = 0
    private var orcaPID: Int32?
    private var revision: Int?

    mutating func sample(orcaPID: Int32?, revision: Int, mouseDown: Bool) -> Bool {
        if self.orcaPID != orcaPID || self.revision == nil {
            generation += 1
            self.orcaPID = orcaPID
            self.revision = revision
            return false
        }
        guard orcaPID != nil, !mouseDown, self.revision != revision else { return false }
        self.revision = revision
        generation += 1
        return true
    }

    mutating func reset() {
        generation += 1
        orcaPID = nil
        revision = nil
    }
}
