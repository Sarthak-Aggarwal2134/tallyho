// How many tests a change has more than before, by its lines alone: Claude is never asked, and where it cannot be told nothing is said.
import { describe, expect, it } from 'vitest'
import type { DiffHunk } from '@shared/diff'
import { isCountable, testsMore } from '../../src/renderer/src/dashboard/board/story/newTests'

const hunk = (...lines: string[]): DiffHunk => ({ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, head: '', lines })
const count = (file: string, ...lines: string[]): number => testsMore([hunk(...lines)], file)

describe('new tests', () => {
  it.each<[string, string[], number]>([
    ['a.test.ts', ["+  it('a', () => {", "+  test('b', async () => {", "+  it.each([1, 2])('c %s', () => {", '+  it(`d`, () => {', '+describe("x", () => {', "+  // it('no', () => {", "+  exit('x')"], 4],
    ['a.spec.tsx', ["+  it.skip('a', () => {", "+  it.todo('b')", "+  it.only('c', () => {"], 1],
    ['test_a.py', ['+def test_one():', '+    async def test_two(self):', '+def helper():', '+    test_one()', '+# def test_no():'], 2],
    ['a_test.go', ['+func TestOne(t *testing.T) {', '+func FuzzTwo(f *testing.F) {', '+func helper(t *testing.T) {', '+\tt.Run("x", func(t *testing.T) {'], 2],
    ['ATest.java', ['+    @Test', '+    @ParameterizedTest', '+    @TestFactoryHelp', '+    void one() {'], 2],
    ['ATests.cs', ['+    [Fact]', '+    public void One() {}', '+    [Test]', '+    [TestFixture]'], 2],
    ['tests/a.rs', ['+#[test]', '+#[tokio::test]', '+#[derive(Debug)]'], 2],
    ['a_spec.rb', ["+  it 'does' do", '+  def test_one', '+  item "x"'], 2],
    ['ATests.swift', ['+    func testOne() {', '+    @Test func two() {', '+    func helper() {'], 2]
  ])('are known in %s', (file, lines, n) => {
    expect(count(file, ...lines)).toBe(n)
  })

  it('are only what is more than before: one with another name is none, and one that went counts against it', () => {
    expect(count('a.test.ts', "-  it('old name', () => {", "+  it('new name', () => {", "+  it('more', () => {", " it('was there', () => {")).toBe(1)
    expect(count('a.test.ts', "-  it('a', () => {", "-  it('b', () => {")).toBe(-2)
  })

  it('cannot be told in a language that is not known here, and data has none', () => {
    expect(['a.test.ts', 'test_a.py', 'tests/a.json', 'tests/__snapshots__/a.snap', 'tests/data.csv', 'tests/a.lua', 'tests/run'].map(isCountable)).toEqual(['yes', 'yes', 'data', 'data', 'data', 'no', 'no'])
  })
})

describe('no test is made up', () => {
  it('of one that ran nothing before, or that stands in a comment', () => {
    expect(count('a.test.ts', "-  it.skip('a', () => {", "+  it('a', () => {")).toBe(0)
    expect(count('a.test.ts', "-  xit('a', () => {", "+  it('a', () => {", "+  it('b', () => {")).toBe(1)
    expect(count('a.test.ts', '+/*', "+  it('a', () => {", '+*/')).toBe(0)
  })
  it('and one with several marks is one', () => {
    expect(count('A.cs', '+  [TestCase(1)]', '+  [TestCase(2)]', '+  public void A(int a) {}', '+  [TestCase(3)]', '+  public void B(int a) {}')).toBe(2)
    expect(count('A.cs', '   [TestCase(1)]', '+  [TestCase(2)]', '   public void A(int a) {}')).toBe(0)
    expect(count('ATest.php', '+  #[Test]', '+  public function adds() {}', '+  #[Test]', '+  public function testTakes() {}', '+  public function testOther() {}')).toBe(3)
  })
})
