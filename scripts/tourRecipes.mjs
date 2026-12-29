// How each picture of tour-pictures.mjs comes about: the address of the preview, what is pressed there, and which part of the window is taken. A new entry of
// the guide has its recipe here, under its id. `does` may give the part (`clip`), from the place of something on the page.

const quiet = 'meetings=off'
/** So much of the window around the top left corner of something, a little inside of it. */
const from = async (it, what, width, height, [dx, dy] = [16, 16]) => {
  const { x, y } = await it.boxOf(what)
  return { x: Math.max(0, x - dx), y: Math.max(0, y - dy), width, height }
}
/** The page of the one ticket at one of its tabs, with the terminal folded. */
const onTab = (tab) => async (it) => {
  await it.ui(`s.setTab('${tab}'); useUi.setState({ terminalCollapsed: true })`)
  await it.wait(900)
}

/** The page of the one ticket alone, as in a window of its own, so that all of its width is on the picture. */
const page = 'popout=SHOP-236&face=ticket'
const onPage = (width, height, does) => ({ query: `way=done&${page}&${quiet}`, ready: '.dashboard', window: [width, height], does })

/** The tour: one ticket, from the first message to done (preview/demoWay.ts). */
const WAY = {
  'way-list': {
    query: `way=asks&${quiet}`,
    does: async (it) => {
      await it.maybe('.folders-offer-cross')
      await it.ui(`useUi.setState({ listWidth: 398 })`)
      return { x: 0, y: 34, width: 440, height: 275 }
    }
  },
  'way-same': {
    query: `way=open&${quiet}`,
    does: async (it) => {
      await it.wait(3500)
      return from(it, '[aria-modal="true"]', 640, 400, [80, 20])
    }
  },
  'way-start': {
    query: `way=open&${quiet}`,
    does: async (it) => {
      await it.wait(3500)
      await it.click('=Later')
      await it.click('[data-tour="start"]')
      // The window of Start alone, from edge to edge: it is also shown small, on "Your first ticket". Wider than the app has it, so that all
      // three answers are on a picture of 16 to 10.
      await it.js(`Object.assign(document.querySelector('[aria-modal="true"]').style, { width: '640px', maxWidth: '640px' })`)
      return from(it, '[aria-modal="true"]', 640, 400, [0, 0])
    }
  },
  'way-claude': { query: `way=asks&${quiet}`, window: [930, 640], does: async (it) => (await it.maybe('.folders-offer-cross'), { x: 36, y: 170, width: 720, height: 450 }) },
  'way-lines': onPage(800, 1300, async (it) => (await onTab('changes')(it), await it.need('~findCard.test.ts'), from(it, '[data-tour="tab-agents"]', 784, 490, [16, 6]))),
  // The two lanes alone, with their ends: the whole board cannot be read at the size of a card.
  'way-board': {
    query: `way=done&popout=SHOP-236&page=board&${quiet}`,
    ready: '.tale',
    window: [920, 800],
    does: async (it) => {
      const r = await it.boxAll('.fork-side, .fork-who, .fork-lane .tale-press')
      await it.only('.fork-lane', '.fork-lines')
      const width = r.width + 14
      return { x: r.x - 4, y: r.y + r.height / 2 - width / 3.2, width, height: width / 1.6 }
    }
  },
  'way-tested': onPage(720, 1300, async (it) => (await onTab('testing')(it), from(it, '[data-tour="tab-agents"]', 704, 440, [16, 6]))),
  'way-done': onPage(720, 1300, async (it) => {
    await it.click('^Slack thread')
    await it.type('.slack-reply textarea', 'Found it: cards from the shop have its number in front. All five refunds go out now.')
    return { x: 0, y: 40, width: 720, height: 450 }
  })
}


