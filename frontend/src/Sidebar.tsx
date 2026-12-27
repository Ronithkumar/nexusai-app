import { useEffect, useState } from 'react'
import { BookOpen, ChevronDown, Ellipsis, History, Keyboard, MessageSquare, PanelLeftClose, Pencil, Plus, Search, Settings2, Trash2, UserRound, X } from 'lucide-react'
import { api, type HistoryPage, type Summary, type User } from './api'
import { IconButton } from './ui'

export type Management = { type: 'rename' | 'delete' | 'actions'; item: Summary }
export type Panel = 'settings' | 'shortcuts' | 'login' | 'register' | 'clear' | Management | { type: 'prompts'; initial: number } | null

interface Props {
  user: User | null; selected?: string; busy: boolean; version: number; panel: (p: Panel) => void
  close: () => void; create: () => void; choose: (id: string) => void; error: (err: unknown) => void
  search: boolean; toggleSearch: (open: boolean) => void
}

export function Sidebar({ user, selected, busy, version, panel, close, create, choose, error, search, toggleSearch }: Props) {
  const [query, setQuery] = useState('')
  const [expanded, expand] = useState(true)
  const [history, setHistory] = useState<HistoryPage>({ conversations: [], nextCursor: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [menu, setMenu] = useState<string>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => { setCursor(null) }, [query, version, user?.id])
  useEffect(() => {
    if (!user) return
    const controller = new AbortController()
    setLoading(true)
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: query })
      if (cursor) params.set('cursor', cursor)
      try {
        const page = await api<HistoryPage>('/conversations?' + params, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        setFailed(false)
        setHistory(old => cursor ? { ...page, conversations: [...old.conversations, ...page.conversations] } : page)
      } catch (e) {
        if (!controller.signal.aborted) { setFailed(true); error(e) }
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }, query ? 200 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [user?.id, query, version, cursor, retry, error])

  function exitSearch() { setQuery(''); toggleSearch(false) }

  return <>
    <div className="brand">
      <img width="33" height="33" src="/nexus.svg" alt="" />NexusAI
      <IconButton label="Collapse sidebar" icon={PanelLeftClose} onClick={close} className="ml-auto" />
    </div>
    <nav aria-label="Workspace">
      <button className="new-chat primary" onClick={() => { exitSearch(); create() }} disabled={busy}><Plus size={19} />New chat<kbd>Ctrl ⇧ O</kbd></button>
      {search && user ?
        <div className="search-box">
          <Search size={17}/><input autoFocus value={query} maxLength={120} placeholder="Search chats" aria-label="Search chats"
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); exitSearch() } }}
            onChange={e => { setQuery(e.target.value); expand(true) }} />
          <IconButton icon={X} label="Close search" onClick={exitSearch} />
        </div> :
        <button onClick={() => user ? toggleSearch(true) : panel('login')}><Search />Search chats<kbd>Ctrl K</kbd></button>}
      <button onClick={() => panel({ type: 'prompts', initial: 0 })}><BookOpen />Prompt library</button>
    </nav>
    <div className="history">
      <button className="history-heading" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {query ? 'Search results' : 'Recent chats'}<ChevronDown size={15} className={expanded ? '' : '-rotate-90'} />
      </button>
      {expanded && <div className="history-scroll">
        {user && history.conversations.map(item => <div key={item.id} className={'chat-row ' + (selected === item.id ? 'current' : '')}>
          <button className="chat-name" disabled={busy} onClick={() => choose(item.id)} aria-current={selected === item.id ? 'page' : undefined}>
            <MessageSquare size={16}/><span className="truncate">{item.title}</span>
          </button>
          <button className="more" disabled={busy} aria-label={'More options for ' + item.title} onClick={() => { setMenu(item.id); panel({ type: 'actions', item }) }}
            onBlur={() => setMenu(undefined)} aria-expanded={menu === item.id}><Ellipsis size={17}/></button>
        </div>)}
        {loading && <p className="quiet" role="status">Loading chats…</p>}
        {failed && !loading && <button className="quiet text-link" onClick={() => { setCursor(null); setRetry(retry + 1) }}>Retry loading chats</button>}
        {!loading && !failed && (!user || !history.conversations.length) &&
          <div className="empty-history"><History size={23} />
            {query ? <p>No chats found. Try a different search.</p> : user ? <p>Your conversations will appear here.</p> :
              <p><button className="text-link" onClick={() => panel('login')}>Sign in</button> to save and revisit your conversations.</p>}
          </div>}
        {user && history.nextCursor && !loading && !failed && <button className="quiet text-link" onClick={() => setCursor(history.nextCursor)}>Load more chats</button>}
      </div>}
    </div>
    <div className="sidebar-bottom">
      <button onClick={() => panel('shortcuts')}><Keyboard />Keyboard shortcuts</button>
      <button onClick={() => panel('settings')} disabled={busy}><Settings2 />Settings</button>
      <button className="profile" onClick={() => panel(user ? 'settings' : 'login')} disabled={busy}>
        <span className="avatar">{user ? Array.from(user.name)[0].toUpperCase() : <UserRound size={18}/>}</span>
        <span className="min-w-0 text-left">
          <strong className="block truncate font-semibold">{user?.name ?? 'Guest'}</strong>
          <small className="block truncate">{user?.email ?? 'Not signed in'}</small>
        </span>
        <Ellipsis className="ml-auto shrink-0" />
      </button>
    </div>
  </>
}

export function Actions({ item, panel }: { item: Summary; panel: Props['panel'] }) {
  return <div className="fields">
    <button className="secondary" onClick={() => panel({ type: 'rename', item })}><Pencil size={16} />Rename chat</button>
    <button className="secondary danger" onClick={() => panel({ type: 'delete', item })}><Trash2 size={16} />Delete chat</button>
  </div>
}
