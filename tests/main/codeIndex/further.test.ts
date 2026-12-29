import { describe, expect, it } from 'vitest'
import { definitionsIn, indexOf, linksIn } from './world'

describe('the further languages', () => {
  it('Java: a package in several folders, an import, a field, this, super and what is only named alike', async () => {
    const index = await indexOf({
      'main/shop/Client.java': 'package shop;\nimport other.Far;\npublic class Client extends Base {\n  private Row row;\n  static final int MAX = 3;\n  public Client(int a) { super(a); }\n  public Client(String a) { this(1); }\n  public void send() { close(); this.row.pick(); run(); new Far().go(); }\n  public void run() { x().pick(); }\n}\n',
      'main/shop/Base.java': 'package shop;\npublic class Base { protected void close() {} }\n',
      'test/shop/Row.java': 'package shop;\ninterface Row { void pick(); }\n',
      'main/other/Far.java': 'package other;\npublic class Far { public void go() {} }\n'
    })
    expect(definitionsIn(index, 'main/shop/Client.java')).toEqual(['class Client:3-10', 'field Client.row:4-4', 'field Client.MAX:5-5', 'constructor Client.Client:6-6', 'constructor Client.Client~2:7-7', 'method Client.send:8-8', 'method Client.run:9-9'])
    expect(linksIn(index).filter((l) => l.startsWith('main/shop/Client.java'))).toEqual(expect.arrayContaining([
      'main/shop/Client.java#Client extends main/shop/Base.java#Base', 'main/shop/Client.java#Client.send calls test/shop/Row.java#Row.pick', 'main/shop/Client.java#Client.send calls main/other/Far.java#Far', 'main/shop/Client.java#Client.send calls main/other/Far.java#Far.go',
      'main/shop/Client.java#Client.run calls? test/shop/Row.java#Row.pick', 'main/shop/Client.java#Client.send calls main/shop/Base.java#Base.close', 'main/shop/Client.java#Client.send calls main/shop/Client.java#Client.run'
    ]))
  })

  it('overloads are a definition each: a call is of the one that takes as many, and unsure when more than one does', async () => {
    const index = await indexOf({
      'A.java': 'class Base {\n  void put(boolean a) {}\n  void end(int a) {}\n}\nclass A extends Base {\n  void put(int a) {}\n  void put(String a) {}\n  void put(int a, String... b) {}\n  void end(int a) {}\n  void go() { put(1); put(1, "a", "b"); end(1); }\n}\n',
      'B.cs': 'class B {\n  void Put(int a) {}\n  void Put(int a, string b, int c = 1) {}\n  void Go() { Put(1); Put(1, "a"); this.Put(1, "a", 2); }\n}\n',
      'c.cpp': 'class C {\n  void put(int a);\n  void put(const char* a);\n  void put();\n  void go();\n};\nvoid C::put(const char* text) {}\nvoid C::put(int) {}\nvoid C::go() { put(1); put(); }\n'
    })
    expect(definitionsIn(index, 'c.cpp')).toEqual(['class C:1-6', 'method C.put:2-2', 'method C.put~2:3-3', 'method C.put~3:4-4', 'method C.go:5-5'])
    const calls = (file: string): string[] => linksIn(index, 'calls').filter((l) => l.startsWith(file)).map((l) => l.replace(/^\S+ /, '').replaceAll(`${file}#`, ''))
    expect(calls('A.java')).toEqual(['calls? A.put | A.put~2 | A.put~3 | Base.put', 'calls A.put~3', 'calls A.end'])
    expect(calls('B.cs')).toEqual(['calls B.Put~2', 'calls B.Put'])
    expect(calls('c.cpp')).toEqual(['calls? C.put | C.put~2', 'calls C.put~3'])
  })

  it('C#: namespaces', async () => {
    const index = await indexOf({
      'A.cs': 'using Far.Away;\nnamespace Shop.Orders;\npublic class A : IA {\n  private readonly Row _row;\n  public void Send(Row given) { _row.Pick(); given.Pick(); this.Close(); Close(); new Money(); }\n  void Close() {}\n}\n',
      'Row.cs': 'namespace Shop { public class Row { public void Pick() {} } }\n',
      'Money.cs': 'namespace Far.Away { public class Money {} }\n',
      'Other.cs': 'namespace Else { public class Row {} public class Money {} }\n'
    })
    expect(linksIn(index, 'calls').sort()).toEqual(['A.cs#A.Send calls A.cs#A.Close', 'A.cs#A.Send calls Money.cs#Far.Away.Money', 'A.cs#A.Send calls Row.cs#Shop.Row.Pick', 'A.cs#A.Send calls? Else'].filter((l) => !l.endsWith('Else')))
  })

  it('Rust: methods beside their type, paths, and a module with its own names', async () => {
    const index = await indexOf({
      'src/a.rs': 'use crate::b::{make, Row as Line};\npub struct Client { row: Line }\nimpl Client {\n  pub fn new() -> Client { Client { row: make() } }\n  pub fn send(&self) { self.close(); self.row.pick(); }\n  fn close(&self) {}\n}\nfn run() { Client::new(); make(); }\nmod tests {\n  fn help() {}\n  fn one() { help(); }\n}\n',
      'src/b.rs': 'pub struct Row;\nimpl Row { pub fn pick(&self) {} }\npub fn make() -> Row { Row }\nfn help() {}\n'
    })
    expect(linksIn(index, 'calls')).toEqual(expect.arrayContaining([
      'src/a.rs#Client.send calls src/a.rs#Client.close', 'src/a.rs#Client.send calls src/b.rs#Row.pick', 'src/a.rs#run calls src/a.rs#Client.new', 'src/a.rs#run calls src/b.rs#make', 'src/a.rs#tests.one calls src/a.rs#tests.help'
    ]))
    expect(index.definitions.find((d) => d.id === 'src/b.rs#Row.pick')).toMatchObject({ owner: 'src/b.rs#Row', kind: 'method' })
  })

  it('two functions of one name beside each other: nobody can say which, so it is not sure', async () => {
    const index = await indexOf({ 'a.rs': '#[cfg(unix)]\nfn size() {}\n#[cfg(windows)]\nfn size() {}\nfn run() { size(); }\n', 'b.cpp': 'void put(int a) {}\nvoid put(char a) {}\nvoid go() { put(1); }\n' })
    expect(linksIn(index)).toEqual(['a.rs#run calls? a.rs#size | a.rs#size~2', 'b.cpp#go calls? b.cpp#put | b.cpp#put~2'])
  })

  it('Ruby and PHP', async () => {
    const index = await indexOf({
      'a.rb': 'require_relative "lib/b"\nclass A < B\n  def initialize; @row = Row.new; end\n  def send_all(x)\n    close(1)\n    @row.pick\n    helper(2)\n    x.pick\n  end\n  def helper(n); end\nend\n',
      'lib/b.rb': 'class B\n  def close(n); end\nend\nclass Row\n  def pick; end\nend\n',
      'src/A.php': '<?php\nnamespace Shop;\nuse Far\\Money as Cash;\nclass A {\n  public function __construct(private Row $row) {}\n  public function send(Cash $m) { $m->pay(); $this->close(); self::make(); }\n  function close() {}\n  static function make() { return new Row(); }\n}\n',
      'src/Row.php': '<?php\nnamespace Shop;\nclass Row {}\n',
      'src/Money.php': '<?php\nnamespace Far;\nclass Money { function pay() {} }\n'
    })
    expect(linksIn(index).filter((l) => l.startsWith('a.rb'))).toEqual(expect.arrayContaining(['a.rb#A extends lib/b.rb#B', 'a.rb#A.send_all calls lib/b.rb#B.close', 'a.rb#A.send_all calls lib/b.rb#Row.pick', 'a.rb#A.send_all calls a.rb#A.helper', 'a.rb#A.send_all calls? lib/b.rb#Row.pick']))
    expect(linksIn(index, 'calls').filter((l) => l.startsWith('src/'))).toEqual(['src/A.php#A.send calls src/Money.php#Money.pay', 'src/A.php#A.send calls src/A.php#A.close', 'src/A.php#A.send calls src/A.php#A.make', 'src/A.php#A.make calls src/Row.php#Row'])
  })

  it('C and C++: what a header names stands in the file beside it, and a body outside of its class', async () => {
    const index = await indexOf({
      'inc/row.h': 'class Row {\npublic:\n  void pick();\n  int size;\n};\nint count(Row* r);\n',
      'inc/row.cpp': '#include "row.h"\nvoid Row::pick() {}\nint count(Row* r) { r->pick(); return 1; }\n',
      'main.cpp': '#include "inc/row.h"\n#include <vector>\nstatic void help() {}\nint main() { Row r; r.pick(); help(); count(&r); lost(); }\n',
      'far.c': 'void lost(void) {}\n'
    })
    expect(linksIn(index, 'calls')).toEqual(expect.arrayContaining(['main.cpp#main calls main.cpp#help', 'main.cpp#main calls inc/row.cpp#count', 'main.cpp#main calls? far.c#lost']))
    expect(linksIn(index, 'calls').filter((l) => l.startsWith('main.cpp#main calls') && l.includes('Row.pick'))).toHaveLength(1)
    expect(linksIn(index, 'imports')).toEqual(['inc/row.cpp imports inc/row.h', 'main.cpp imports inc/row.h'])
  })

  it('shell', async () => {
    const index = await indexOf({ 'run.sh': '#!/bin/bash\nsource "$(dirname "$0")/lib/log.sh"\nmain() { log "x"; }\nmain\ngrep x y\n', 'lib/log.sh': 'log() { echo "$1"; }\ngrep2() { :; }\n' })
    expect(linksIn(index, 'calls', 'imports')).toEqual(['run.sh#main calls lib/log.sh#log', 'run.sh calls run.sh#main', 'run.sh imports lib/log.sh'])
  })

  it('a language without rules: its words are known, and the answer says that nobody checked them', async () => {
    const index = await indexOf({ 'a.go': 'package a\n\nfunc NightlySync() {}\n', 'notes.kt': 'fun x() { NightlySync() }\n' })
    expect(index.unread).toEqual([{ file: 'notes.kt', why: 'language' }])
    expect(index.words['NightlySync']).toEqual(['notes.kt'])
  })
})