/** The small picture of an entry of the guide is 16 to 9. It is shown 352 px wide, so little more than that is taken of the window. */
const clipAt = (x, y, width, [w, h]) => {
  const height = (width * 9) / 16
  return { x: Math.max(0, Math.min(x, w - width)), y: Math.max(0, Math.min(y, h - height)), width, height }
}
/** Around something: \`x\` and \`y\` say where it begins in the picture, or with null it is in the middle. */
const near = async (it, what, width = 440, { x = null, y = null, window = [1280, 800] } = {}) => {
  const r = await it.boxOf(what)
  return clipAt(x === null ? r.x + r.width / 2 - width / 2 : r.x - x, y === null ? r.y + r.height / 2 - (width * 9) / 32 : r.y - y, width, window)
}
/** A ticket of the preview, with its page or one of its tabs. */
const open = async (it, ticket, tab, fold = true) => {
  await it.ui(`s.select('${ticket}')`)
  if (tab) await it.ui(`s.setTab('${tab}')`)
  if (fold) await it.ui(`useUi.setState({ terminalCollapsed: true })`)
  await it.wait(900)
}
const at = (query, does, more = {}) => ({ query: `${query}${query ? '&' : ''}${quiet}`, does, ...more })
const view = (name) => async (it) => it.ui(`s.setView('${name}')`)
const list = (it) => it.ui(`useUi.setState({ listWidth: 380 })`)

