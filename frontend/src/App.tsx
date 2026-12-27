import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Menu, Moon, PanelLeftOpen, SquarePen, Sun, X } from 'lucide-react'
import { api, ApiError, bindWorkspace, describe, type Catalog, type Theme, type User } from './api'
import { Auth, Settings } from './Account'
import { Dialog, IconButton, ModelPicker } from './ui'
import { Sidebar, Actions, type Panel } from './Sidebar'
import { Workspace } from './Workspace'
import { Prompts } from './Prompts'
import { useChat } from './useChat'

const compact = window.matchMedia('(max-width: 800px)')
const shortcuts = [
  ['New chat', 'Ctrl Shift O'], ['Search chats', 'Ctrl K'], ['Focus composer', 'Ctrl /'],
  ['Send message', 'Enter'], ['Insert new line', 'Shift Enter'], ['Stop response or close dialog', 'Esc']
]
const emptyCatalog: Catalog = { models: [], defaultModel: null, configured: false }
const sessionChange = 'nexus-session-change'
const notifyTabs = () => localStorage.setItem(sessionChange, String(Date.now()))
const storedModel = () => localStorage.getItem('guest-model') ?? ''
function preferred(catalog: Catalog, user: User | null) {
  const preference = user ? user.defaultModel : storedModel()
  return catalog.models.some(m => m.id === preference) ? preference! : catalog.defaultModel ?? ''
}

