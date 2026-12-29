import { describe, expect, it } from 'vitest'
import { goesOn, isNested, isSilent, partOf } from '../../src/main/graph/hunkLines'

/** One step into a class. */
const says = (line: string, file: string): string => (isSilent(line, 4) ? 'nothing' : goesOn(line, 4, file) ? 'goes on' : partOf(line, file).part)

describe('what a line one step in says', () => {
  it.each<[string, string, string[]]>([
    ['own', 'a.py', ['url = 1', 'name: str', 'tags: dict[str, int] | None = None', 'a, b = 1, 2', 'dispatch[int] = save', 'end: int', 'total = (', 'def __init__(self):', 'def __new__(cls):']],
    ['method', 'a.py', ['def send(self):', 'async def send(', 'class Inner:', '@cached def x(self): ...', 'def init(self):']],
    ['note', 'a.py', ['@property', '@retry(3)', '@app.route("/x", methods=["GET"])']],
    ['unclear', 'a.py', ['"""Sends it."""', 'Sends: once or twice.', 'This class provides (all) of it.', '- a: b', 'if sys.platform == "linux":', 'register(3)', 'return x']],
    ['nothing', 'a.py', ['# url = 1', ')', ']']],
    ['own', 'a.ts', ['url = 1', "readonly url: string = 'http://x'", 'url?: string', '#count = 0', 'onSend: (x: number) => void', '[key: string]: number', '@Input() name = 1', 'end: number', 'Red,', 'constructor(private a: number) {', 'constructor(']],
    ['method', 'a.ts', ['send() {', 'send(a = 1): void {', 'private static async send<T extends A>(', 'get size(): number {', '*all() {', 'handler = (e: Event): void => {', 'handler = async e => {', 'abstract send(): void;', "@Host('x') onHost(): void {}", '[Symbol.iterator]() {', 'close?(): void']],
    ['unclear', 'a.ts', ['static {', 'handler = (', 'count']],
    ['goes on', 'a.ts', ['const it = 1', 'const on = (): void => {', 'function on(): void {', 'useIt(() => {', 'go(x)', 'return x', 'if (x) {', "| 'b'", '} else {', '}, [it])', 'extends Base {']],
    ['nothing', 'a.ts', ['// url = 1', '/** Sends. */', '* Sends: it = 1', '*/', '}', '})', '},', '{']],
    ['own', 'A.java', ['private int url = 3;', 'int url;', 'private final Map<String, List<String>> names = new HashMap<>();', '@Inject private Foo foo;', 'public Client(int a) {', 'Client() {', 'RED(1),']],
    ['method', 'A.java', ['public int send() {', 'Map<String, Integer> sizes() {', 'public <T extends A> T map(', 'void send();', '@Override public int send() {', 'static class Inner {', 'enum Color {']],
    ['note', 'A.java', ['@Override', '@Column(name = "x")', '@Many({']],
    ['unclear', 'A.java', ['static {', 'public Map<String, Integer>']],
    ['own', 'a.go', ['n int', 'Names []string `json:"names"`']],
    ['method', 'a.go', ['Send(x int) error']],
    ['own', 'a.rb', ['LIMIT = 3', 'attr_reader :url', 'def initialize(url)']],
    ['method', 'a.rb', ['def send', 'def self.all']],
    ['nothing', 'a.rb', ['end']]
  ])('%s in %s', (part, file, lines) => {
    expect(lines.map((line) => [line, says(line, file)])).toEqual(lines.map((line) => [line, part]))
  })

  it('knows a function further in by its words, where a call looks different', () => {
    for (const line of ['private static int send(int a) {', 'List<String> names() {', 'void go(int a,', 'static class More {']) expect(isNested(line, 'A.java'), line).toBe(true)
    for (const line of ['return send(a);', 'return send(', 'new Client(a) {', 'else go(a,', 'int a = go(b,', 'go(a) ;', 'if (a) {', 'int a;']) expect(isNested(line, 'A.java'), line).toBe(false)
    expect([isNested('def go(self):', 'a.py'), isNested('go(self)', 'a.py'), isNested('send() {', 'a.ts')]).toEqual([true, false, false])
  })

  it('is not held up by a line without an end', () => {
    for (const piece of ['a', 'a ', 'a.', '(', 'a(', '[a', '@a ', ', a', '= ', '<', ';', 'end ']) {
      const began = performance.now()
      for (const file of ['a.py', 'a.ts', 'A.java', 'a.rb']) for (const reads of [isNested, says]) reads(piece.repeat(200_000), file)
      expect(performance.now() - began, piece).toBeLessThan(500)
    }
  })
})