/** The guide: one small picture for each entry that shows more than its words. */
const GUIDE = {
  images: at('', async (it) => near(it, '[data-tour="attach"]', 440)),
  tickets: at('', async (it) => (await list(it), { x: 0, y: 34, width: 440, height: 247.5 })),
  // It is the last part of the list.
  todo: at('', async (it) => {
    await list(it)
    const heading = `[...document.querySelectorAll('aside h3')].find((h) => h.textContent.startsWith('To do'))`
    await it.js(`${heading}.scrollIntoView({ block: 'start' })`)
    const y = await it.js(`${heading}.getBoundingClientRect().y`)
    return { x: 40, y: y - 20, width: 440, height: 247.5 }
  }),
  search: at('', async (it) => {
    await it.type('[data-tour="search"] input', 'checkout')
    return near(it, '[data-tour="search"]', 620, { y: 8 })
  }),
  'ticket-card': at('', async (it) => {
    await list(it)
    await it.hover('.ticket-row')
    await it.wait(900)
    return near(it, '.card-message', 560, { x: 60, y: 90 })
  }),
  folders: at('', async (it) => {
    await list(it)
    await it.ui(`s.setListView('folders')`)
    return { x: 40, y: 40, width: 420, height: 236.25 }
  }),
  'own-folders': at('folders=1', async (it) => {
    await it.rightClick('.ticket-row')
    await it.click('^Move to folder')
    return near(it, '[aria-modal="true"]', 520, { y: 20 })
  }),
  'folder-page': at('folderpage=12', async (it) => (await it.wait(1500), near(it, '~Your tickets', 560, { x: 24, y: 120 }))),
  joined: at('joined=1', async (it) => {
    await list(it)
    await it.click('[data-tour="joined"]')
    return near(it, '[data-tour="joined"]', 400, { x: 300, y: 50 })
  }),
  'create-jira': at('', async (it) => {
    await it.ui(`s.select(Object.values(s.tickets).find((t) => t.key === 'SLACK-2').id)`)
    await it.click('=Start')
    await it.click('^Create a Jira ticket first')
    await it.need('=Put the message in')
    await it.wait(4500)
    return near(it, '[aria-modal="true"]', 560, { y: 4 })
  }),
  'slack-groups': at('groups=1', async (it) => {
    await list(it)
    await it.ui(`document.querySelector('section[aria-label="To your Slack groups"]').scrollIntoView({ block: 'center' })`)
    await it.wait(600)
    return near(it, 'section[aria-label="To your Slack groups"]', 440, { x: 30, y: 24 })
  }),
  matches: at('matches=1', async (it) => (await it.wait(3000), near(it, '[aria-modal="true"]', 560, { y: 4 }))),
  'list-keys': at('', async (it) => {
    await list(it)
    await it.ui(`useUi.setState({ terminalCollapsed: true })`)
    await it.js(`document.querySelector('.ticket-main').focus()`)
    await it.key('ArrowDown')
    return near(it, ':focus', 420, { x: 40, y: 80 })
  }),
  'new-start': at('way=open', async (it) => {
    await it.wait(3000)
    await it.click('=Later')
    return near(it, '[data-tour="start"]', 560, { x: 500, y: 90 })
  }),
  'new-ticket': at('', async (it) => {
    await it.click('[data-tour="new"]')
    return near(it, '[aria-modal="true"]', 560, { y: 0 })
  }),
  terminal: at('', async (it) => near(it, '[data-tour="terminal"]', 460, { x: 0, y: 0 })),
  plan: at('plan=1', async (it) => (await open(it, 'TD-3', 'plan'), near(it, '[data-tour="tab-plan"]', 560, { x: 110, y: 10 }))),
  columns: at('', async (it) => {
    await it.ui(`s.openBeside('APP-57')`)
    await it.wait(1500)
    // Where the two meet: the whole of both is too small to read.
    return { x: 520, y: 40, width: 600, height: 337.5 }
  }),
  'branch-form': at('branches=1', async (it) => {
    await open(it, 'ABC-9')
    await it.click('[data-tour="start"]')
    await it.wait(900)
    // The name of the branch with the line under it.
    return near(it, '[aria-modal="true"] label.field input', 480, { x: 16, y: 56 })
  }),
  model: at('', async (it) => {
    await it.click('[data-tour="model"] button')
    return near(it, '[data-tour="model"]', 440, { y: 20 })
  }),
  'ticket-window': at('popout=SHOP-214&face=ticket', async () => ({ x: 0, y: 0, width: 800, height: 450 }), { ready: '.dashboard', window: [800, 620] }),
  'take-over': at('', async (it) => {
    await it.click('[data-tour="new"]')
    await it.click('^From a Claude Code session')
    await it.js(`document.querySelectorAll('[aria-modal="true"], [aria-modal="true"] *').forEach((e) => (e.scrollTop = 0))`)
    return near(it, '[aria-modal="true"]', 560, { y: 8, window: [1280, 1100] })
  }, { window: [1280, 1100] }),
  'session-loads': at('', async (it) => {
    await view('settings')(it)
    await it.wait(500)
    await it.js(`document.querySelector('[data-tour="session-loads"]').scrollIntoView({ block: 'center' })`)
    return near(it, '[data-tour="session-loads"]', 560, { x: 8, y: 12, window: [600, 1000] })
  }, { window: [600, 1000] }),
  skills: at('', async (it) => {
    await view('settings')(it)
    await it.js(`document.querySelector('[data-tour="skills"]').scrollIntoView({ block: 'center' })`)
    return near(it, '[data-tour="skills"]', 560, { x: 8, y: 12, window: [600, 900] })
  }, { window: [600, 900] }),
  restore: at('folder=listed', async (it) => {
    // Its session was asked for again, and the folder was not there.
    await it.ui(`s.select('SHOP-198')`)
    await it.js(`import('/src/tickets/startTicket.ts').then((m) => m.resumeTicket('SHOP-198'))`)
    await it.wait(2000)
    return near(it, '~Restore and resume', 620, { x: 130, y: 250 })
  }),
  'done-folder': at('', async (it) => {
    await open(it, 'SHOP-198')
    // The one on the page: the list has such a button on a row too.
    // Those on the page: the list has such buttons on a row too. It has a clean-up command, so it asks first.
    for (const word of ['Mark done', 'Stop and mark done', 'Remove']) {
      await it.js(`[...document.querySelectorAll('${word === 'Stop and mark done' ? '' : 'main '}button')].find((b) => b.textContent.trim() === '${word}').click()`)
      await it.wait(1500)
    }
    await it.wait(1500)
    return near(it, '.head-lines', 500, { x: 8, y: 80, window: [520, 900] })
  }, { window: [520, 900] }),
  port: at('', async (it) => near(it, '[data-tour="port"]', 400)),
  questions: at('questions=1', async (it) => (await view('questions')(it), near(it, '~Waiting for you', 560, { x: 20, y: 12 }))),
  alerts: at('questions=1', async (it) => (await list(it), { x: 0, y: 150, width: 440, height: 247.5 })),
  changes: at('', async (it) => (await open(it, 'SHOP-214', 'changes'), await it.wait(900), near(it, '.diff', 460, { x: 0, y: 75 }))),
  // The lane of now with its first end: two lanes are too small here.
  people: at('way=done&people=list', async (it) => (await open(it, 'SHOP-236', 'changes'), await it.click('=Open the list'), await it.wait(400), near(it, '.people-row', 560, { x: 14, y: 78 }))),
  board: at(
    'way=done&popout=SHOP-236&page=board',
    async (it) => {
      const r = await it.boxAll('.fork-lane.is-now .fork-side, .fork-lane.is-now .tale-press:not(.is-end), .fork-lane.is-now .is-0 .tale-press')
      await it.only('.fork-lane.is-now', '.fork-lines')
      const width = r.width + 24
      return { x: r.x - 12, y: r.y + r.height / 2 - (width * 9) / 32, width, height: (width * 9) / 16 }
    },
    { ready: '.tale', window: [920, 800] }
  ),
  testing: at('testing=failing', async (it) => (await open(it, 'SHOP-198', 'testing'), near(it, '~Failing', 640, { x: 16, y: 44 }))),
  // The line with what the app saw, and what Claude says against it.
  saw: at('way=done&popout=SHOP-236&face=ticket', async (it) => (await onTab('testing')(it), near(it, '~What the app saw', 520, { x: 12, y: 72, window: [560, 900] })), { ready: '.dashboard', window: [560, 900] }),
  why: at('', async (it) => (await open(it, 'SHOP-214', 'why'), near(it, '~One short hiccup', 640, { x: 24, y: 24 }))),
  'why-chat': at('', async (it) => (await open(it, 'SHOP-214', 'why'), await it.wait(900), near(it, '[data-tour="own-side"]', 440, { x: 20 }))),
  agents: at('', async (it) => (await open(it, 'SHOP-214', 'agents'), await it.wait(2500), near(it, '.react-flow', 560))),
  exploration: at('', async (it) => (await open(it, 'SHOP-198', 'exploration'), near(it, '[data-tour="tab-exploration"]', 480, { x: 180, y: 8 }))),
  'graph-window': at('popout=SHOP-214&page=graph', async () => ({ x: 0, y: 0, width: 720, height: 405 }), { ready: '#root button', window: [720, 600] }),
  'same-file': at('', async (it) => (await open(it, 'SHOP-214'), near(it, '[data-tour="same-file"]', 520, { x: 12 }))),
  'head-lines': at('', async (it) => (await open(it, 'SHOP-198', undefined, false), await it.click('^1 more'), near(it, '[data-tour="head-lines"]', 520, { x: 12, y: 12 }))),
  'pull-review': at('pull=read', async (it) => (await open(it, 'SHOP-214', 'changes'), await it.click('=Pull request'), await it.wait(900), near(it, '.diff', 520, { x: 0, y: 60 }))),
  memory: at('', async (it) => (await it.click('[data-tour="memory"]'), near(it, '[data-tour="memory"]', 440, { y: 12 }))),
  usage: at('', async (it) => (await it.click('[data-tour="usage"]'), near(it, '.usage-card', 440, { x: 60, y: 12 }))),
  'app-usage': at('', async (it) => (await it.click('[data-tour="usage"]'), near(it, '.usage-app', 440, { x: 60, y: 8 }))),
  'check-model': at('model=sonnet', async (it) => (await it.ui(`s.select('watcher')`), near(it, '.watcher-model', (await it.boxOf('.watcher-model')).width + 32, { x: 16, y: 80 }))),
  meetings: { query: 'meetings=day', does: async (it) => near(it, '[data-tour="meetings"]', 560, { x: 8, y: 40 }) },
  settings: at('', async (it) => (await view('settings')(it), near(it, '~What changes how', 640, { x: 16, y: 50, window: [720, 900] })), { window: [720, 900] }),
  layouts: at('', async (it) => near(it, '[data-tour="layouts"]', 360, { y: 8 })),
  fonts: at('', async (it) => {
    await view('settings')(it)
    await it.js(`document.querySelector('[data-tour="fonts"]').scrollIntoView({ block: 'center' })`)
    return near(it, '[data-tour="fonts"]', 560, { x: 12 })
  }),
  sidebar: at('', async (it) => {
    await it.ui(`s.setSidebarHidden(true)`)
    await it.ui(`s.setSidebarPeek(true)`)
    return { x: 0, y: 0, width: 560, height: 315 }
  }),
  setup: at('empty=1&setup=claude', async (it) => near(it, '.setup-check', 480, { y: 8 }), { ready: '.setup-check' }),
  conversation: at('', async (it) => (await open(it, 'SLACK-4'), await it.maybe('^Slack thread'), await it.wait(600), near(it, '[data-tour="conversation"]', 480, { x: 12, y: 8 }))),
  'slack-reply': at('', async (it) => {
    await open(it, 'SLACK-4')
    await it.maybe('^Slack thread')
    await it.type('.slack-reply textarea', 'On it, back in ten minutes.')
    await it.js(`document.querySelector('.slack-reply').scrollIntoView({ block: 'end' })`)
    return near(it, '[data-tour="slack-reply"]', 640, { x: 16 })
  }),
  'left-out': at('', async (it) => {
    await list(it)
    // A direct message: what an app writes there is not always marked as one.
    await it.rightClick('~Elin Strand')
    return near(it, '~Leave out messages from', 440)
  }),
  'jira-status': at('', async (it) => (await it.click('[data-tour="jira-status"]'), await it.wait(3000), await it.click('[data-tour="jira-status"]'), near(it, '[data-tour="jira-status"]', 440, { y: 12 })))
}