export function App() {
  const [mobile, setMobile] = useState(compact.matches)
  const [expanded, expand] = useState(!compact.matches)
  const [search, toggleSearch] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [theme, setTheme] = useState<Theme>(() => localStorage.getItem('theme') === 'dark' ? 'dark' : 'light')
  const [catalog, setCatalog] = useState(emptyCatalog)
  const [model, setModel] = useState('')
  const [panel, setPanel] = useState<Panel>(null)
  const [boot, setBoot] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [checking, setChecking] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const queued = useRef(false)
  const report = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) {
      bindWorkspace(null)
      setUser(null)
      setPanel('login')
    }
    setError(describe(e))
  }, [])
  const session = useChat(report)
  const locked = session.loading || session.busy
  const blocked = !catalog.configured || !catalog.models.length
  const drawer = mobile && expanded
  const hideDrawer = () => { if (mobile) expand(false) }
  const close = () => { setPanel(null); queued.current = false; setDialogError('') }
  const focus = () => requestAnimationFrame(() => input.current?.focus())
  const showPanel = (value: Panel) => { hideDrawer(); setDialogError(''); setPanel(value) }
  const library = (initial: number) => showPanel({ type: 'prompts', initial })

  async function recheck() {
    setChecking(true)
    setError('')
    try {
      const list = await api<Catalog>('/models')
      setCatalog(list)
      if (!list.models.some(m => m.id === model)) setModel(preferred(list, user))
      if (list.configured && list.models.length) {
        setNotice('Chat is enabled')
        focus()
      }
    } catch (e) { report(e) }
    finally { setChecking(false) }
  }

  function accept(account: User | null, list: Catalog) {
    setNotice('')
    bindWorkspace(account)
    setUser(account)
    setModel(preferred(list, account))
    if (account) setTheme(account.theme)
  }

  async function load() {
    setBoot('loading')
    setError('')
    try {
      const [list, identity] = await Promise.all([
        api<Catalog>('/models'),
        api<{ user: User }>('/auth/me').catch(e => {
          if (e instanceof ApiError && e.status === 401) return { user: null }
          throw e
        })
      ])
      setCatalog(list)
      accept(identity.user, list)
      setBoot('ready')
    } catch (e) { setBoot('error'); report(e) }
  }
  useEffect(() => {
    void load()
    const changed = (event: StorageEvent) => {
      if (event.key === sessionChange) location.reload()
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload() }
    window.addEventListener('storage', changed)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('storage', changed)
      window.removeEventListener('pageshow', restore)
    }
  }, [])
  useEffect(() => {
    if (!user) {
      session.reset()
      toggleSearch(false)
    }
  }, [user?.id])
  useEffect(() => {
    const resize = () => { setMobile(compact.matches); expand(!compact.matches) }
    compact.addEventListener('change', resize)
    return () => compact.removeEventListener('change', resize)
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [theme])
  useEffect(() => {
    if (drawer && !search) sidebar.current?.querySelector('button')?.focus()
    if (search && expanded) sidebar.current?.querySelector('input')?.focus()
  }, [drawer, search, expanded])
  useEffect(() => {
    if (session.busy) setError('')
  }, [session.busy])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [notice])

  function create() {
    if (locked) return
    session.reset()
    setError('')
    setModel(preferred(catalog, user))
    toggleSearch(false)
    hideDrawer()
    focus()
  }
  function submit() {
    if (!session.draft.trim() || locked || session.pending || !model || boot !== 'ready' || blocked) return
    if (!user) {
      queued.current = true
      showPanel('login')
      return
    }
    setError('')
    void session.send({ model, content: session.draft.trim(), editId: session.editing })
  }

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (panel || e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') {
        if (drawer) { expand(false); focus() }
        else if (session.busy) session.stop()
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!user) return showPanel('login')
        expand(true)
        toggleSearch(true)
        sidebar.current?.querySelector('input')?.focus()
      }
      if (e.key.toLowerCase() === 'o' && e.shiftKey) { e.preventDefault(); create() }
      if (e.key === '/') { e.preventDefault(); hideDrawer(); focus() }
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  })

  async function save(changes: Pick<User, 'theme' | 'defaultModel' | 'name'>) {
    if (user) {
      const result = await api<{user: User}>('/auth/me', 'PATCH', changes)
      accept(result.user, catalog)
    } else {
      localStorage.setItem('guest-model', changes.defaultModel ?? '')
      setModel(preferred(catalog, null))
      setTheme(changes.theme)
    }
    setNotice('Settings saved')
    close()
  }
  async function switchTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    if (!user) return
    try {
      setWorking(true)
      const result = await api<{ user: User }>('/auth/me', 'PATCH', { theme: next })
      setUser(result.user)
    } catch (e) { setTheme(theme); report(e) }
    finally { setWorking(false) }
  }

  async function manage(data: FormData) {
    setWorking(true)
    setDialogError('')
    try {
      if (panel === 'clear') {
        await api('/conversations', 'DELETE')
        create()
        setNotice('All chats deleted')
      } else if (panel && typeof panel === 'object' && 'item' in panel) {
        const path = '/conversations/' + panel.item.id
        if (panel.type === 'rename') {
          const title = String(data.get('title')).trim()
          await api(path, 'PATCH', { title })
          session.rename(panel.item.id, title)
          setNotice('Chat renamed')
        } else {
          await api(path, 'DELETE')
          if (session.chat?.id === panel.item.id) create()
          setNotice('Chat deleted')
        }
      }
      session.refresh()
      close()
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) report(e)
      else setDialogError(describe(e))
    } finally { setWorking(false) }
  }

  function modal() {
    if (!panel) return null
    if (panel === 'register' || panel === 'login') return <Auth initial={panel} close={close} success={account => {
      const resume = queued.current
      accept(account, catalog)
      notifyTabs()
      close()
      setError('')
      if (resume && !blocked) {
        setModel(model)
        void session.send({ model, content: session.draft.trim() })
      }
      focus()
    }} />
    if (panel === 'settings') return <Settings user={user} theme={theme} catalog={catalog} close={close} save={save} guestModel={storedModel()} expired={report}
      clear={() => showPanel('clear')} logout={async () => {
        await api('/auth/logout', 'POST')
        session.reset()
        accept(null, catalog)
        notifyTabs()
        close()
        setError('')
        setNotice('Signed out')
      }} />
    if (panel === 'shortcuts') return <Dialog title="Keyboard shortcuts" close={close}>
      <dl className="shortcuts">{shortcuts.map(([action, keys]) => <div key={keys}><dt>{action}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
      <p className="muted text-sm">On Mac, use Command in place of Ctrl.</p>
    </Dialog>
    if (panel !== 'clear' && panel.type === 'prompts') return <Prompts initial={panel.initial} close={close} use={value => {
      const next = (session.draft ? session.draft + '\n' : '') + value
      if (next.length <= 8000) session.setDraft(next)
      else setError('This prompt would exceed the message limit.')
      close()
      focus()
    }} />
    if (panel !== 'clear' && panel.type === 'actions') return <Dialog title={panel.item.title} close={close}><Actions item={panel.item} panel={showPanel} /></Dialog>
    const all = panel === 'clear'
    const rename = !all && panel.type === 'rename'
    const label = rename ? 'Rename chat' : all ? 'Delete all chats' : 'Delete chat'
    return <Dialog key={label} title={label} close={() => !working && close()}>
      <form className="fields" onSubmit={e => { e.preventDefault(); void manage(new FormData(e.currentTarget)) }}>
        {rename ? <label>Chat title<input required maxLength={120} name="title" data-focus defaultValue={panel.item.title} /></label> :
          <p className="muted break-words">{all ? 'Delete every conversation and message in your history?' : 'Delete “' + panel.item.title + '” and all its messages?'} This cannot be undone.</p>}
        {dialogError && <p className="danger" role="alert">{dialogError}</p>}
        <div className="flex justify-end gap-2">
          <button className="secondary" disabled={working} type="button" onClick={close}>Cancel</button>
          <button className={'primary ' + (rename ? '' : 'destructive')} disabled={working}>{rename ? 'Save' : label}</button>
        </div>
      </form>
    </Dialog>
  }

  return <div className={'shell ' + (expanded ? 'expanded' : '')}>
    {drawer && <div className="scrim" onClick={() => expand(false)} />}
    <aside aria-label="Sidebar" ref={sidebar} inert={!expanded} role={drawer ? 'dialog' : undefined} aria-modal={drawer || undefined}>
      <Sidebar key={user?.id ?? 'guest'} user={user} panel={showPanel} close={() => { expand(false); focus() }} create={create}
        selected={session.chat?.id} version={session.version} search={search} toggleSearch={toggleSearch} busy={locked}
        choose={id => { hideDrawer(); setError(''); void session.open(id) }} error={report} />
    </aside>
    <main inert={drawer}>
      <header>
        {!expanded && <IconButton label="Open sidebar" icon={mobile ? Menu : PanelLeftOpen} onClick={() => expand(true)} />}
        <ModelPicker model={model} catalog={catalog} choose={setModel} busy={session.busy} />
        <div className="header-end">
          <IconButton icon={theme === 'dark' ? Sun : Moon} label={'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' mode'}
            onClick={switchTheme} disabled={working} />
          {!user && boot !== 'loading' && <>
            <span className="divider" />
            <button className="login-btn" onClick={() => showPanel('login')}>Sign in</button>
            <button className="primary signup" onClick={() => showPanel('register')}>Sign up</button>
          </>}
          {user && !expanded && <IconButton label="New chat" icon={SquarePen} onClick={create} disabled={locked} />}
        </div>
      </header>
      {error && <div className="banner" role="alert">{error}
        {boot === 'error' ? <button className="text-link" onClick={load}>Retry</button> :
          <IconButton label="Dismiss error" icon={X} onClick={() => setError('')} />}
      </div>}
      {notice && <p className="toast" role="status">{notice}</p>}
      <Workspace input={input} session={session} catalog={catalog} model={model} submit={submit} library={library} alert={setError}
        setup={blocked && boot === 'ready' && <div className="setup-notice" role="status">
          <span>{catalog.configured ? 'No configured free models are available. Check the server model list.' :
            import.meta.env.DEV ? <>Add an <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer" className="text-link">OpenRouter key</a> to <code>backend/.env</code> and restart the API.</> :
              'Chat is disabled until an administrator configures OpenRouter.'}</span>
          <button className="text-link shrink-0" disabled={checking} onClick={recheck}>{checking ? 'Checking…' : 'Check again'}</button>
        </div>} />
      <footer>NexusAI can make mistakes. Check important information.</footer>
    </main>
    {modal()}
  </div>
}
