import { describe, expect, it } from 'vitest'
import { definitionsIn, indexOf, linksIn } from './world'

const MOD = { 'go.mod': 'module example.test/shop\n\ngo 1.25\n' }

describe('Go: what a file defines', () => {
  it('functions, types with their fields and methods, interfaces, constants, and a type inside of a function', async () => {
    const index = await indexOf({
      'a.go': `package a

const (
	One = iota
	two
)

var Limit, other = 3, 4

type Client struct {
	*Base
	Name, url string
	Meta struct{ Size int }
}

type Sender interface {
	Send(x int) error
	Base
}

type Names map[string]string

func (c *Client) Send(x int) error { return nil }

func Go[T any](t T) {
	type inner struct{ a int }
}

func init() {}
func init() {}
`
    })
    expect(definitionsIn(index, 'a.go')).toEqual([
      'variable One:4-4', 'variable two:5-5', 'variable Limit:8-8', 'variable other:8-8', 'class Client:10-14', 'interface Sender:16-19', 'type Names:21-21', 'method Client.Send:23-23', 'function Go:25-27',
      'function init:29-29', 'function init~2:30-30', 'field Client.Base:11-11', 'field Client.Name:12-12', 'field Client.url:12-12', 'field Client.Meta:13-13', 'field Client.Meta.Size:13-13', 'method Sender.Send:17-17', 'class Go.inner:26-26', 'field Go.inner.a:26-26'
    ])
    expect(index.definitions.find((d) => d.id === 'a.go#Client.Send')).toMatchObject({ owner: 'a.go#Client', signature: 'func (c *Client) Send(x int) error', isExported: true })
  })
})

describe('Go: which function a call means', () => {
  it('the package in all of its files, an imported one by the name that it has itself, by another name, and a method in another file', async () => {
    const index = await indexOf({
      ...MOD,
      'main.go': 'package main\n\nimport (\n\t"strings"\n\tst "example.test/shop/internal/store"\n\t"example.test/shop/go-money"\n\t"github.com/else/store"\n)\n\nfunc main() {\n\thelp()\n\ts := st.Open()\n\ts.Close()\n\tmoney.Add()\n\tstore.Open()\n\tstrings.Join(nil, "")\n}\n',
      'help.go': 'package main\n\nfunc help() {}\nfunc Join() {}\n',
      'internal/store/a.go': 'package store\n\ntype Store struct{}\n\nfunc Open() *Store { return &Store{} }\n',
      'internal/store/b.go': 'package store\n\nfunc (s *Store) Close() {}\n',
      'go-money/m.go': 'package money\n\nfunc Add() {}\n'
    })
    expect(linksIn(index)).toEqual(['main.go#main calls help.go#help', 'main.go#main calls internal/store/a.go#Open', 'main.go#main calls internal/store/b.go#Store.Close', 'main.go#main calls go-money/m.go#Add'])
  })

  it('a method by the type: a field, an embedded type, an interface, a list, a map, a channel, a type switch, and more than one result', async () => {
    const index = await indexOf({
      ...MOD,
      'a.go': `package a

type Base struct{}
func (b Base) Ping() {}
type Client struct { Base; next *Client; send func() }
func (c *Client) Do() (*Client, error) { return c, nil }
type Doer interface { Do() (*Client, error) }
type Many map[string][]*Client

func run(d Doer, all Many, ch chan Client, x any, c Client) {
	d.Do()
	c.Ping()
	c.next.next.Do()
	c.send()
	for _, list := range all { for _, one := range list { one.Do() } }
	for one := range ch { one.Do() }
	got, err := c.Do()
	if err != nil { return }
	got.Do()
	switch v := x.(type) {
	case *Client:
		v.Do()
	case Doer, Base:
		v.Do()
	}
	x.(Doer).Do()
	func(e Client) { e.Do() }(c)
	new(Client).Do()
	(&Client{next: nil}).Do()
}
`
    })
    expect(linksIn(index, 'calls').map((l) => l.replace('a.go#run calls ', ''))).toEqual([
      'a.go#Doer.Do', 'a.go#Base.Ping', 'a.go#Client.Do', 'a.go#Client.send', 'a.go#Client.Do', 'a.go#Client.Do', 'a.go#Client.Do', 'a.go#Client.Do', 'a.go#Client.Do', 'a.go#run calls? a.go#Client.Do | a.go#Doer.Do'.replace('a.go#run ', 'a.go#run '), 'a.go#Doer.Do', 'a.go#Client.Do', 'a.go#Client.Do', 'a.go#Client.Do'
    ])
    expect(linksIn(index, 'uses')).toContain('a.go#run uses a.go#Client.next')
  })

  it('type parameters, by what is handed over and as they are written', async () => {
    const index = await indexOf({
      ...MOD,
      'a.go': `package a

type Row struct{}
func (r Row) Pick() {}
type Box[T any] struct { in T }
func (b *Box[V]) Get() V { return b.in }
func NewBox[T any](t T) *Box[T] { return &Box[T]{in: t} }
func first[T any](all []T) T { return all[0] }
func each[P interface{ Pick() }](p P) { p.Pick() }
func run() {
	NewBox(Row{}).Get().Pick()
	first([]Row{{}}).Pick()
	var b Box[Row]
	b.in.Pick()
	NewBox[Row](Row{}).Get().Pick()
}
`
    })
    expect(linksIn(index, 'calls').filter((l) => l.startsWith('a.go#run') && l.endsWith('Row.Pick'))).toHaveLength(4)
  })

  it('a local of the name of a function or a package is neither, and `:=` beside an old name keeps that one', async () => {
    const index = await indexOf({ ...MOD, 'a.go': 'package a\n\ntype A struct{}\nfunc (a A) Go() {}\nfunc help() A { return A{} }\nfunc run(help func()) {\n\thelp()\n}\nfunc two() {\n\ta, b := help(), 1\n\tc, a := 2, help()\n\ta.Go()\n\t{ a := 3; a.Go() }\n\t_, _ = b, c\n}\n' })
    expect(linksIn(index, 'calls')).toEqual(['a.go#two calls a.go#help', 'a.go#two calls a.go#help', 'a.go#two calls a.go#A.Go'])
  })

  it('a function that each system has its own of is not sure: it is one of them', async () => {
    const index = await indexOf({ ...MOD, 'open_linux.go': 'package a\n\nfunc open() {}\n', 'open_darwin.go': 'package a\n\nfunc open() {}\n', 'use.go': 'package a\n\nfunc run() { open() }\n' })
    expect(linksIn(index)).toEqual(['use.go#run calls? open_linux.go#open | open_darwin.go#open'])
  })

  it('tests of a package from the inside and from the outside', async () => {
    const index = await indexOf({
      ...MOD,
      'p/p.go': 'package p\n\nfunc Open() {}\nfunc help() {}\n',
      'p/in_test.go': 'package p\n\nfunc TestIn() { help() }\n',
      'p/out_test.go': 'package p_test\n\nimport "example.test/shop/p"\n\nfunc help() {}\nfunc TestOut() { p.Open(); help() }\n'
    })
    expect(linksIn(index)).toEqual(['p/in_test.go#TestIn calls p/p.go#help', 'p/out_test.go#TestOut calls p/p.go#Open', 'p/out_test.go#TestOut calls p/out_test.go#help'])
  })
})