/** The pictures of the README and the manual: the whole app and the whole board, and each step of the way as the tour shows it. */
// The list and the board stand whole here, and not as the small cut that the tour has of them.
const STEPS = Object.fromEntries(Object.entries(WAY).filter(([id]) => id !== 'way-list' && id !== 'way-board'))
const whole = async () => ({ x: 0, y: 0, width: 1280, height: 800 })
const DOCS = {
  ...Object.fromEntries(Object.entries(STEPS).map(([id, recipe]) => [id.replace('way-', 'doc-'), recipe])),
  'doc-list': at('way=asks', async (it) => (await it.maybe('.folders-offer-cross'), whole())),
  'doc-board': { query: `way=done&popout=SHOP-236&page=board&${quiet}`, ready: '.tale', window: [1000, 700] },
  // Cut close: they stand small, two in a row, in the README.
  'doc-people': at('way=done&people=list', async (it) => (await open(it, 'SHOP-236', 'changes'), await it.click('=Open the list'), await it.wait(400), near(it, '.people-row', 720, { x: 20, y: 84 }))),
  'doc-beside': at('', async (it) => (await it.ui(`s.openBeside('APP-57')`), await it.wait(1500), near(it, '.column', 900, { x: 12, y: 12 }))),
  'doc-search': at('', async (it) => (await it.type('[data-tour="search"] input', 'checkout'), whole())),
  'doc-columns': at('', async (it) => (await it.ui(`s.openBeside('APP-57')`), await it.wait(1500), whole())),
  'doc-side': at('', async (it) => (await it.click('=Side by side'), await it.wait(1000), whole()), { theme: 'dark' }),
  'doc-themes': at('', async (it) => {
    await view('settings')(it)
    await it.js(`document.querySelector('[data-tour="themes"]').scrollIntoView({ block: 'start' })`)
    return whole()
  })
}

export const RECIPES = { ...WAY, ...GUIDE, ...DOCS }
